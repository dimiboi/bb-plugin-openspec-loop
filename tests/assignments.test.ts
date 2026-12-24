import assert from "node:assert/strict";
import { test } from "node:test";
import { workflowSource } from "../src/workflow.ts";
import { advanceTo, fixturePhaseModels, harness, request, runPhase } from "./fixtures/workflow-harness.ts";
import type { Submission } from "../src/handoffs.ts";

async function assignment(args: Partial<Submission>) {
  const execute = new Function("args", "phase", "agent",
    "return (async () => {" + workflowSource.replace("export const meta", "const meta") + "})();");
  const prompts: string[] = [];
  await execute({ phaseModels: fixturePhaseModels, ...args }, () => {}, (prompt: string) => prompts.push(prompt));
  assert.equal(prompts.length, 1);
  return prompts[0];
}

test("only Apply dispatched with outstanding Verify findings receives repair instructions", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  const next = { destination: "next", reason: "ok", findings: [], checks: [] };
  await runPhase(f, handoff, next);
  const initial = await advanceTo(f, handoff, "apply");
  assert.doesNotMatch(await assignment(initial.args), /Reproduce the reported failure/);
  await runPhase(f, handoff, next);
  await advanceTo(f, handoff, "verify");
  const finding = { location: "parser", evidence: "input rejected", expected: "accept it" };
  await runPhase(f, handoff, { destination: "iterate", reason: "repair", findings: [finding], checks: [] });
  const { args: repair } = await advanceTo(f, handoff, "apply");
  assert.equal(repair.entry, "apply");
  assert.match(await assignment(repair), /Reproduce the reported failure.*direct callers.*normal success paths/);
});

test("interrupted work requires scope review and inspection before writing", async () => {
  const interrupted = { phase: "Apply", call: "partial" } as const;
  const review = await assignment({ entry: "review", interrupted });
  assert.match(review, /interrupted\.trusted.*escalate/);
  for (const entry of ["revise", "apply"] as const) {
    assert.match(await assignment({ entry, interrupted }), /inspect the existing diff and checked tasks.*Verify or redo/);
    assert.doesNotMatch(await assignment({ entry }), /inspect the existing diff and checked tasks/);
  }
});

test("Archive reports a helper failure through the phase tool and ends the call", async () => {
  const prompt = await assignment({ entry: "archive" });
  assert.match(prompt, /helper fails.*openspec_loop_phase result.*escalate.*diagnostic.*exit code or signal/);
  assert.match(prompt, /without observing or launching the helper again/);
});
