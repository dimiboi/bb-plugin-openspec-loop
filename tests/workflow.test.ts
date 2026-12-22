import assert from "node:assert/strict";
import { test } from "node:test";
import { checkVerdict, phaseInput, transition, verdict } from "../src/loop.ts";
import { harness, lifecycleEvents, request } from "./fixtures/workflow-harness.ts";
import { workflowSource } from "../src/workflow.ts";
import { checkRepairs } from "../src/worker-settlement.ts";

const issue = { location: "feature.ts:3", expected: "Handle all inputs", evidence: "Empty input failed" };
const nextOutcome = { destination: "next" as const, reason: "accepted", findings: [], checks: ["full suite"] };
const iterateOutcome = { destination: "iterate" as const, reason: "needs repair", findings: [issue], checks: [] };
const escalateOutcome = { destination: "escalate" as const, reason: "owner decision required", findings: [], checks: [] };
const stages = { review: "Review", revise: "Revise", apply: "Apply", verify: "Verify", archive: "Archive" } as const;

type Fixture = ReturnType<typeof harness>;

async function phaseCall(f: Fixture, thread: string, input: unknown) {
  return f.api.phase(thread, phaseInput.parse(input));
}

function current(f: Fixture, id: string) {
  return f.store.get(id);
}

async function runPhase(f: Fixture, id: string, result?: unknown) {
  const r = current(f, id);
  const stage = stages[r.args.entry as keyof typeof stages];
  const h = f.publish(id, stage);
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: stage });
  if (r.skills[stage as keyof typeof r.skills])
    await phaseCall(f, thread, { action: "opened", handoff: id, attempt: r.args.attempt, phase: stage });
  const response = result === undefined ? undefined
    : await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: stage, result });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  return { h, r, stage, thread, response };
}

async function advanceTo(f: Fixture, id: string, expected: string) {
  const before = current(f, id);
  const dispatched = f.dispatches.length;
  await f.api.advance("parent", before.workflowId!);
  const after = current(f, id);
  assert.equal(after.args.entry, expected);
  assert.notEqual(after.args.attempt, before.args.attempt);
  assert.equal(f.dispatches.length, dispatched + 1);
  return after;
}

test("the outcome schema is strict and only allowed per-phase destinations are accepted", () => {
  assert.deepEqual(verdict.parse({ destination: "next", reason: "clean" }),
    { destination: "next", reason: "clean", findings: [], checks: [] });
  assert.doesNotThrow(() => checkVerdict("Review", nextOutcome));
  assert.doesNotThrow(() => checkVerdict("Review", iterateOutcome));
  assert.doesNotThrow(() => checkVerdict("Review", escalateOutcome));
  assert.doesNotThrow(() => checkVerdict("Verify", iterateOutcome));
  assert.doesNotThrow(() => checkVerdict("Apply", nextOutcome));
  assert.doesNotThrow(() => checkVerdict("Revise", nextOutcome));
  assert.doesNotThrow(() => checkVerdict("Archive", escalateOutcome));

  assert.throws(() => checkVerdict("Revise", iterateOutcome), /not allowed for this phase/);
  assert.throws(() => checkVerdict("Apply", iterateOutcome), /not allowed for this phase/);
  assert.throws(() => checkVerdict("Archive", nextOutcome), /not allowed for this phase/);
  assert.throws(() => checkVerdict("Review", { ...nextOutcome, findings: [issue] }), /next requires zero findings/);
  assert.throws(() => checkVerdict("Verify", { ...iterateOutcome, findings: [] }), /iterate requires one or more findings/);
  assert.throws(() => verdict.parse({ kind: "clean", findings: [], checks: [], evidence: "old" }));
  assert.throws(() => phaseInput.parse({
    action: "begin", handoff: "h", attempt: "a", phase: "Review", roots: ["/"],
  }));
  assert.throws(() => phaseInput.parse({
    action: "begin", handoff: "h", attempt: "a", phase: "Review", unrestricted: true,
  }));
  assert.throws(() => phaseInput.parse({
    action: "result", handoff: "h", attempt: "a", phase: "Apply",
    result: nextOutcome, processes: ["PID 1234 (vite)"],
  }));
  assert.doesNotThrow(() => phaseInput.parse({
    action: "result", handoff: "h", attempt: "a", phase: "Apply",
    result: escalateOutcome, processes: [{ pid: 1234, label: "vite" }],
  }));
});

test("the transition table maps every allowed cell and refuses every writer iterate", () => {
  assert.equal(transition("Review", "next"), "Apply");
  assert.equal(transition("Review", "iterate"), "Revise");
  assert.equal(transition("Revise", "next"), "Review");
  assert.equal(transition("Apply", "next"), "Verify");
  assert.equal(transition("Verify", "next"), "Archive");
  assert.equal(transition("Verify", "iterate"), "Apply");
  assert.equal(transition("Review", "escalate"), "escalate");
  assert.equal(transition("Verify", "escalate"), "escalate");
  assert.equal(transition("Archive", "next"), "closeout");
  assert.throws(() => transition("Revise", "iterate"), /does not allow destination iterate/);
  assert.throws(() => transition("Apply", "iterate"), /does not allow destination iterate/);
  assert.throws(() => transition("Archive", "iterate"), /does not allow destination iterate/);
});

