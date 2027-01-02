import assert from "node:assert/strict";
import { test } from "node:test";
import { phaseAssignment } from "../src/assignment.ts";
import { phaseByEntry } from "../src/phases.ts";
import { advanceTo, harness, request, runPhase } from "./fixtures/workflow-harness.ts";
import type { Submission } from "../src/handoffs.ts";

function assignment(args: Pick<Submission, "entry"> & Partial<Submission>) {
  return phaseAssignment({ change: "feature", handoff: "fixture-handoff", attempt: "fixture-attempt", ...args } as Submission,
    phaseByEntry[args.entry]);
}

for (const entry of ["review", "revise"] as const) {
  test(`${phaseByEntry[entry]} assignment carries prepared scope and reporting guidance`, () => {
    const prompt = assignment({ entry });
    assert.match(prompt, /check the plan against its agreed outcome, constraints and acceptance criteria/);
    assert.match(prompt, /Use the recorded owner answers in order\. The latest authorized direction governs where it changes the brief or an earlier answer/);
    assert.match(prompt, /Preserve unaffected criteria/);
    assert.match(prompt, /Cite the affected artifact path and section and paraphrase/);
    assert.match(prompt, /Omit the raw brief and verbatim excerpts from results \(including reasons, findings and checks\), decision requests and their evidence, and diagnostics/);
  });
}

test("only Apply dispatched with outstanding Verify findings receives repair instructions", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  const next = { destination: "next", reason: "ok", findings: [], checks: [] };
  await runPhase(f, handoff, next);
  const initial = await advanceTo(f, handoff, "apply");
  assert.doesNotMatch(assignment(initial.args), /Reproduce the reported failure/);
  await runPhase(f, handoff, next);
  await advanceTo(f, handoff, "verify");
  const finding = { location: "parser", evidence: "input rejected", expected: "accept it" };
  await runPhase(f, handoff, { destination: "iterate", reason: "repair", findings: [finding], checks: [] });
  const { args: repair } = await advanceTo(f, handoff, "apply");
  assert.equal(repair.entry, "apply");
  assert.match(assignment(repair), /Reproduce the reported failure.*direct callers.*normal success paths/);
});

test("interrupted work requires scope review and inspection before writing", () => {
  const interrupted = { phase: "Apply", call: "partial" } as const;
  const review = assignment({ entry: "review", interrupted });
  assert.match(review, /interrupted\.trusted.*escalate/);
  for (const entry of ["revise", "apply"] as const) {
    assert.match(assignment({ entry, interrupted }), /inspect the existing diff and checked tasks.*Verify or redo/);
    assert.doesNotMatch(assignment({ entry }), /inspect the existing diff and checked tasks/);
  }
});

test("Archive reports a helper failure through the phase tool and ends the call", () => {
  const prompt = assignment({ entry: "archive" });
  assert.match(prompt, /helper fails.*openspec_loop_phase result.*escalate.*diagnostic.*exit code or signal/);
  assert.match(prompt, /at most once/);
  assert.match(prompt, /end-call.*end the turn/i);
  assert.doesNotMatch(prompt, /openspec_loop_phase observe/);
});

test("workers distinguish an omitted reconnect case from changed behavior", () => {
  for (const entry of ["review", "revise", "apply", "verify"] as const) {
    const prompt = assignment({ entry });
    assert.match(prompt, /routine.*omitted.*agreed reconnect behavior/);
    assert.match(prompt, /scope.*different reconnect behaviors/);
    assert.match(prompt, /permission.*planRevision: false/);
  }
  const verify = assignment({ entry: "verify" });
  assert.match(verify, /iterate.*only.*reviewed plan.*existing authority/);
  assert.match(verify, /escalate.*plan correction.*more authority.*reproduced defect.*unmet requirement/);
  assert.match(verify, /every established finding.*commands settle/);
});

test("workers take interpreted direction only at clearance and route questions to the parent", () => {
  for (const entry of ["review", "revise", "apply", "verify"] as const) {
    const prompt = assignment({ entry });
    assert.match(prompt, /human response and the parent's interpretation/);
    assert.match(prompt, /refer ambiguity to the parent/);
    assert.doesNotMatch(prompt, /openspec_loop_decision/);
  }
});
