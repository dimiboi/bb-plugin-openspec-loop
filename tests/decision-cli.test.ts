import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginCliContext } from "@get-bb/plugin-sdk";
import { loopCommand } from "../src/cli.ts";
import { current, harness, request, runPhase } from "./fixtures/workflow-harness.ts";

test("the parent CLI recovers an undelivered clarification after owner Stop", async t => {
  const f = harness(t);
  const { handoff, runId, attempt } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { destination: "escalate", reason: "Confirm the test setup." });
  const invoke = (...args: string[]) => loopCommand(f.reload())([...args, "--json"], { threadId: "parent" } as PluginCliContext);
  const opened = await invoke("question", runId, attempt, "--kind", "routine", "--question", "Use the fixture?",
    "--evidence", "The fixture covers reconnect.", "--consequence", "No live service needed.");
  assert.equal(opened.exitCode, 0);
  const { decision } = JSON.parse(opened.stdout!);
  const answer = ["answer", handoff, attempt, decision, "--source", "parent", "--answer", "Use the fixture."];
  assert.equal((await invoke(...answer)).exitCode, 0);
  const resume = ["resume", runId, "--attempt", attempt, "--decision", decision, "--operation", "continue"];
  for (const args of [resume.slice(0, -2), [...resume, "--operation", "revise"], [...resume, "--after-stop"],
    [...resume, "--verify-only"], ["resume", handoff, ...resume.slice(2)]])
    assert.equal((await invoke(...args)).exitCode, 1);
  assert.equal(f.dispatches.length, 1);

  f.hooks.environment = () => current(f, handoff).predecessor === runId ? { status: "provisioning" } : {};
  const reserved = await invoke(...resume);
  delete f.hooks.environment;
  assert.equal(reserved.exitCode, 0);
  const queued = JSON.parse(reserved.stdout!);
  assert.equal(queued.execution.state, "reserved");
  assert.equal((await invoke("stop", queued.runId)).exitCode, 0);
  const recovery = ["resume", queued.runId, "--attempt", queued.attempt, ...resume.slice(4)];
  for (const args of [recovery, [...resume, "--after-stop"], ["resume", queued.runId, "--after-stop"],
    [...recovery.slice(0, -1), "revise", "--after-stop"]])
    assert.equal((await invoke(...args)).exitCode, 1);
  assert.equal(current(f, handoff).ownerStopped, true);
  assert.equal(f.dispatches.length, 1);
  const recovered = await invoke(...recovery, "--after-stop");
  assert.equal(recovered.exitCode, 0);
  const fresh = JSON.parse(recovered.stdout!);
  assert.equal(fresh.execution.predecessor, queued.runId);
  assert.equal(fresh.phase, "Review");
  assert.equal(f.dispatches.length, 2);
  await runPhase(f, handoff, { destination: "next", reason: "Plan is ready." });
  const saved = current(f, handoff);
  assert.equal(saved.answers?.length, 1);
  assert.equal(saved.decisions?.[0].reserved?.run, queued.runId);
  assert.equal(saved.decisions?.[0].delivered?.run, fresh.runId);
});
