import assert from "node:assert/strict";
import { test } from "node:test";
import { ArchiveCommandConflict, observeArchiveCommand } from "../src/archive-events.ts";

test("legacy Archive proof stays within the original cleared turn and exact complete result", async (t) => {
  const workspace = { checkout: "/checkout", planningRoot: "/planning", changeDir: "/planning/openspec/changes/example", store: "example" };
  const request = { change: "example", brief: "Archive proof fixture" };
  const command = "openspec archive example --skip-specs --json --store example";
  const ready = { threadId: "worker", requestId: "cleared", sequence: 10, issuedAt: 1000, command };
  const destination = "/planning/openspec/changes/archive/2026-11-24-example";
  const payload = (path = destination, root = workspace.planningRoot) => JSON.stringify({
    archive: { change: "example", archivedAs: path.split("/").at(-1), path, specsUpdated: false },
    root: { source: "store", store_id: workspace.store, path: root },
  });
  const accepted = { type: "turn/input/accepted", seq: 10, createdAt: 900, data: { clientRequestId: "cleared" } };
  const row = (type: "item/started" | "item/completed", seq: number, item: Record<string, unknown> = {}, at = 1000 + seq) => ({
    type, seq, createdAt: at, data: { item: { id: "archive", command, cwd: workspace.checkout, type: "commandExecution", approvalStatus: null,
      status: type === "item/started" ? "pending" : "completed", exitCode: type === "item/completed" ? 0 : undefined,
      aggregatedOutput: type === "item/completed" ? payload() : undefined, ...item } },
  });
  const started = row("item/started", 12);
  const completed = row("item/completed", 13);
  const laterTurn = { ...accepted, seq: 14, createdAt: 2000, data: { clientRequestId: "same-worker-retry" } };
  let calls = 0;
  let hostCmd: string | null = String.raw`C:\Windows\System32\cmd.exe`;
  let hostLookups = 0;
  const run = (events: (Record<string, unknown> & { seq: number })[], savedCommand = command) => {
    const threads = { events: { async list({ threadId, afterSeq, limit }: { threadId: string; afterSeq: string; limit: string }) {
      assert.equal(threadId, ready.threadId);
      calls++;
      return events.filter(({ seq }) => seq > Number(afterSeq)).slice(0, Number(limit));
    } } } as unknown as Parameters<typeof observeArchiveCommand>[0];
    return observeArchiveCommand(threads, { workspace, request }, { ...ready, command: savedCommand }, async () => { hostLookups++; return hostCmd; });
  };
  const proof = await run([accepted, started, completed, laterTurn, row("item/completed", 15, { aggregatedOutput: payload(destination.replace("24", "25")) })]);
  assert.equal(proof?.path, destination);
  const wrapped = (display: string, savedCommand = command) => run([accepted, row("item/started", 12, { command: display }),
    row("item/completed", 13, { command: display })], savedCommand);
  const cmd = String.raw`"C:\Windows\System32\cmd.exe" /d /s /c`;
  assert.equal((await wrapped(`${cmd} "${command}"`))?.path, destination);
  assert.equal((await wrapped(`cmd.exe /c ${command}`))?.path, destination);
  assert.equal(await wrapped(`${cmd} "${command} --yes"`), undefined);
  assert.equal(await wrapped(`${cmd} "${command}" & echo unrelated`), undefined);
  assert.equal(await wrapped(`other.exe /d /s /c "${command}"`), undefined);
  await t.test("Codex shlex display identifies only the exact saved Archive launcher", async () => {
    const saved = `node -e "console.log('archive')" -- reference digest grant-1`;
    const codex = String.raw`"C:\\Windows\\System32\\cmd.exe" /c "node -e \"console.log('archive')\" -- reference digest grant-1"`;
    assert.equal((await wrapped(codex, saved))?.path, destination);
    const originalHost = hostCmd;
    const suffix = codex.slice(codex.indexOf(" /c "));
    hostCmd = String.raw`D:\Operating System\System32\cmd.exe`;
    const alternate = String.raw`"D:\\Operating System\\System32\\cmd.exe"` + suffix;
    const before = hostLookups;
    assert.equal((await wrapped(alternate, saved))?.path, destination);
    assert.equal(hostLookups, before + 1);
    assert.equal(await wrapped(codex, saved), undefined);
    assert.equal(await wrapped(alternate.replace("Operating System", "checkout"), saved), undefined);
    hostCmd = String.raw`D:\OS$Main\System32\cmd.exe`;
    assert.equal((await wrapped(String.raw`"D:\\OS"'$Main'"\\System32\\cmd.exe"` + suffix, saved))?.path, destination);
    hostCmd = null;
    assert.equal(await wrapped(alternate, saved), undefined);
    const withoutHost = hostLookups;
    assert.equal((await wrapped(`cmd.exe /c '${command}'`))?.path, destination);
    assert.equal(await wrapped(`cmd.exe /c '${command}' ''`), undefined);
    assert.equal((await wrapped("cmd.exe" + suffix, saved))?.path, destination);
    assert.equal(await wrapped("other.exe" + suffix, saved), undefined);
    assert.equal(await wrapped("cmd.exe" + suffix + " extra", saved), undefined);
    assert.equal(await wrapped(`cmd.exe /c ${saved}`, saved), undefined);
    assert.equal(await wrapped("cmd.exe" + suffix.replace("grant-1", "grant-2"), saved), undefined);
    assert.equal(hostLookups, withoutHost);
    hostCmd = originalHost;
    const posix = `/bin/sh -c '${saved.replaceAll("'", `'"'"'`)}'`;
    assert.equal((await wrapped(posix, saved))?.path, destination);
    for (const changed of [
      codex + " extra", codex + " ''", codex.replace(" /c ", " /c /c "), codex.replace(" /c ", " /k "),
      codex.replace("cmd.exe", "other.exe"), codex.replace("System32", "Temp"), codex.replace("C:", "D:"),
      codex.replace("'archive'", "'other'"), codex.replace("reference", "other-file"),
      codex.replace("digest", "other-digest"), codex.replace("grant-1", "grant-2"),
      codex.replace('grant-1"', 'grant-1 extra"'), codex.replace('digest grant-1', 'digest" "grant-1'),
    ]) {
      assert.equal(await wrapped(changed, saved), undefined, changed);
    }
  });
  assert.equal(await run([accepted, laterTurn, row("item/started", 15), row("item/completed", 16)]), undefined);
  assert.equal(await run([{ ...accepted, createdAt: 1001 }, started, completed]), undefined);
  assert.equal(await run([accepted, row("item/started", 12, {}, 999), completed]), undefined);
  assert.equal(await run([accepted, started]), undefined);
  assert.equal(await run([started, completed]), undefined);
  for (const altered of [{ command: `${command} --yes` }, { cwd: "/somewhere-else" }, { aggregatedOutput: undefined },
    { aggregatedOutput: "{ incomplete output" }, { truncation: { aggregatedOutput: {} } }]) {
    assert.equal((await run([accepted, started, row("item/completed", 13, altered)]))?.path, undefined);
  }
  assert.equal((await run([accepted, started, row("item/completed", 13, { aggregatedOutput: payload(destination, "/other-root") })]))?.conflictingResult, true);
  await assert.rejects(run([accepted, row("item/started", 11, { id: "second-invocation" }), started, completed]), ArchiveCommandConflict);
  await assert.rejects(run([accepted, started, completed, row("item/completed", 14, { aggregatedOutput: payload(destination.replace("24", "25")) })]), ArchiveCommandConflict);
  const padding = Array.from({ length: 103 }, (_, index) => ({ type: "item/started", seq: 11 + index, createdAt: 1000, data: { item: { type: "other" } } }));
  calls = 0;
  assert.equal((await run([accepted, ...padding, row("item/started", 114), row("item/completed", 115)]))?.path, destination);
  assert.equal(calls, 2);
});