test("a saved Review next advances through Apply, Verify and Archive from Loop records even when stock text changes", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const id = started.handoff;

  const review = await runPhase(f, id, nextOutcome);
  assert.deepEqual(review.response, { accepted: true });
  // The model's stock result is transport noise, not authority.
  review.h.calls[0].result = { receipt: "paraphrased or missing" };
  await advanceTo(f, id, "apply");
  assert.equal(current(f, id).reviewed?.full, "input-hash");
  assert.equal(current(f, id).latest?.result &&
    (current(f, id).latest!.result as { destination: string }).destination, "next");

  const apply = await runPhase(f, id, nextOutcome);
  assert.deepEqual(apply.response, { accepted: true });
  await advanceTo(f, id, "verify");
  assert.equal(current(f, id).applied?.full, "input-hash");

  const verify = await runPhase(f, id, nextOutcome);
  assert.deepEqual(verify.response, { accepted: true });
  assert.equal(current(f, id).verified?.full, "input-hash");
  assert.ok(current(f, id).assessed);
  const archive = await advanceTo(f, id, "archive");
  assert.equal(archive.verified?.full, "input-hash");
  assert.ok(archive.assessed);
  assert.equal(archive.checks?.[0], "full suite");
});

test("Review iterate runs Revise and re-checks; Revise next returns to Review", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "revise");
  assert.equal(current(f, id).progress?.Review?.rounds, 1);

  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "review");
  assert.equal(current(f, id).progress?.Review?.rounds, 1);

  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).progress?.Review, undefined);
  await advanceTo(f, id, "apply");
});

test("Verify iterate runs Apply repair and then returns to Verify", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");
  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "apply");
  assert.equal(current(f, id).progress?.Verify?.rounds, 1);
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "archive");
});

test("a checker round cap and an unchanged workspace after repair force a stop", async t => {
  for (const [rounds, repaired] of [[7, false], [1, true]] as const) {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    f.store.update(current(f, id), r => {
      r.progress = { Review: { rounds, fingerprint: "input-hash", repaired } };
    });
    const out = await runPhase(f, id, iterateOutcome);
    const saved = current(f, id).latest!;
    assert.equal(saved.stop, true);
    assert.equal(saved.blocker?.kind, "checker-progress");
    assert.equal(f.dispatches.length, 1);
    assert.deepEqual(out.response, { accepted: true });
  }
});

test("a missing saved acceptance never advances a failed zero-call run", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const id = started.handoff;
  const h = f.publish(id, "Review");
  h.calls = [];
  h.run.status = "failed";
  const before = f.dispatches.length;
  const report = await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
  assert.match(String(report.submissionDiagnostic), /No saved phase outcome/);
});

test("repeated advance is idempotent and a stale notice cannot advance a newer run", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const review = await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "apply");
  const dispatched = f.dispatches.length;
  await f.api.advance("parent", review.h.run.id);
  assert.equal(f.dispatches.length, dispatched);
});

test("pending owner decisions block clearance and advance; routine/scope decisions open a typed record", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  const decision = { kind: "routine" as const, question: "Which input?", evidence: "The input is missing",
    consequence: "Use a default", planRevision: false };
  const second = await phaseCall(f, thread, {
    action: "result", handoff: id, attempt: r.args.attempt, phase: "Review",
    result: escalateOutcome, decision,
  });
  assert.deepEqual(second, { accepted: true });
  const saved = current(f, id);
  assert.equal(saved.decision?.kind, "routine");
  assert.ok(saved.decision?.id);
  await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" }),
    /pending/);
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const before = f.dispatches.length;
  await f.api.advance("parent", saved.workflowId!);
  assert.equal(f.dispatches.length, before);
});

test("a permission escalation records a native blocker without creating an answerable Loop decision", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review",
    result: escalateOutcome,
    decision: { kind: "permission", question: "Allow write?", evidence: "Needs approval",
      consequence: "Write is blocked", planRevision: false } });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.equal(saved.decision, undefined);
  assert.equal(saved.latest?.blocker?.kind, "permission");
});

test("an escalated result without a decision is a terminal parent report with no successor", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const out = await runPhase(f, id, escalateOutcome);
  assert.deepEqual(out.response, { accepted: true });
  const before = f.dispatches.length;
  await f.api.advance("parent", out.h.run.id);
  assert.equal(f.dispatches.length, before);
  assert.equal(current(f, id).decision, undefined);
  assert.equal(current(f, id).latest?.stop, true);
});

test("plan drift during Apply is a veto: it records a parent decision and starts no automatic Revise", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "apply");
  const r = current(f, id);
  const h = f.publish(id, "Apply");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Apply" });
  await phaseCall(f, thread, { action: "opened", handoff: id, attempt: r.args.attempt, phase: "Apply" });
  f.snapshots.value = { ...f.snapshots.value, meaning: "changed plan" } as typeof f.snapshots.value;
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Apply", result: nextOutcome });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.ok(saved.decision);
  assert.equal(saved.latest?.blocker?.kind, "revision");
  const before = f.dispatches.length;
  await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
});

