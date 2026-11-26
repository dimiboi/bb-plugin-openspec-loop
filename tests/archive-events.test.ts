import assert from "node:assert/strict";
import { test } from "node:test";
import { ArchiveCommandConflict, observeArchiveCommand } from "../src/archive-events.ts";

test("legacy Archive proof stays within the original cleared turn and exact complete result", async () => {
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
  const run = (events: (Record<string, unknown> & { seq: number })[]) => {
    const threads = { events: { async list({ threadId, afterSeq, limit }: { threadId: string; afterSeq: string; limit: string }) {
      assert.equal(threadId, ready.threadId);
      calls++;
      return events.filter(({ seq }) => seq > Number(afterSeq)).slice(0, Number(limit));
    } } } as unknown as Parameters<typeof observeArchiveCommand>[0];
    return observeArchiveCommand(threads, { workspace, request }, ready);
  };
  const proof = await run([accepted, started, completed, laterTurn, row("item/completed", 15, { aggregatedOutput: payload(destination.replace("24", "25")) })]);
  assert.equal(proof?.path, destination);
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
