import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loopCommand, registration } from "../src/cli.ts";

test("headless package help and listing describe the OpenSpec loop", async () => {
  const run = loopCommand({ async start() { assert.fail(); }, status() { assert.fail(); }, stop() { assert.fail(); }, resume() { assert.fail(); }, answer() { assert.fail(); },
    async adoptProposal() { assert.fail(); }, settleProcess() { assert.fail(); }, settleDispatch() { assert.fail(); }, async settleSync() { assert.fail(); },
    async reconcileArchive() { assert.fail(); },
    async redeliverReport() { assert.fail(); }, async reconcileReport() { assert.fail(); } });
  const result = await run(["--help"], {});
  assert.equal(result.exitCode, 0);
  for (const command of registration.commands) assert.ok(result.stdout?.includes(command.usage));
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const listing = readFileSync(new URL("../PLUGIN_OVERVIEW.md", import.meta.url), "utf8");
  assert.equal(pkg.bb.app, undefined);
  assert.match(pkg.bb.description, /OpenSpec/);
  assert.doesNotMatch([result.stdout, listing, pkg.bb.description].join("\n"), /todo/i);
});

test("recovery commands pass the exact parent, directory, attempt and process report", async () => {
  const calls: unknown[][] = [];
  const run = loopCommand({
    async start(...args) { calls.push(args); return { id: "run" }; }, status() { assert.fail(); }, stop() { assert.fail(); }, resume() { assert.fail(); },
    answer(...args) { calls.push(args); return { state: "paused" }; },
    async adoptProposal(...args) { calls.push(args); return { state: "paused" }; },
    settleProcess(...args) { calls.push(args); return { state: "stopping" }; },
    settleDispatch(...args) { calls.push(args); return { state: "stopping" }; },
    async settleSync(...args) { calls.push(args); return { state: "stopped" }; },
    async reconcileArchive(...args) { calls.push(args); return { state: "stopped" }; },
    async redeliverReport(...args) { calls.push(args); return { state: "pending" }; },
    async reconcileReport(...args) { calls.push(args); return { state: "delivered" }; },
  });
  const context = { threadId: "parent" };
  const words = " Run the existing fixture through archive. Keep both formats. ";
  for (const mode of [[], ["--from-existing-plan"]]) {
    assert.equal((await run(["start", "fixture", ...mode, "--brief", words, "--store", "specs", "--checkout", "/code"], context)).exitCode, 0);
    assert.deepEqual(calls.pop(), ["parent", { change: "fixture", brief: mode.length ? words : words.trim(),
      ...(mode.length && { fromExistingPlan: true }), store: "specs", checkout: "/code" }]);
  }
  for (const { name } of registration.commands.filter(({ name }) => name !== "start")) {
    assert.equal((await run([name, "--from-existing-plan"], context)).exitCode, 1);
  }
  const directory = "/work with spaces/openspec/changes/fixture";
  const settle = ["settle-process", "run", "attempt"];
  const answer = ["answer", "run", "attempt", "decision", "--answer", "Owner's words."];
  for (const args of [[...settle, "0", "--evidence", "checked"], [...settle, "1"], [...settle, "1", "--evidence", "  "],
    ["adopt-proposal", "run"], ["adopt-proposal", "run", directory, "--evidence", "checked"],
    [...answer, "--disposition", "maybe"], ["resume", "run", "--disposition", "proceed"]]) {
    assert.equal((await run(args, context)).exitCode, 1);
  }
  assert.equal((await run(["adopt-proposal", "run", directory], {})).exitCode, 1);
  assert.deepEqual(await run(["adopt-proposal", "run", directory, "--json"], context), { exitCode: 0, stdout: '{"state":"paused"}' });
  assert.deepEqual(await run([...settle, "2", "--evidence", "  Observed the process exit.  ", "--json"], context),
    { exitCode: 0, stdout: '{"state":"stopping"}' });
  for (const disposition of ["reject", "proceed"]) {
    assert.equal((await run([...answer, "--disposition", disposition], context)).exitCode, 0);
  }
  assert.equal((await run(["settle-dispatch", "run", "attempt", "--evidence", "  "], context)).exitCode, 1);
  assert.equal((await run(["settle-dispatch", "run", "attempt", "--evidence", "Checked the BB dispatch."], context)).exitCode, 0);
  assert.equal((await run(["settle-sync", "run", "write", "--evidence", "  "], context)).exitCode, 1);
  assert.equal((await run(["settle-sync", "run", "write", "--evidence", "Checked the index."], context)).exitCode, 0);
  assert.equal((await run(["redeliver-report", "run", "report", "--evidence", "Checked the BB queue."], context)).exitCode, 0);
  assert.equal((await run(["reconcile-report", "run", "report"], context)).exitCode, 1);
  assert.equal((await run(["reconcile-report", "run", "report", "request"], {})).exitCode, 1);
  assert.equal((await run(["reconcile-report", "run", "report", "request"], context)).exitCode, 0);
  assert.equal((await run(["reconcile-archive", "run", "gap"], context)).exitCode, 1);
  assert.equal((await run(["resume", "run", "--source", "bb-event:worker:7"], context)).exitCode, 1);
  assert.equal((await run(["reconcile-archive", "run", "gap", "--source", "bb-event:worker:7"], context)).exitCode, 0);
  assert.deepEqual(calls, [["parent", "run", directory], ["parent", "run", "attempt", 2, "Observed the process exit."],
    ["parent", "run", "attempt", "decision", "Owner's words.", "reject"],
    ["parent", "run", "attempt", "decision", "Owner's words.", "proceed"],
    ["parent", "run", "attempt", "Checked the BB dispatch."], ["parent", "run", "write", "Checked the index."], ["parent", "run", "report", "Checked the BB queue."],
    ["parent", "run", "report", "request"], ["parent", "run", "gap", "bb-event:worker:7"]]);
});