test("stock-created replacement calls and workers get no clearance", async t => {
  for (const mode of ["call", "worker"] as const) {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    await runPhase(f, id, nextOutcome);
    await advanceTo(f, id, "apply");
    const r = current(f, id);
    const h = f.publish(id, "Apply");
    const thread = h.calls[0].childThreadId!;
    if (mode === "call") {
      h.calls.unshift({ ...h.calls[0], id: "failed-call", status: "failed", childThreadId: "old-worker", result: null });
      f.workers.set("old-worker", { callId: "failed-call", runId: h.run.id });
    } else {
      f.workers.set("old-worker", { callId: h.calls[0].id, runId: h.run.id });
    }
    await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Apply" }),
      /replacement|another worker|explicit owner resume/);
    assert.equal(current(f, id).clearance, undefined);
  }
});

test("typed processes are saved and checked by the host; natural-language processes never become state", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  await assert.rejects(phaseCall(f, thread, {
    action: "result", handoff: id, attempt: r.args.attempt, phase: "Review",
    result: escalateOutcome, processes: ["PID 1234 vite"],
  }));
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review",
    result: escalateOutcome, processes: [{ pid: 4321, label: "build" }] });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.deepEqual(saved.clearance?.processes, [{ pid: 4321, label: "build" }]);
  assert.deepEqual(saved.writerEvidence.grants[0].processes, [{ pid: 4321, label: "build" }]);

  f.hooks.processes = () => [4321];
  f.hooks.processIdentity = () => ({ started: "now" });
  await assert.rejects(f.api.close("parent", id), /settlement|process/);
});

test("Archive observes through Loop and closes after disk proof and settlement without a model stock result", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "archive");
  const r = current(f, id);
  const h = f.publish(id, "Archive");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Archive" });
  const intent = current(f, id).assessed!;
  f.store.reserve(current(f, id), intent, 4321, f.store.rootGeneration(current(f, id)));
  const observed = await phaseCall(f, thread, { action: "observe", handoff: id, attempt: r.args.attempt, phase: "Archive" });
  assert.equal((observed as { observed?: boolean }).observed, true);
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  f.hooks.processes = () => [];
  f.hooks.observe = () => ({ ...intent, kind: "success", change: request.change, intentId: intent.id,
    checks: intent.checks, active: r.workspace.changeDir, archive: intent.destination, specRoot: "/specs",
    differences: [], lastAction: intent.lastAction, gitStatus: [], observation: "disk" });
  const status = await f.api.status("parent", id);
  assert.equal(status?.disposition, "confirmed-archive");
  assert.equal(status?.checkoutReleased, true);
});

test("native permission evidence on a next result blocks continuation", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  f.hooks.events = () => [{
    id: "permission-1", seq: 99, threadId: thread, createdAt: 1,
    type: "system/permissionGrant/lifecycle",
    scope: lifecycleEvents(thread)[1].scope,
    data: { interactionId: "i1", status: "denied", resolution: { decision: "deny" } },
  }] as never;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review", result: nextOutcome });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.equal(saved.latest?.blocker?.kind, "permission");
  assert.equal(saved.latest?.stop, true);
});

test("the packaged workflow runs one schema-less phase call and forwards no receipt or Archive result", () => {
  assert.match(workflowSource, /await agent\(prompt, \{/);
  assert.doesNotMatch(workflowSource, /bb_workflow_result/);
  assert.doesNotMatch(workflowSource, /receiptSchema|receiptPattern|workflowResult/);
  assert.doesNotMatch(workflowSource, /\bschema\s*:/);
});

test("explicit Verify-only resume starts a fresh Verify from the saved Apply checkpoint across phase runs", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");

  const r = current(f, id);
  const h = f.publish(id, "Verify");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Verify" });
  await phaseCall(f, thread, { action: "opened", handoff: id, attempt: r.args.attempt, phase: "Verify" });
  h.run.status = "failed";
  h.calls[0].status = "failed";
  h.calls[0].result = null;

  const status = await f.api.status("parent", id);
  assert.equal((status?.recovery as { kind?: string } | undefined)?.kind, "verify-only");
  const resumed = await f.api.resume("parent", id, true);
  assert.ok(resumed?.workflowId);
  const saved = current(f, id);
  assert.equal(saved.args.entry, "verify");
  assert.ok(saved.args.verifyCheckpoint);

  await runPhase(f, id, nextOutcome);
  const archive = await advanceTo(f, id, "archive");
  assert.equal(archive.args.entry, "archive");
  assert.ok(archive.verified);
  assert.ok(archive.assessed);
});

test("the structured correction invariant requires zero repair attempts", () => {
  const call = { type: "call", id: "call", status: "succeeded", phase: "Review", source: "live",
    childThreadId: "worker", result: null, repairAttempts: 0 } as Parameters<typeof checkRepairs>[0];
  assert.doesNotThrow(() => checkRepairs(call));
  assert.throws(() => checkRepairs({ ...call, repairAttempts: 1 }), /Unresolved corrective send coverage/);
});
