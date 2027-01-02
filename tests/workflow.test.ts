import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginCliContext } from "@get-bb/plugin-sdk";
import { deliveryView } from "../src/execution-ui.ts";
import type { LoopDeliveryView } from "../src/ui-contract.ts";

import { loopCommand } from "../src/cli.ts";
import { checkVerdict, phaseInput, supportedBbVersion, transition, verdict } from "../src/loop.ts";
import { advanceTo, current, harness, lifecycleEvents, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";
import { phaseAssignment } from "../src/assignment.ts";
// Muted tasks across the four headings, in order.
const planned = (view?: LoopDeliveryView | null) => view?.phases.flatMap(p => p.planned);

const issue = { location: "feature.ts:3", expected: "Handle all inputs", evidence: "Empty input failed" };
const nextOutcome = { destination: "next" as const, reason: "accepted", findings: [], checks: ["full suite"] };
const iterateOutcome = { destination: "iterate" as const, reason: "needs repair", findings: [issue], checks: [] };
const escalateOutcome = { destination: "escalate" as const, reason: "owner decision required", findings: [], checks: [] };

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
  assert.throws(() => transition("Archive", "next"), /does not allow destination next/);
  assert.throws(() => transition("Revise", "iterate"), /does not allow destination iterate/);
  assert.throws(() => transition("Apply", "iterate"), /does not allow destination iterate/);
  assert.throws(() => transition("Archive", "iterate"), /does not allow destination iterate/);
});

test("a saved Review next advances through Apply, Verify and Archive from Loop records", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const id = started.handoff;

  const review = await runPhase(f, id, nextOutcome);
  assert.deepEqual(review.response, { accepted: true });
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

test("accepted results keep their current heading active until saved settlement", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  for (const [heading, successor] of [["Review", "apply"], ["Apply", "verify"], ["Verify", "archive"]] as const) {
    const { h, thread, r } = await runPhase(f, handoff);
    await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: heading, result: nextOutcome });
    const before = deliveryView(current(f, handoff))!;
    assert.equal(before.current.active, true);
    assert.equal(before.current.outcome, "next");
    assert.equal(before.current.finishedAt, null);
    assert.equal(before.phases.find(row => row.phase === heading)?.status, "active", heading);
    h.calls[0].status = "succeeded";
    await f.api.execution.settled({ outcome: "completed", thread: await f.bb.sdk.threads.get({ threadId: thread }), lastAssistantText: null });
    const after = deliveryView(current(f, handoff))!;
    assert.equal(after.current.state, "completed");
    assert.equal(after.phases.find(row => row.phase === heading)?.status, "done", heading);
    await advanceTo(f, handoff, successor);
  }
});

test("Review iterate runs Revise and re-checks; Revise next returns to Review", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "revise");
  assert.equal(current(f, id).progress?.Review?.rounds, 1);

  await runPhase(f, id, nextOutcome);
  const revised = deliveryView(current(f, id))!;
  assert.equal(revised.current.outcome, "next");
  assert.equal(current(f, id).reviewed, undefined);
  assert.deepEqual(revised.phases[0], { phase: "Review", status: "active", outcome: null, planned: ["Review"] });
  const recheck = await advanceTo(f, id, "review");
  const revision = deliveryView(recheck)!;
  assert.equal(revision.current.afterCorrection, true);
  assert.deepEqual(revision.history.map(row => row.phase), ["Review", "Revise", "Review"]);
  assert.deepEqual(revision.history.map(row => row.heading), ["Review", "Review", "Review"]);
  assert.deepEqual(revision.phases.map(row => [row.phase, row.status, row.outcome]),
    [["Review", "active", null], ["Apply", "planned", null], ["Verify", "planned", null], ["Archive", "planned", null]]);
  assert.deepEqual(planned(revision), ["Apply", "Verify", "Archive"]);
  assert.equal(recheck.progress?.Review?.rounds, 1);
  assert.equal(recheck.progress?.Review?.repaired, true);
  assert.deepEqual(recheck.args.rechecks?.Review?.repairs.map(repair => repair.phase), ["Revise"]);

  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).progress?.Review, undefined);
  assert.deepEqual(deliveryView(current(f, id))?.phases[0],
    { phase: "Review", status: "done", outcome: "next", planned: [] });
  await advanceTo(f, id, "apply");
});

test("prepared Review and Revise receive the original brief across reload and ordered scope answers", async t => {
  const f = harness(t);
  const brief = 'Delivery agreement "alpine"\n- Show a UTC timestamp beside the greeting.\n- Default the greeting to "Amber".\n';
  function withoutBrief(value: unknown) {
    const serialized = JSON.stringify(value);
    for (const line of brief.trimEnd().split("\n"))
      assert.ok(!serialized?.includes(JSON.stringify(line).slice(1, -1)), "unexpected brief text");
  }
  async function refused(action: () => Promise<unknown>, reason: RegExp) {
    await assert.rejects(action, (error: Error) => {
      withoutBrief(error.message);
      assert.match(error.message, reason);
      return true;
    });
  }
  const proposal = { path: "proposal.md", content: "# Greeting\nDefault the greeting to Amber.\n" };
  let plan = { defaultGreeting: "Amber", showsTimeInUtc: false };
  f.hooks.approvedPlan = () => [proposal];
  f.hooks.beforeSpawn = withoutBrief;
  const preparation = await f.api.prepare("parent", request, brief, true);
  assert.ok(preparation && "brief" in preparation);
  assert.equal(preparation.brief, brief);
  assert.equal(f.api.preparationStatus("parent", preparation.id)?.brief, brief);
  assert.throws(() => f.api.preparationStatus("sibling", preparation.id), error => {
    withoutBrief(String(error));
    return /owning parent/.test(String(error));
  });
  f.hooks.afterSpawn = async () => {
    delete f.hooks.afterSpawn;
    const pending = await f.api.status("parent", preparation.id, false);
    assert.ok(pending);
    assert.equal(pending.execution.workerId, undefined);
    withoutBrief(pending);
    const worker = f.publish(preparation.id, "Review").calls[0].childThreadId;
    await refused(() => phaseCall(f, worker, { handoff: preparation.id, attempt: pending.attempt,
      phase: "Review", action: "begin" }), /Wait read-only.*bound Loop submission/);
    assert.equal(current(f, preparation.id).clearance, undefined);
  };
  const launch = (await f.api.start("parent", request))!;
  assert.ok(launch.execution.workerId, launch.submissionDiagnostic);
  withoutBrief(launch);
  const promoted = f.api.execution.delivery({ ownerThreadId: "parent", handoffId: preparation.id })!;
  withoutBrief(deliveryView(promoted));
  assert.equal(deliveryView(promoted)?.current.runId, launch.runId);
  const id = launch.handoff;
  assert.equal(id, preparation.id);
  assert.equal("previewDirective" in launch && launch.previewDirective, '::openspec-loop-preview{handoff="' + id + '"}');
  assert.equal("previewDirective" in (await f.api.start("parent", request))!, false);
  assert.equal(f.api.preparationStatus("parent", id), null);
  f.api = f.reload();

  const finding = {
    ...iterateOutcome, reason: "The plan leaves out the time display.",
    findings: [{ location: "proposal.md#Greeting", evidence: "The proposal specifies only the greeting default.",
      expected: "Specify a time display in UTC." }],
  };
  const decision = {
    kind: "scope" as const, question: "Which greeting default should the plan specify?",
    evidence: "proposal.md#Greeting specifies a default while the product choice is unsettled.",
    consequence: "The default changes and needs independent review.", planRevision: true,
  };
  const answers: { id: string; answer: string }[] = [];
  const reporting: { attempt: string; result: typeof finding | typeof escalateOutcome; requested?: typeof decision }[] = [];

  async function begin(phase: "Review" | "Revise" | "Apply") {
    const r = current(f, id);
    const call = f.publish(id, phase).calls[0];
    const input = { handoff: id, attempt: r.args.attempt, phase };
    if (!r.latest) {
      await refused(() => phaseCall(f, "thr_fixture_sibling", { ...input, action: "begin" }), /verified Loop attachment/);
      f.hooks.snapshot = () => ({ ...f.snapshots.value, plan: "drifted" });
      await refused(() => phaseCall(f, call.childThreadId, { ...input, action: "begin" }), /changed since admission/);
      delete f.hooks.snapshot;
      const report = await f.api.status("parent", id, false);
      assert.match(report?.beginRefusal?.error ?? "", /changed since admission/);
      withoutBrief(report);
    }
    const response = await phaseCall(f, call.childThreadId, { ...input, action: "begin" });
    assert.ok("clearance" in response && response.clearance, phase + " clearance");
    const { brief: delivered, ...rest } = response;
    withoutBrief(rest);
    if (phase !== "Apply") {
      assert.equal(delivered, brief, phase + " must receive the original brief");
      assert.deepEqual(response.approved, [proposal]);
    } else {
      assert.ok(!Object.hasOwn(response, "brief"));
    }
    for (const { attempt, result, requested } of reporting) {
      assert.deepEqual(response.accepted.filter(entry => entry.attempt === attempt)
        .map(entry => ({ result: entry.result, requested: entry.requested })), [{ result, requested }]);
    }
    assert.deepEqual(response.answers?.map(({ id, answer }) => ({ id, answer })), answers);
    if (phase !== "Review") {
      const opened = await phaseCall(f, call.childThreadId, { ...input, action: "opened" });
      withoutBrief(opened);
    }
    return { call, input, response };
  }

  type PhaseCall = Awaited<ReturnType<typeof begin>>;
  async function submit({ call, input }: PhaseCall, result: typeof finding | typeof escalateOutcome | typeof nextOutcome,
    requested?: typeof decision) {
    const response = await phaseCall(f, call.childThreadId, { ...input, action: "result", result, decision: requested });
    withoutBrief(response);
    assert.deepEqual(response, { accepted: true });
    if (result.destination !== "next") {
      const report = await f.api.status("parent", id, false);
      withoutBrief(report);
      assert.deepEqual(report?.latest?.result, result);
      assert.deepEqual(report?.execution.acceptance?.result, result);
      assert.deepEqual(report?.execution.acceptance?.requested, requested);
      reporting.push({ attempt: input.attempt, result, requested });
    }
  }
  async function settle({ call }: PhaseCall) {
    call.status = "succeeded";
    await f.api.execution.settled({
      outcome: "completed", thread: await f.bb.sdk.threads.get({ threadId: call.childThreadId }), lastAssistantText: null,
    });
  }
  async function answerAndResume(call: PhaseCall, answer: string) {
    await submit(call, escalateOutcome, decision);
    const saved = current(f, id);
    assert.ok(saved.decision);
    const decisionId = saved.decision.id;
    await assert.rejects(f.api.answer("thr_fixture_sibling", id, call.input.attempt, decisionId, answer, "human"), /owning parent/);
    await assert.rejects(f.api.answer("parent", id, "stale-attempt", decisionId, answer, "human"), /Stale owner decision/);
    withoutBrief(await f.api.answer("parent", id, call.input.attempt, decisionId, answer, "human"));
    answers.push({ id: saved.decision.id, answer });
    f.api = f.reload();
    const repeatBegin = () => phaseCall(f, call.call.childThreadId, { ...call.input, action: "begin" });
    await refused(repeatBegin, /decision.*pending/i);
    withoutBrief(await f.api.status("parent", id, false));
    await refused(() => f.api.resume("parent", id), /running|settle|active/i);
    await settle(call);
    const count = f.dispatches.length;
    withoutBrief(await f.api.advance("parent", saved.boundRunId!));
    assert.equal(f.dispatches.length, count);
    withoutBrief(await f.api.resume("parent", saved.boundRunId!, false, { attempt: call.input.attempt, decisions: [decisionId], operation: "revise" }));
    assert.equal(current(f, id).args.entry, "revise");
    await refused(repeatBegin, /current, bound Loop submission/);
    await assert.rejects(f.api.answer("parent", id, call.input.attempt, decisionId, answer, "human"), /Stale owner decision/);
  }
  function revisePlan(revision: PhaseCall, showsTimeInUtc: boolean) {
    const direction = revision.response.answers?.at(-1)?.answer;
    const defaultGreeting = direction?.match(/^Use (\w+) for the default\.$/)?.[1];
    assert.ok(defaultGreeting);
    plan = { defaultGreeting, showsTimeInUtc };
    const full = JSON.stringify(plan);
    f.snapshots.value = { ...f.snapshots.value, full, plan: full, meaning: full };
  }

  const initial = await begin("Review");
  assert.equal(plan.showsTimeInUtc, false);
  await submit(initial, finding);
  await settle(initial);
  await advanceTo(f, id, "revise");
  await answerAndResume(await begin("Revise"), "Use Birch for the default.");

  const firstRevision = await begin("Revise");
  revisePlan(firstRevision, false);
  assert.deepEqual(plan, { defaultGreeting: "Birch", showsTimeInUtc: false });
  await submit(firstRevision, nextOutcome);
  await settle(firstRevision);
  await advanceTo(f, id, "review");
  await answerAndResume(await begin("Review"), "Use Cedar for the default.");

  const secondRevision = await begin("Revise");
  revisePlan(secondRevision, true);
  await submit(secondRevision, nextOutcome);
  await settle(secondRevision);
  await advanceTo(f, id, "review");
  const cleanReview = await begin("Review");
  assert.deepEqual(plan, { defaultGreeting: "Cedar", showsTimeInUtc: true });
  await submit(cleanReview, nextOutcome);
  await settle(cleanReview);
  await advanceTo(f, id, "apply");
  await begin("Apply");
});

test("direct named Review clears without a preparation or a brief", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  assert.equal(f.store.preparation(handoff), undefined);
  const { childThreadId } = f.publish(handoff, "Review").calls[0];
  const response = await phaseCall(f, childThreadId, {
    handoff, attempt: current(f, handoff).args.attempt, phase: "Review", action: "begin",
  });
  assert.ok("clearance" in response && response.clearance);
  assert.ok(!Object.hasOwn(response, "brief"));
});

test("native Review findings allow checker repair but still veto a clean result", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  f.hooks.review = () => ({ findings: [{ evidence: "Native prerequisite missing" }], requirements: [] });
  await runPhase(f, id, iterateOutcome);
  assert.equal(current(f, id).latest?.blocker?.kind, "native-review");
  assert.deepEqual(planned(deliveryView(current(f, id))), ["Revise", "Review", "Apply", "Verify", "Archive"]);
  const repair = await advanceTo(f, id, "revise");
  assert.deepEqual(repair.args.rechecks?.Review?.verdict.result, iterateOutcome);
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "review");
  const { h } = await runPhase(f, id, nextOutcome);
  const before = f.dispatches.length;
  await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
  assert.equal(current(f, id).reviewed, undefined);
});

test("Review iterate cannot skip an unavailable native reassessment", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  f.hooks.review = input => {
    if (input.includeRequirements) return { findings: [], requirements: [] };
    throw new Error("Cannot run native validation");
  };
  const { h } = await runPhase(f, id, iterateOutcome);
  const before = f.dispatches.length;
  await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
  assert.equal(current(f, id).latest?.blocker?.kind, "native-review");
  assert.deepEqual(planned(deliveryView(current(f, id))), []);
  assert.equal(current(f, id).latest?.stop, true);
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
  const repaired = deliveryView(current(f, id))!;
  assert.equal(repaired.current.outcome, "next");
  assert.equal(current(f, id).verified, undefined);
  assert.deepEqual(repaired.phases[2], { phase: "Verify", status: "active", outcome: null, planned: ["Verify"] });
  const recheck = await advanceTo(f, id, "verify");
  const repair = deliveryView(recheck)!;
  assert.equal(repair.current.afterCorrection, true);
  assert.deepEqual(repair.history.map(row => row.phase), ["Review", "Apply", "Verify", "Apply", "Verify"]);
  assert.deepEqual(repair.history.map(row => row.heading), ["Review", "Apply", "Verify", "Verify", "Verify"]);
  assert.match(repair.history[3].title, /^Repair:/);
  assert.deepEqual(repair.phases.map(row => [row.phase, row.status]),
    [["Review", "done"], ["Apply", "done"], ["Verify", "active"], ["Archive", "planned"]]);
  assert.deepEqual(planned(repair), ["Archive"]);
  assert.equal(recheck.progress?.Verify?.repaired, true);
  assert.deepEqual(recheck.args.rechecks?.Verify?.repairs.map(repair => repair.phase), ["Apply"]);
  await runPhase(f, id, nextOutcome);
  assert.deepEqual(deliveryView(current(f, id))?.phases[2],
    { phase: "Verify", status: "done", outcome: "next", planned: [] });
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

test("a missing saved acceptance never advances a failed BB turn", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const id = started.handoff;
  const h = f.publish(id, "Review");
  h.calls[0].status = "failed";
  const before = f.dispatches.length;
  const report = await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
  assert.match(String(report.submissionDiagnostic), /No saved phase outcome/);
});

test("replaying a stopped checker preserves its first judgment and round", async t => {
  for (const phase of ["Review", "Verify"] as const) await t.test(phase, async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    if (phase === "Verify") {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "apply");
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "verify");
    }
    await runPhase(f, handoff, iterateOutcome);
    await advanceTo(f, handoff, phase === "Review" ? "revise" : "apply");
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, phase.toLowerCase());
    const { h, r, thread } = await runPhase(f, handoff);
    const submit = (result: typeof iterateOutcome | typeof nextOutcome) => phaseCall(f, thread, {
      action: "result", handoff, attempt: r.args.attempt, phase, result,
    });
    await assert.rejects(submit({ ...iterateOutcome, findings: [] }), /iterate requires/);
    const overlapping = await Promise.all([submit(iterateOutcome), submit(iterateOutcome)]);
    assert.deepEqual(overlapping, [{ accepted: true }, { accepted: true }]);
    await assert.rejects(submit(nextOutcome), /already accepted/i);
    h.calls[0].status = "succeeded";
    const before = f.dispatches.length;
    const report = await f.reload().advance("parent", h.run.id);
    assert.equal(report.stopReason?.kind, "checker-progress");
    assert.equal(f.dispatches.length, before);
    const saved = current(f, handoff);
    assert.deepEqual(planned(deliveryView(saved)), [], "a stopped checker has no fixed successor");
    assert.equal(saved.progress?.[phase]?.rounds, 2);
    assert.equal(saved.acceptances?.filter(entry => entry.call === h.calls[0].id).length, 1);
    assert.deepEqual(saved.latest?.result, iterateOutcome);
    await assert.rejects(f.api.resume("parent", handoff), /exact stopped run/);
    await f.reload().resume("parent", h.run.id);
    const restarted = current(f, handoff);
    assert.equal(restarted.progress?.[phase], undefined);
    assert.equal(restarted.args.rechecks?.[phase]?.verdict.call, h.calls[0].id);
  });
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

test("a routine answer while Review is live only takes effect on an explicit settled resume", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "revise");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "review");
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
  await f.api.answer("parent", id, r.args.attempt, saved.decision!.id, "Use A", "parent");
  await assert.rejects(f.api.resume("parent", id), /running|settle|active/i);
  await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" }),
    /pending/);
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review", result: iterateOutcome });
  assert.deepEqual(current(f, id).progress, r.progress);
  const submitted = { ...nextOutcome, reason: "Proceed after the answer" };
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review", result: submitted });
  h.calls[0].status = "succeeded";
  const before = f.dispatches.length;
  await f.api.advance("parent", saved.boundRunId!);
  assert.equal(f.dispatches.length, before);
  const blocked = current(f, id);
  assert.deepEqual(blocked.latest?.result, escalateOutcome);
  assert.deepEqual(blocked.acceptances?.at(-1)?.result, submitted);
  assert.equal(blocked.latest?.blocker?.kind, "decision");
  assert.equal(blocked.reviewed, undefined);
  assert.deepEqual(blocked.progress, r.progress);
  assert.deepEqual(blocked.decision, { ...saved.decision, answer: "Use A" });
  const resumed = await f.api.resume("parent", saved.boundRunId!, false, { attempt: r.args.attempt, decisions: [saved.decision!.id], operation: "continue" });
  assert.ok(resumed?.runId);
  assert.equal("previewDirective" in resumed, false);
  assert.equal(current(f, id).args.entry, "review");
  assert.ok(current(f, id).args.answers?.some(answer => answer.id === saved.decision!.id && answer.answer === "Use A"));
  assert.deepEqual(current(f, id).args.rechecks, r.args.rechecks);
  const { h: fresh, stage } = await runPhase(f, id);
  const worker = fresh.calls[0].childThreadId;
  const input = { handoff: id, attempt: current(f, id).args.attempt, phase: stage };
  const clearance = await phaseCall(f, worker, { ...input, action: "begin" });
  assert.ok("clearance" in clearance);
  assert.deepEqual(clearance.accepted.filter(entry => entry.superseded).map(entry => entry.acceptanceId),
    blocked.acceptances?.filter(entry => entry.superseded).map(entry => entry.acceptanceId));
  assert.deepEqual(clearance.accepted.find(entry => entry.call === h.calls[0].id)?.blocker, {
    kind: "routine", evidence: decision.evidence, fromRequest: h.calls[0].id,
  });
  await phaseCall(f, worker, { ...input, action: "result", result: nextOutcome });
  fresh.calls[0].status = "succeeded";
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");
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
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.equal(saved.decision, undefined);
  assert.equal(saved.latest?.blocker?.kind, "permission");
});

for (const timing of ["acceptance", "replay"] as const) {
  test("Apply drift at " + timing + " survives permission evidence and restoration", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, "apply");
    const { h, thread, r } = await runPhase(f, handoff);
    const input = { action: "result", phase: "Apply", handoff, attempt: r.args.attempt,
      result: escalateOutcome, decision: { ...reconnect, kind: "permission", planRevision: false } };
    const before = f.snapshots.value;
    if (timing === "replay") {
      await phaseCall(f, thread, input);
      f.hooks.events = worker => worker === thread ? [{
        id: "fixture-approval", seq: 1, threadId: worker, type: "system/permissionGrant/lifecycle", createdAt: 3,
        scope: lifecycleEvents(worker)[1].scope,
        data: { interactionId: "fixture-approval", status: "resolved", resolution: { decision: "deny" } },
      }] : [];
    }
    f.snapshots.value = { ...before, full: "changed", meaning: "changed plan" };
    await phaseCall(f, thread, input);
    assert.equal(current(f, handoff).decision?.kind, "scope");
    await phaseCall(f, thread, input);
    h.calls[0].status = "succeeded";
    delete f.hooks.events;
    f.snapshots.value = before;
    const api = f.reload();
    const status = (await api.status("parent", h.run.id))!;
    assert.equal(status.stopReason?.kind, "permission");
    assert.deepEqual(status.decisions.map(d => d.origin), ["drift"]);
    assert.equal(status.decisions[0].required, "human");
    assert.equal(status.decisions[0].fingerprint, "changed");
    assert.throws(() => api.question("parent", h.run.id, r.args.attempt, reconnect));
    await assert.rejects(api.resume("parent", h.run.id), /observed drift/);
    assert.equal(f.dispatches.length, 2);
    assert.equal(current(f, handoff).writerEvidence.grants.length, 2);
  });
}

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
  await assert.rejects(f.api.resume("parent", id), /unresolved escalation/);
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
  const reviewedInputs = f.snapshots.value;
  const changedInputs = { ...reviewedInputs, full: "changed-inputs", meaning: "changed plan" };
  f.snapshots.value = changedInputs;
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Apply", result: nextOutcome });
  const saved = current(f, id);
  assert.ok(saved.decision?.planRevision);
  assert.equal(saved.latest?.blocker?.kind, "revision");
  const apply = { handoff: id, attempt: r.args.attempt, phase: "Apply" };
  f.snapshots.value = reviewedInputs;
  const restored = { ...nextOutcome, reason: "Reviewed files were restored" };
  await phaseCall(f, thread, { ...apply, action: "result", result: restored });
  assert.equal(current(f, id).applied, undefined);
  assert.deepEqual(current(f, id).latest?.result, nextOutcome);
  assert.deepEqual(current(f, id).acceptances?.at(-1)?.result, restored);
  assert.equal(current(f, id).latest?.blocker?.kind, "revision");
  f.snapshots.value = changedInputs;
  const repeated = { ...nextOutcome, reason: "Plan drifted again" };
  await phaseCall(f, thread, { ...apply, action: "result", result: repeated });
  assert.deepEqual(current(f, id).decision, saved.decision);
  const processes = [{ pid: 1234, label: "fixture command" }];
  const requestAgain = { kind: "scope", planRevision: true, question: "Replace the decision?",
    evidence: "Another request", consequence: "Use another plan" };
  await phaseCall(f, thread, { ...apply, action: "result", result: escalateOutcome, decision: requestAgain, processes });
  const blocked = current(f, id);
  assert.deepEqual(blocked.decision, saved.decision);
  const revisionPath = ["Revise", "Review", "Apply", "Verify", "Archive"];
  assert.deepEqual(planned(deliveryView(blocked)), revisionPath);
  assert.deepEqual(blocked.decisionSources, saved.decisionSources);
  assert.deepEqual(blocked.latest?.result, nextOutcome);
  assert.deepEqual(blocked.acceptances?.at(-1)?.requested, requestAgain);
  assert.deepEqual(blocked.clearance?.processes, processes);
  assert.deepEqual(blocked.writerEvidence.grants.find(grant => grant.call === blocked.latest?.call)?.processes, processes);
  assert.deepEqual(blocked.acceptances?.filter(entry => entry.attempt === r.args.attempt).map(entry => entry.result),
    [nextOutcome, restored, repeated, escalateOutcome]);

  await f.api.answer("parent", id, r.args.attempt, saved.decision.id, "Revise the approved plan", "human");
  assert.deepEqual(planned(deliveryView(current(f, id))), revisionPath);
  f.snapshots.value = reviewedInputs;
  await assert.rejects(phaseCall(f, thread, { ...apply, action: "begin" }), /pending/);
  await assert.rejects(phaseCall(f, thread, { ...apply, action: "opened" }), /pending/);
  const afterAnswer = { ...nextOutcome, reason: "Proceed on the original attempt" };
  await phaseCall(f, thread, { ...apply, action: "result", result: afterAnswer });
  const answered = current(f, id);
  assert.deepEqual(answered.decision, { ...saved.decision, answer: "Revise the approved plan" });
  assert.deepEqual(answered.latest?.result, nextOutcome);
  assert.deepEqual(answered.acceptances?.at(-1)?.result, afterAnswer);
  assert.equal(answered.latest?.blocker?.kind, "revision");
  assert.equal(answered.applied, undefined);
  assert.deepEqual(answered.clearance?.processes, processes);

  h.calls[0].status = "succeeded";
  const before = f.dispatches.length;
  await f.api.advance("parent", h.run.id);
  assert.equal(f.dispatches.length, before);
  f.snapshots.value = changedInputs;
  await f.api.resume("parent", saved.boundRunId!, false, { attempt: r.args.attempt, decisions: [saved.decision.id], operation: "revise" });
  const revised = current(f, id);
  assert.equal(revised.args.entry, "revise");
  assert.equal(revised.args.revisionId, saved.decision.id);
  assert.equal(revised.reviewedDecision, undefined);
  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).revisedDecision, saved.decision.id);
  await advanceTo(f, id, "review");
  await runPhase(f, id, iterateOutcome);
  assert.equal(current(f, id).reviewedDecision, undefined);
  const correction = await advanceTo(f, id, "revise");
  assert.equal(correction.args.revisionId, saved.decision.id);
  assert.deepEqual(correction.args.rechecks?.Review?.verdict.result, iterateOutcome);
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "review");
  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).reviewedDecision, saved.decision.id);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).applied?.full, changedInputs.full);
  await advanceTo(f, id, "verify");
});

test("an independently created child gets no clearance", async t => {
  for (const mode of ["call", "worker"] as const) {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    await runPhase(f, id, nextOutcome);
    await advanceTo(f, id, "apply");
    const r = current(f, id);
    const h = f.publish(id, "Apply");
    const thread = h.calls[0].childThreadId!;
    if (mode === "call") {
      h.calls.unshift({ ...h.calls[0], id: "failed-call", status: "failed", childThreadId: "old-worker" });
      f.workers.set("old-worker", { callId: "failed-call", runId: h.run.id });
    } else {
      f.workers.set("old-worker", { callId: h.calls[0].id, runId: h.run.id });
    }
    await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Apply" }),
      /Missing or conflicting BB identity/);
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
  h.calls[0].status = "succeeded";
  const saved = current(f, id);
  assert.deepEqual(saved.clearance?.processes, [{ pid: 4321, label: "build" }]);
  assert.deepEqual(saved.writerEvidence.grants[0].processes, [{ pid: 4321, label: "build" }]);

  f.hooks.processes = () => [4321];
  f.hooks.processIdentity = () => ({ started: "now" });
  await assert.rejects(f.api.close("parent", id), /settlement|process/);
});

test("the exact Archive worker CLI authorizes the helper, then Loop closes after disk proof and settlement", async t => {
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
  const began = await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Archive" });
  assert.ok("nextAction" in began);
  assert.equal(began.nextAction?.kind, "run-helper");
  const intent = current(f, id).assessed!;
  const cli = loopCommand(f.api);
  const input = { handoff: id, attempt: r.args.attempt, phase: "Archive" };
  const helper = (action: "archive-info" | "authorize", ctx: Partial<PluginCliContext>, args = input) =>
    cli(["phase", JSON.stringify({ ...args, action, ...(action === "authorize" && { pid: 4321 }) }), "--json"], ctx as PluginCliContext);
  let processReads = 0;
  f.hooks.processIdentity = () => { processReads++; return {}; };
  const before = current(f, id);
  const retired = await cli(["phase", JSON.stringify({ ...input, action: "observe" }), "--json"], { threadId: thread } as PluginCliContext);
  assert.equal(retired.exitCode, 1);
  const [issue] = JSON.parse(JSON.parse(retired.stdout!).error);
  assert.equal(issue.code, "invalid_value");
  assert.deepEqual(issue.path, ["action"]);
  for (const action of ["archive-info", "authorize"] as const) {
    for (const ctx of [{}, { threadId: "parent" }, { threadId: "thr_fixture_other_worker" }]) {
      const refusal = await helper(action, ctx);
      assert.equal(refusal.exitCode, 1);
      assert.deepEqual(Object.keys(JSON.parse(refusal.stdout!)), ["error"]);
    }
    assert.equal((await helper(action, { threadId: thread }, { ...input, attempt: "fixture-stale-attempt" })).exitCode, 1);
    assert.equal((await helper(action, { threadId: thread }, { ...input, phase: "Verify" })).exitCode, 1);
  }
  assert.equal(processReads, 0);
  assert.deepEqual(current(f, id), before);
  const info = await helper("archive-info", { threadId: thread });
  assert.equal(info.exitCode, 0, info.stderr);
  assert.equal(JSON.parse(info.stdout!).change, request.change);
  const authorized = await helper("authorize", { threadId: thread });
  assert.equal(authorized.exitCode, 0, authorized.stderr);
  assert.deepEqual(JSON.parse(authorized.stdout!).invocation, intent.invocation);
  assert.equal(processReads, 1);
  assert.equal(current(f, id).intent?.id, intent.id);
  f.hooks.processes = () => [];
  const existing = await phaseCall(f, thread, { ...input, action: "begin" });
  assert.ok("nextAction" in existing);
  assert.equal(existing.nextAction?.kind, "end-call");
  const after = current(f, id);
  assert.equal((await helper("archive-info", { threadId: thread })).exitCode, 1);
  assert.equal((await helper("authorize", { threadId: thread })).exitCode, 1);
  await assert.rejects(phaseCall(f, thread, { ...input, action: "observe" }), /Invalid option/);
  await assert.rejects(phaseCall(f, thread, { ...input, action: "result", result: nextOutcome }), /not allowed for this phase/);
  assert.deepEqual(current(f, id), after);
  assert.equal(processReads, 1);
  h.calls[0].status = "succeeded";
  let nativeLive = false, observations = 0;
  f.hooks.processes = () => nativeLive ? [4321] : [];
  f.hooks.processIdentity = () => nativeLive ? { started: "fixture-process" } : {};
  f.hooks.observe = () => {
    observations++;
    nativeLive = true;
    return { kind: "success", change: request.change, intentId: intent.id, checks: intent.checks,
      active: r.workspace.changeDir, archive: intent.destination, specRoot: "/specs",
      differences: [], lastAction: intent.lastAction, gitStatus: [], observation: "disk" };
  };
  const confirmed = await f.api.status("parent", id);
  assert.equal(confirmed?.disposition, "confirmed-archive");
  assert.equal(confirmed?.checkoutReleased, false);
  nativeLive = false;
  const status = await f.api.status("parent", id);
  assert.equal(status?.disposition, "confirmed-archive");
  assert.equal(status?.checkoutReleased, true);
  assert.equal(status?.execution.acceptance, undefined);
  assert.equal(observations, 1);
});

test("exact Archive status alone can reconcile intent and release the checkout, unlike earlier Review status", async t => {
  const f = harness(t);
  const { handoff, runId } = (await f.api.start("parent", request))!;
  for (const next of ["apply", "verify", "archive"]) {
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, next);
  }
  const { r, h, thread } = await runPhase(f, handoff);
  await phaseCall(f, thread, { phase: "Archive", handoff, attempt: r.args.attempt, action: "authorize", pid: 4321 });
  h.calls[0].status = "succeeded";
  const review = (await f.api.status("parent", runId))!;
  assert.equal(review.phase, "Review");
  assert.equal(review.disposition, "pending");
  assert.equal(review.checkoutReleased, false);
  assert.equal(f.reads.includes("observe"), false);
  const archive = (await f.api.status("parent", h.run.id))!;
  assert.equal(archive.disposition, "confirmed-archive");
  assert.equal(archive.checkoutReleased, true);
  assert.equal(f.reads.filter(read => read === "observe").length, 1);
  assert.equal(f.dispatches.length, 4);
});

test("Archive keeps the exact helper failure before or after intent", async t => {
  for (const control of ["before intent", "matching disk", "conflicting disk"] as const) await t.test(control, async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    for (const next of ["apply", "verify", "archive"]) {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, next);
    }
    const { r, h, thread } = await runPhase(f, handoff);
    const phase = { phase: "Archive", handoff, attempt: r.args.attempt };
    const intent = r.assessed!;
    const authorized = control !== "before intent";
    const matching = control === "matching disk";
    if (authorized) await phaseCall(f, thread, { ...phase, action: "authorize", pid: 4321 });
    if (authorized) {
      await assert.rejects(phaseCall(f, thread, { ...phase, action: "result", result: escalateOutcome, decision: reconnect }),
        /intent/);
      assert.throws(() => f.api.question("parent", h.run.id, phase.attempt, reconnect), /completed/);
    }
    const reason = "Archive helper exit code 7\nfixture stderr";
    const result = await phaseCall(f, thread, { ...phase, action: "result", result: { ...escalateOutcome, reason } });
    assert.deepEqual(result, { accepted: true });
    await assert.rejects(phaseCall(f, thread, { ...phase, action: "authorize", pid: 4321 }), /intent|escalation/i);
    assert.equal(f.reads.filter(r => r === "gate").length, authorized ? 1 : 0);
    h.calls[0].status = "succeeded";
    f.hooks.observe = () => {
      assert.equal(authorized, true);
      return { kind: matching ? "success" : "inspection", change: request.change, intentId: intent.id,
        checks: intent.checks, active: r.workspace.changeDir, archive: intent.destination, specRoot: "/specs",
        differences: matching ? [] : ["fixture disk differs"], lastAction: intent.lastAction, gitStatus: [], observation: "disk" };
    };
    const status = await f.reload().advance("parent", h.run.id);
    assert.equal(status.execution.acceptance?.call, h.calls[0].id);
    assert.deepEqual(status.execution.acceptance?.result, { ...escalateOutcome, reason });
    assert.equal(status.disposition, matching ? "confirmed-archive" : authorized ? "inspection" : "pending");
    assert.equal(status.checkoutReleased, matching);
    assert.equal(status.inspectionReason, authorized && !matching ? "fixture disk differs" : undefined);
    assert.equal(f.dispatches.length, 4);
  });
});

test("native permission evidence on next withholds checkpoints and continuation", async t => {
  for (const phase of ["Review", "Verify"] as const) {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    if (phase === "Verify") {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "apply");
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "verify");
    }
    const worker = "child-" + current(f, handoff).args.attempt;
    f.hooks.events = thread => thread === worker ? [{
      id: "permission-1", seq: 99, threadId: thread, createdAt: 3,
      type: "system/permissionGrant/lifecycle",
      scope: lifecycleEvents(thread)[1].scope,
      data: { interactionId: "i1", status: "denied", resolution: { decision: "deny" } },
    }] : [];
    const { h } = await runPhase(f, handoff, nextOutcome);
    const saved = current(f, handoff);
    assert.equal(saved.latest?.blocker?.kind, "permission");
    assert.equal(saved.latest?.stop, true);
    assert.equal(phase === "Verify" ? saved.verified : saved.reviewed, undefined);
    assert.equal(saved.assessed, undefined);
    const count = f.dispatches.length;
    await f.api.advance("parent", h.run.id);
    assert.equal(f.dispatches.length, count);
  }
});

test("an assigned Archive worker ends after helper success or an existing intent", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const prompt = phaseAssignment(current(f, started.handoff).args, "Archive");
  assert.match(prompt, /Follow the single nextAction returned by Archive begin clearance/);
  assert.match(prompt, /at most once/);
  assert.match(prompt, /succeeds.*end the turn/i);
  assert.doesNotMatch(prompt, /openspec_loop_phase observe/);
  assert.doesNotMatch(prompt, /bb_workflow_result|await agent\(/);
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
  h.calls[0].status = "failed";
  f.store.update(current(f, id), row => {
    row.progress = { Verify: { rounds: 3, fingerprint: "input-hash", repaired: false } };
  });

  const status = await f.api.status("parent", id);
  assert.equal((status?.recovery as { kind?: string } | undefined)?.kind, "verify-only");
  const failed = deliveryView(current(f, id))!;
  assert.equal(failed.current.state, "failed");
  assert.equal(failed.current.outcome, null);
  assert.deepEqual(planned(failed), [], "a failed Verify cannot predict Archive as its successor");
  const resumed = await f.api.resume("parent", id, true);
  assert.ok(resumed?.runId);
  const saved = current(f, id);
  assert.equal(saved.args.entry, "verify");
  const retry = deliveryView(saved)!;
  assert.equal(retry.current.afterCorrection, undefined);
  assert.deepEqual(planned(retry), ["Archive"]);
  assert.ok(saved.args.verifyCheckpoint);
  assert.equal(saved.progress?.Verify?.rounds, 3);

  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, nextOutcome);
  await advanceTo(f, id, "verify");
  await runPhase(f, id, nextOutcome);
  const archive = await advanceTo(f, id, "archive");
  assert.equal(archive.args.entry, "archive");
  assert.ok(archive.verified);
  assert.ok(archive.assessed);
});

test("an invalid Review result is corrected in the original worker turn", async t => {
  const f = harness(t);
  const started = (await f.api.start("parent", request))!;
  const scope = { handoff: started.handoff, attempt: started.attempt, phase: "Review" as const };
  const thread = started.execution.workerId!;
  await phaseCall(f, thread, { action: "begin", ...scope });
  await assert.rejects(phaseCall(f, thread, {
    action: "result", ...scope, result: { ...nextOutcome, findings: [issue] },
  }), /next requires zero findings/);
  assert.equal(current(f, started.handoff).latest, undefined);
  assert.deepEqual(await phaseCall(f, thread, { action: "result", ...scope, result: nextOutcome }), { accepted: true });
  const [call] = f.publish(started.handoff, "Review").calls;
  call.status = "succeeded";
  const advanced = await f.api.advance("parent", started.runId);
  assert.equal(advanced.phase, "Apply");
  const events = await f.bb.sdk.threads.events.list({ threadId: thread, limit: 20 });
  assert.equal(events.filter(event => event.type === "client/turn/requested").length, 1);
  assert.deepEqual(f.dispatches.map(({ entry }) => entry), ["review", "apply"]);
});

test("owner stop blocks clearance and starts no successor", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await f.api.stop("parent", id);
  assert.equal(current(f, id).ownerStopped, true);
  const before = f.dispatches.length;
  await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" }),
    /Wait read-only/);
  assert.equal(f.dispatches.length, before);
});

test("a result submitted while background tasks run is refused with a correction", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  f.hooks.backgroundTasks = () => ({ backgroundTasks: [
    { itemId: "task-1", description: "Run the test suite", taskType: "local_bash" },
  ] });
  const out = await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review", result: nextOutcome }) as
    { accepted?: boolean; correction?: { tasks?: { id: string }[] } };
  assert.equal(out.accepted, false);
  assert.equal(out.correction?.tasks?.[0].id, "task-1");
  assert.equal(current(f, id).latest, undefined);
});

test("a refused begin records its exact error and a successful clearance clears it", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  f.store.update(current(f, id), row => {
    row.decision = { id: "pending-decision", question: "Question?", evidence: "Evidence", consequence: "Consequence", planRevision: false };
  });
  await assert.rejects(phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" }),
    /pending/);
  const refusal = current(f, id).beginRefusal;
  assert.equal(refusal?.worker, thread);
  f.store.update(current(f, id), row => { delete row.decision; });
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  assert.equal(current(f, id).beginRefusal, undefined);
  const cleared = (await f.reload().status("parent", h.run.id))!;
  assert.equal(cleared.beginRefusal, undefined);
  assert.equal(cleared.stopReason, undefined);
  assert.equal(cleared.execution.clearanceRefused, true);
  assert.deepEqual(cleared.execution.beginRefusal, refusal);
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: "Review", result: nextOutcome });
  h.calls[0].status = "succeeded";
  await advanceTo(f, id, "apply");
  const api = f.reload();
  assert.equal((await api.status("parent", id))?.execution.clearanceRefused, false);
  assert.deepEqual((await api.status("parent", h.run.id))?.execution.beginRefusal, refusal);
  const view = deliveryView(current(f, id), h.run.id)!;
  assert.equal(view.current.clearanceRefused, false);
  assert.equal(view.selected.clearanceRefused, true);
  assert.equal(view.history.find(run => run.runId === h.run.id)?.clearanceRefused, true);
  assert.doesNotMatch(JSON.stringify(view), /beginRefusal|pending-decision/);
});

test("resumptions retain exact evidence beyond 48 accepted calls without widening clearance", async t => {
  const f = harness(t);
  const initial = (await f.api.start("parent", request))!;
  const { handoff } = initial;
  f.hooks.review = () => { throw new Error("Cannot read the plan"); };
  await assert.rejects(runPhase(f, handoff), /Cannot read the plan/);
  const refusal = current(f, handoff).beginRefusal;
  assert.ok(refusal);
  f.publish(handoff, "Review").calls[0].status = "failed";
  delete f.hooks.review;

  const { runId, attempt } = await f.api.resume("parent", handoff);
  const { h, thread } = await runPhase(f, handoff);
  const scope = { handoff, attempt, phase: "Review", action: "result" };
  await phaseCall(f, thread, { ...scope, result: nextOutcome });
  f.hooks.events = worker => worker === thread ? [{
    id: "fixture-denial", seq: 1, threadId: worker, type: "system/permissionGrant/lifecycle", createdAt: 3,
    scope: lifecycleEvents(worker)[1].scope,
    data: { interactionId: "fixture-denial", status: "resolved", resolution: { decision: "deny" } },
  }] : [];
  assert.deepEqual(await phaseCall(f, thread, { ...scope, result: escalateOutcome }), { accepted: false, blocked: true });
  h.calls[0].status = "succeeded";
  const blocked = await f.api.advance("parent", runId);
  assert.equal(blocked.stopReason?.kind, "permission");
  assert.equal(f.dispatches.length, 2);
  const [original, audit] = current(f, handoff).acceptances!;
  assert.ok(audit.superseded && audit.acceptanceId);
  delete f.hooks.events;

  await f.api.resume("parent", handoff);
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "apply");
  const apply = await runPhase(f, handoff, nextOutcome);
  const reviews = [];
  for (let round = 1; round <= 48; round++) {
    await f.api.resume("parent", handoff);
    const review = await runPhase(f, handoff, { ...nextOutcome, reason: "Inspect input " + round });
    reviews.push(review.h.calls[0].id);
  }
  const api = f.reload();
  const prior = (await api.status("parent", initial.runId))!;
  assert.deepEqual(prior.execution.beginRefusal, refusal);
  assert.equal(prior.execution.acceptance, undefined);
  assert.equal(prior.beginRefusal, undefined);
  const first = (await api.status("parent", runId))!;
  assert.deepEqual(first.execution.acceptance, original);
  assert.deepEqual(first.execution.superseded, [audit]);
  assert.deepEqual(first.stopReason, blocked.stopReason);
  assert.equal(first.acceptedRounds.length, 51);
  assert.equal(first.acceptedRounds[1].sameWorkspace, true);
  const saved = current(f, handoff);
  const count = f.dispatches.length;
  await api.advance("parent", runId);
  await api.advance("parent", saved.predecessor!);
  assert.equal(f.dispatches.length, count);
  assert.equal(current(f, handoff).latest?.call, reviews.at(-1));
  assert.equal(current(f, handoff).intent, undefined);

  const resumed = await api.resume("parent", handoff);
  assert.equal(resumed.execution.acceptance, undefined);
  const clearance = await phaseCall(f, resumed.execution.workerId!, {
    action: "begin", handoff, attempt: resumed.attempt, phase: "Review",
  });
  assert.ok("clearance" in clearance);
  assert.deepEqual(clearance.accepted.map(entry => entry.call), [apply.h.calls[0].id, ...reviews.slice(-24)]);
  assert.deepEqual(clearance.evidence, { Review: reviews.at(-1), Apply: apply.h.calls[0].id });
});

test("supported BB versions are gated to the declared minimum", () => {
  assert.equal(supportedBbVersion("0.52.0"), true);
  assert.equal(supportedBbVersion("0.53.1"), true);
  assert.equal(supportedBbVersion("0.51.0"), false);
  assert.equal(supportedBbVersion("0.52.0-beta.1"), false);
  assert.equal(supportedBbVersion(undefined), false);
});

test("a terminal run with an active reporting worker is shown as settling until its window expires", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const r = current(f, id);
  const h = f.publish(id, "Review");
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: "Review" });
  h.calls[0].status = "succeeded";
  f.hooks.listed = (worker: string) => worker === thread ? { status: "running", runtime: { displayStatus: "running" } } : {};
  const status = await f.api.status("parent", id);
  assert.equal((status?.settling as { worker?: string } | undefined)?.worker, thread);
  assert.equal(status?.settlement, undefined);
});

test("owner close reports owner-closed durably", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const { h } = await runPhase(f, id, nextOutcome);
  const closed = await f.api.close("parent", id);
  assert.equal(closed?.disposition, "owner-closed");
  assert.equal(closed?.checkoutReleased, true);
  const status = await f.api.status("parent", id);
  assert.equal(status?.disposition, "owner-closed");
  assert.equal(status?.checkoutReleased, true);
  let workerReads = 0;
  f.hooks.thread = () => { workerReads++; };
  assert.equal((await f.api.resume("parent", id)).disposition, "owner-closed");
  assert.equal((await f.api.advance("parent", h.run.id)).disposition, "owner-closed");
  assert.equal(workerReads, 0);
});

test("stale release preserves Loop acceptance and its exact BB completion", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, nextOutcome);
  const saved = (await f.api.status("parent", handoff))!.execution;
  assert.ok(f.store.staleRelease(f.store.get(handoff), "other", "parent deleted"));
  const status = (await f.api.status("parent", handoff))!;
  assert.equal(status.disposition, "stale-released");
  assert.equal(status.acceptedRounds[0].destination, "next");
  assert.deepEqual(status.execution.completion, saved.completion);
  assert.deepEqual(status.execution.acceptance, saved.acceptance);
});

test("a stopped or cancelled Archive still reconciles an existing intent exactly once", async t => {
  for (const stop of ["owner", "cancelled", "conflict"]) {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    for (const entry of ["apply", "verify", "archive"]) {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, entry);
    }
    const { h, r, thread } = await runPhase(f, handoff);
    const intent = r.assessed!;
    await phaseCall(f, thread, { action: "authorize", phase: "Archive", handoff, attempt: r.args.attempt, pid: 4321 });
    if (stop === "owner") f.store.update(f.store.get(handoff), v => { v.ownerStopped = true; });
    h.calls[0].status = stop === "cancelled" ? "cancelled" : "succeeded";
    f.hooks.processes = () => [];
    const before = f.store.get(handoff);
    const observed = { kind: "inspection" as const, change: request.change, intentId: intent.id,
      checks: intent.checks, active: r.workspace.changeDir, archive: intent.destination, specRoot: "/specs",
      differences: ["changed"], lastAction: intent.lastAction, gitStatus: [], observation: "disk" };
    if (stop === "conflict") {
      const first = f.store.finish(before, observed);
      assert.deepEqual(f.store.finish(before, observed), first);
      assert.throws(() => f.store.finish(before, { ...observed, kind: "success", differences: [] }));
      assert.throws(() => f.store.finish(before, { ...observed, observation: "different" }));
      assert.deepEqual(f.store.get(handoff), first);
      assert.equal(f.store.get(handoff).closed, undefined);
      assert.ok(f.db.prepare("SELECT handoff FROM workflow_archive_holds WHERE handoff=?").get(handoff));
      continue;
    }
    let observations = 0;
    f.hooks.observe = () => {
      observations++;
      return { ...observed, kind: "success", differences: [] };
    };
    const result = await f.api.advance("parent", h.run.id);
    assert.equal(result.disposition, "confirmed-archive", JSON.stringify(result.settlement ?? result.disposition));
    assert.equal(result.checkoutReleased, true);
    await f.api.advance("parent", h.run.id);
    assert.equal(observations, 1);
    assert.equal(f.dispatches.length, 4);
  }
});

test("only the winning first reservation issues a delivery preview", async t => {
  const f = harness(t);
  const cli = loopCommand(f.api);
  const call = async (...argv: string[]) => {
    const result = await cli(argv, { threadId: "parent" } as PluginCliContext);
    assert.equal(result.exitCode, 0, result.stderr);
    return JSON.parse(result.stdout!);
  };
  const failed = await cli(["start", "../invalid", "--json"], { threadId: "parent" } as PluginCliContext);
  assert.equal(failed.exitCode, 1);
  assert.equal(JSON.parse(failed.stdout!).previewDirective, undefined);
  const receipts = await Promise.all([call("start", request.change), call("start", request.change, "--json")]);
  const first = receipts[0];
  const replay = await call("start", request.change);
  const status = await call("status", first.runId, "--json");
  await runPhase(f, first.handoff, nextOutcome);
  const successor = await call("advance", first.runId);
  const duplicate = await call("advance", first.runId, "--json");
  assert.deepEqual([...receipts, replay, status, successor, duplicate].flatMap(r => r.previewDirective ?? []),
    ['::openspec-loop-preview{handoff="' + first.handoff + '"}']);
  for (const r of [...receipts, replay, status, successor, duplicate]) {
    assert.equal(r.handoff, first.handoff);
    assert.equal(r.execution.runId, r.runId);
    assert.equal(r.execution.phase, r.phase);
    assert.ok(r.execution.state);
  }
  assert.equal(replay.runId, first.runId);
  assert.equal(successor.phase, "Apply");
  assert.equal(duplicate.runId, successor.runId);
  assert.equal(f.dispatches.length, 2);
});

const reconnect = {
  kind: "routine", planRevision: true, question: "Cover reconnect?",
  evidence: "Missing reconnect test", consequence: "Add the missing case",
} as const;

test("routine revision is independent of decision authority", () => {
  const operation = { action: "result", handoff: "h", attempt: "a", phase: "Apply", result: escalateOutcome };
  for (const kind of ["routine", "scope", "permission"]) {
    for (const planRevision of [true, false]) {
      const decision = { ...reconnect, kind, planRevision };
      if (kind === "permission" && planRevision)
        assert.throws(() => phaseInput.parse({ ...operation, decision }));
      else assert.deepEqual(phaseInput.parse({ ...operation, decision }).decision, decision);
    }
  }
  for (const invalid of [
    { decision: { ...reconnect, unknown: true } }, { action: "begin", decision: reconnect },
    { result: nextOutcome, decision: reconnect }, { result: iterateOutcome, decision: reconnect },
    { result: { ...escalateOutcome, findings: [{ ...issue, location: "" }] } },
    { result: { ...escalateOutcome, findings: [{ ...issue, unknown: true }] } },
  ]) assert.throws(() => phaseInput.parse({ ...operation, ...invalid }));
});

test("parent opens and elevates a bare escalation without replacing the worker response", async t => {
  const f = harness(t);
  const { handoff, runId, attempt } = (await f.api.start("parent", request))!;
  const { thread } = await runPhase(f, handoff, escalateOutcome);
  const invoke = (args: string[], threadId = "parent") =>
    loopCommand(f.reload())([...args, "--json"], { threadId } as PluginCliContext);
  const question = ["question", runId, attempt, "--kind", "routine", "--question", reconnect.question,
    "--evidence", reconnect.evidence, "--consequence", reconnect.consequence, "--plan-revision"];
  for (const wrong of [[...question, "--elevate", "x"], [...question, "--kind", "scope"], question.slice(0, -2)])
    assert.equal((await invoke(wrong)).exitCode, 1);
  assert.equal((await invoke(question, thread)).exitCode, 1);
  assert.equal((await invoke(question)).exitCode, 0);
  assert.equal((await invoke(question)).exitCode, 1);
  const d = current(f, handoff).decisions![0];
  const elevate = ["question", runId, attempt, "--elevate", d.id];
  assert.equal((await invoke(elevate)).exitCode, 0);
  assert.equal((await invoke(elevate)).exitCode, 1);
  const answer = ["answer", handoff, attempt, d.id, "--answer", "  Keep both cases.  "];
  for (const wrong of [answer, [...answer, "--source", "parent"], [...answer, "--source", "human", "--adopt", "input"]])
    assert.equal((await invoke(wrong)).exitCode, 1);
  const response = [...answer, "--source", "human"];
  assert.equal((await invoke(response)).exitCode, 0);
  assert.equal((await invoke(response)).exitCode, 1);
  const status = (await f.reload().status("parent", runId))!;
  const saved = status.decisions[0];
  assert.equal(saved.origin, "parent");
  assert.equal(saved.kind, "routine");
  assert.equal(saved.required, "human");
  assert.equal(saved.answer, "  Keep both cases.  ");
  assert.equal(saved.source, "human");
  assert.ok(saved.openedAt <= saved.elevatedAt! && saved.elevatedAt! <= saved.answeredAt!);
  assert.equal(saved.call, status.execution.callId);
  assert.deepEqual(status.execution.acceptance?.result, escalateOutcome);
  assert.equal(f.dispatches.length, 1);
});

test("owner Stop preserves an eligible bare escalation and remains in force after elevation and answer", async t => {
  const f = harness(t);
  const { handoff, runId, attempt } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, escalateOutcome);
  await f.api.stop("parent", runId);
  const peer = f.reload();
  await assert.rejects(peer.resume("parent", runId), /Open a decision/);
  const { decision } = peer.question("parent", runId, attempt, reconnect);
  peer.question("parent", runId, attempt, { elevate: decision });
  await assert.rejects(peer.answer("parent", handoff, attempt, decision, "Add test", "parent"));
  await peer.answer("parent", handoff, attempt, decision, "Add test", "human");
  const scope = { attempt, decisions: [decision], operation: "revise" as const };
  await assert.rejects(peer.resume("parent", runId, false, scope), /after-stop/);
  assert.equal(current(f, handoff).ownerStopped, true);
  assert.equal(f.dispatches.length, 1);
  const next = await peer.resume("parent", runId, false, { ...scope, afterStop: true });
  assert.equal(next.phase, "Revise");
  assert.equal(f.dispatches.length, 2);
});

for (const timing of ["before", "after"] as const) {
  test("observed drift " + timing + " the routine answer requires both decisions", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, "apply");
    const { r, h } = await runPhase(f, handoff, escalateOutcome, reconnect);
    const [routine] = current(f, handoff).decisions!;
    const answer = () => f.api.answer("parent", handoff, r.args.attempt, routine.id, "Add test", "parent");
    const cmd = (...flags: string[]) => loopCommand(f.reload())(
      ["resume", h.run.id, "--attempt", r.args.attempt, ...flags, "--json"], { threadId: "parent" } as PluginCliContext);
    const prior = ["--decision", routine.id, "--operation", "revise"];
    if (timing === "after") await answer();
    const drift = { ...f.snapshots.value, full: "fixture-drift",
      ...(timing === "before" ? { meaning: "changed" } : { mainSpecs: "changed" }) };
    f.snapshots.value = drift;
    assert.equal((await cmd(...prior)).exitCode, 1);
    const status = (await f.reload().status("parent", h.run.id))!;
    const [, observed] = status.decisions;
    assert.equal(observed.origin, "drift");
    assert.equal(observed.fingerprint, drift.full);
    assert.deepEqual(status.governingDecisions, [routine.id, observed.id]);
    await assert.rejects(f.api.answer("parent", handoff, r.args.attempt, observed.id, "OK", "parent"), /source/);
    const both = ["--decision", observed.id, ...prior];
    assert.equal((await cmd(...both)).exitCode, 1);
    if (timing === "before") await answer();
    await f.api.answer("parent", handoff, r.args.attempt, observed.id, "Reconcile", "human");
    for (const flags of [prior, [...prior, "--decision", routine.id], [...both, "--decision", "other"],
      [...both.slice(0, -1), "continue"], [...both, "--verify-only"]])
      assert.equal((await cmd(...flags)).exitCode, 1);
    f.snapshots.value = { ...drift, full: "replaced" };
    assert.equal((await cmd(...both)).exitCode, 1);
    assert.equal(f.dispatches.length, 2);
    assert.ok(current(f, handoff).decisions!.every(d => !d.reserved));
    f.snapshots.value = drift;
    f.hooks.environment = () => current(f, handoff).predecessor === h.run.id ? { status: "provisioning" } : {};
    assert.equal((await cmd(...both)).exitCode, 0);
    delete f.hooks.environment;
    const queued = current(f, handoff);
    const reservation = queued.executions!.at(-1)!;
    assert.ok(queued.decisions!.every(d => d.reserved?.run === reservation.id));
    f.expireLease(handoff);
    const recover = () => f.reload().resume("parent", reservation.id, false, {
      attempt: reservation.attempt, decisions: [observed.id, routine.id], operation: "revise" });
    f.snapshots.value = { ...drift, full: "replaced" };
    await assert.rejects(recover(), /changed/);
    assert.equal(f.dispatches.length, 2);
    f.snapshots.value = drift;
    const revised = await recover();
    assert.equal(revised.phase, "Revise");
    const begin = () => phaseCall(f, revised.execution.workerId!, {
      handoff, attempt: revised.attempt, phase: "Revise", action: "begin" });
    f.snapshots.value = { ...drift, full: "replaced" };
    await assert.rejects(begin(), /changed/);
    assert.ok(current(f, handoff).decisions!.every(d => !d.delivered));
    f.snapshots.value = drift;
    const clearance = await begin();
    assert.ok("clearance" in clearance);
    assert.deepEqual(clearance.answers!.map(a => [a.id, a.source, a.answer]),
      [[routine.id, "parent", "Add test"], [observed.id, "human", "Reconcile"]]);
    assert.equal(f.dispatches.length, 3);
    const saved = current(f, handoff);
    assert.equal(saved.writerEvidence.grants.length, 3);
    assert.ok(saved.decisions!.every(d => d.delivered?.run === reservation.id));
    const ui = deliveryView(saved)!;
    assert.deepEqual(ui.history[1].decisionStates, ["delivered", "delivered"]);
    assert.doesNotMatch(JSON.stringify(ui), /Reconcile|Missing test|Add test|fixture-drift/);
  });
}

test("Apply accounts for a partial patch on clarification and escalates a later correction only once", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { ...nextOutcome, reason: "Revise or Archive mentioned only in prose" });
  const first = await advanceTo(f, handoff, "apply");
  const { h, thread } = await runPhase(f, handoff);
  f.snapshots.value = { ...f.snapshots.value, full: "partial", implementation: "partial" };
  const submit = (decision: unknown) => phaseCall(f, thread, {
    handoff, attempt: first.args.attempt, phase: "Apply", action: "result", result: escalateOutcome, decision });
  await assert.rejects(submit({ ...reconnect, kind: "permission" }));
  assert.equal(current(f, handoff).decisions, undefined);
  assert.deepEqual(await submit(reconnect), { accepted: true });
  assert.deepEqual(await submit(reconnect), { accepted: true });
  assert.deepEqual(await submit({ ...reconnect, question: "Replace?" }), { accepted: false, blocked: true });
  h.calls[0].status = "failed";
  const status = (await f.api.status("parent", h.run.id))!;
  assert.equal(status.state, "failed");
  assert.equal(status.decisions.length, 1);
  assert.deepEqual(status.execution.acceptance?.requested, reconnect);
  const [d] = status.decisions;
  await f.api.answer("parent", handoff, first.args.attempt, d.id, "Existing test covers it.", "parent");
  const fresh = await f.reload().resume("parent", h.run.id, false, {
    attempt: first.args.attempt, decisions: [d.id], operation: "continue" });
  assert.equal(fresh.phase, "Apply");
  assert.notEqual(fresh.execution.workerId, thread);
  assert.equal(current(f, handoff).reviewed?.full, first.reviewed?.full);
  await runPhase(f, handoff, nextOutcome);
  assert.equal(current(f, handoff).applied?.full, "partial");
  await advanceTo(f, handoff, "verify");
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "archive");
});

test("Verify carries all findings through a revision and independent implementation checks", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "apply");
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "verify");
  const first = await runPhase(f, handoff, iterateOutcome);
  await advanceTo(f, handoff, "apply");
  const repair = await runPhase(f, handoff, nextOutcome);
  const verify = await advanceTo(f, handoff, "verify");
  const second = await runPhase(f, handoff, { ...escalateOutcome, findings: [issue] }, reconnect);
  const pending = current(f, handoff);
  assert.equal(pending.progress?.Verify?.rounds, 1);
  await f.api.advance("parent", second.h.run.id);
  assert.equal(f.dispatches.length, 5);
  const id = pending.decision!.id;
  await f.api.answer("parent", handoff, verify.args.attempt, id, "Cover reconnect", "parent");
  const revise = await f.reload().resume("parent", second.h.run.id, false, {
    attempt: verify.args.attempt, decisions: [id], operation: "revise" });
  assert.equal(revise.phase, "Revise");
  const reset = current(f, handoff);
  assert.equal(reset.applied, undefined);
  assert.equal(reset.reviewed, undefined);
  assert.equal(reset.verified, undefined);
  assert.equal(reset.assessed, undefined);
  assert.equal(reset.args.verifyCheckpoint, undefined);
  assert.deepEqual(reset.progress, pending.progress);
  const historicalRepair = () => deliveryView(current(f, handoff))?.history.find(row => row.runId === repair.h.run.id);
  assert.equal(historicalRepair()?.recheck, true);
  const { h, thread } = await runPhase(f, handoff);
  f.snapshots.value = { ...f.snapshots.value, full: "revised", meaning: "revised" };
  await phaseCall(f, thread, { action: "result", handoff, attempt: revise.attempt, phase: "Revise", result: nextOutcome });
  h.calls[0].status = "succeeded";
  await advanceTo(f, handoff, "review");
  const native: boolean[] = [];
  f.hooks.review = input => { native.push(input.unstarted); return { findings: [], requirements: [] }; };
  await runPhase(f, handoff, nextOutcome);
  assert.deepEqual(native, [false, false]);
  const apply = await advanceTo(f, handoff, "apply");
  assert.equal(apply.args.rechecks?.Review, undefined);
  const outstanding = apply.args.rechecks!.Verify!;
  assert.deepEqual(outstanding.previous?.map(a => a.call), [first.h.calls[0].id]);
  assert.equal(outstanding.verdict.call, second.h.calls[0].id);
  assert.deepEqual(outstanding.repairs.map(a => a.call), [repair.h.calls[0].id]);
  const next = await runPhase(f, handoff, nextOutcome);
  const check = await advanceTo(f, handoff, "verify");
  assert.equal(check.progress?.Verify?.rounds, 1);
  assert.deepEqual(check.args.rechecks?.Verify?.repairs.map(a => a.call), [repair.h.calls[0].id, next.h.calls[0].id]);
  assert.equal(check.verified, undefined);
  assert.equal(historicalRepair()?.recheck, true, "dispatch alone leaves the old repair historical");
  const clean = await runPhase(f, handoff, nextOutcome);
  assert.notEqual(clean.thread, second.thread);
  assert.equal(current(f, handoff).verified?.full, "revised");
  assert.equal(historicalRepair()?.recheck, false);
  const archive = await advanceTo(f, handoff, "archive");
  assert.equal(archive.args.rechecks?.Verify, undefined);
  assert.equal(archive.assessed?.verified.full, "revised");
});

for (const stage of ["Verify", "Archive"] as const) {
  test(stage + " pre-intent blocker requires reassessment and fresh clearance", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, "apply");
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, "verify");
    if (stage === "Verify") f.hooks.prepare = () => { throw Error("Blocked assessment"); };
    let source = await runPhase(f, handoff, nextOutcome);
    delete f.hooks.prepare;
    if (stage === "Archive") {
      await advanceTo(f, handoff, "archive");
      source = await runPhase(f, handoff, escalateOutcome);
    }
    const { r, h } = source;
    const { decision } = f.api.question("parent", h.run.id, r.args.attempt, { ...reconnect, planRevision: false });
    await f.api.answer("parent", handoff, r.args.attempt, decision, "Check again.", "parent");
    const resumed = await f.reload().resume("parent", h.run.id, false, {
      attempt: r.args.attempt, decisions: [decision], operation: "continue" });
    assert.equal(resumed.phase, stage);
    assert.equal(current(f, handoff).args.verifyCheckpoint, undefined);
    const begin = await phaseCall(f, resumed.execution.workerId!, { handoff, phase: stage,
      attempt: resumed.attempt, action: "begin" });
    assert.ok("clearance" in begin && begin.answers?.at(-1)?.answer === "Check again.");
    if (stage === "Verify") {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "archive");
    }
    assert.equal(f.reads.filter(r => r === "prepare").length, 2);
    assert.equal(current(f, handoff).intent, undefined);
  });
}

for (const typed of [false, true]) {
  test("retried " + (typed ? "typed" : "bare") + " Archive escalation retains drift through Revise", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    for (const next of ["apply", "verify", "archive"]) {
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, next);
    }
    const { r, h, thread } = await runPhase(f, handoff);
    const { attempt } = r.args;
    const submit = () => phaseCall(f, thread, { action: "result", phase: "Archive", handoff, attempt,
      result: escalateOutcome, ...(typed && { decision: reconnect }) });
    f.snapshots.value = { ...f.snapshots.value, full: "unapproved", meaning: "changed plan" };
    await assert.rejects(submit(), /Owner decision required/);
    const [drift] = current(f, handoff).decisions!;
    assert.equal(drift.fingerprint, "unapproved");
    assert.deepEqual(await submit(), { accepted: true });
    h.calls[0].status = "succeeded";
    const peer = f.reload();
    const status = (await peer.status("parent", h.run.id))!;
    assert.deepEqual(status.execution.acceptance?.requested, typed ? reconnect : undefined);
    if (!typed) peer.question("parent", h.run.id, attempt, reconnect);
    const saved = current(f, handoff);
    assert.deepEqual(saved.decisions?.map(d => d.origin), ["drift", typed ? "worker" : "parent"]);
    assert.deepEqual(saved.decisions![0], drift);
    const routine = saved.decisions![1];
    await peer.answer("parent", handoff, attempt, drift.id, "Reconcile", "human");
    const revise = () => peer.resume("parent", h.run.id, false, {
      attempt, decisions: [routine.id, drift.id], operation: "revise" });
    await assert.rejects(revise(), /Answer the pending decision/);
    assert.equal(f.dispatches.length, 4);
    await peer.answer("parent", handoff, attempt, routine.id, "Add test", "parent");
    const next = await revise();
    assert.equal(next.phase, "Revise");
    await runPhase(f, handoff, nextOutcome);
    const revised = current(f, handoff);
    assert.equal(revised.intent, undefined);
    assert.ok(revised.decisions!.every(d => d.delivered?.run === next.runId));
    assert.equal(f.dispatches.length, 5);
  });
}

test("only an exact owner checker restart can carry its reset through a drift decision", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, nextOutcome);
  for (let round = 1; round <= 2; round++) {
    await advanceTo(f, handoff, "apply");
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, "verify");
    await runPhase(f, handoff, iterateOutcome);
  }
  const stopped = current(f, handoff);
  assert.equal(stopped.latest?.blocker?.kind, "checker-progress");
  const run = stopped.boundRunId!, attempt = stopped.args.attempt;
  f.snapshots.value = { ...f.snapshots.value, meaning: "changed", full: "changed" };
  const api = f.reload();
  await assert.rejects(api.resume("parent", handoff), /exact stopped run/);
  await assert.rejects(api.resume("parent", run, false, { attempt, decisions: [], operation: "revise" }), /exact stopped run/);
  assert.equal(current(f, handoff).decision, undefined);
  await assert.rejects(api.resume("parent", run), /Owner decision/);
  const decision = current(f, handoff).decision!.id;
  await api.answer("parent", handoff, attempt, decision, "Reconcile", "human");
  const scope = { attempt, decisions: [decision], operation: "revise" as const };
  await assert.rejects(api.resume("parent", run), /governing decision/);
  await assert.rejects(api.resume("parent", run, false, { ...scope, operation: "continue" }));
  assert.deepEqual(current(f, handoff).progress, stopped.progress);
  assert.equal(f.dispatches.length, 5);
  const fresh = await f.reload().resume("parent", run, false, scope);
  assert.equal(fresh.phase, "Revise");
  assert.equal(fresh.progress?.Verify, undefined);
  assert.equal(current(f, handoff).args.rechecks?.Verify?.verdict.call, stopped.latest?.call);
  assert.equal(f.dispatches.length, 6);
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "review");
});

test("the eighth Verify finding stops with the other checker budget and repair history intact", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, nextOutcome);
  await advanceTo(f, handoff, "apply");
  const calls = [];
  for (let round = 1; round <= 8; round++) {
    const apply = await runPhase(f, handoff);
    f.snapshots.value = { ...f.snapshots.value, full: "repair-" + round, implementation: "version-" + round };
    await phaseCall(f, apply.thread, { action: "result", handoff, attempt: apply.r.args.attempt, phase: "Apply", result: nextOutcome });
    apply.h.calls[0].status = "succeeded";
    await advanceTo(f, handoff, "verify");
    f.api = f.reload();
    const result = await runPhase(f, handoff, { ...iterateOutcome, reason: "Defect " + round });
    calls.push(result.h.calls[0].id);
    assert.equal(current(f, handoff).progress?.Verify?.rounds, round);
    if (round < 8) await advanceTo(f, handoff, "apply");
  }
  const stopped = current(f, handoff);
  // Every repair and re-check stays under Verify, in the order they ran.
  const grouped = deliveryView(stopped)!;
  assert.deepEqual(grouped.history.map(run => run.heading), ["Review", "Apply", ...Array(15).fill("Verify")]);
  assert.equal(grouped.history.filter(run => run.title.startsWith("Repair:")).length, 7);
  assert.deepEqual(grouped.phases.map(row => row.planned), [[], [], [], []], "a stopped checker has no fixed successor");
  const resumed = await f.reload().advance("parent", stopped.boundRunId!);
  assert.equal(resumed.stopReason?.kind, "checker-progress");
  assert.equal(f.dispatches.length, 17);
  f.store.update(stopped, v => {
    v.progress!.Review = { rounds: 2, repaired: true, fingerprint: "earlier" };
  });
  await f.api.resume("parent", stopped.boundRunId!);
  const fresh = current(f, handoff);
  assert.equal(fresh.progress?.Verify, undefined);
  assert.equal(fresh.progress?.Review?.rounds, 2);
  assert.deepEqual(fresh.args.rechecks?.Verify?.previous?.map(a => a.call), calls.slice(0, -1));
  assert.equal(fresh.args.rechecks?.Verify?.repairs.length, 7);
});

test("a Revise clarification preserves the correction and a Repair clarification preserves Review", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, iterateOutcome);
  for (const [phase, checker] of [["Revise", "Review"], ["Apply", "Verify"]] as const) {
    const writer = await advanceTo(f, handoff, phase.toLowerCase());
    const { r, h } = await runPhase(f, handoff, escalateOutcome, { ...reconnect, planRevision: false });
    const [d] = current(f, handoff).decisions!.slice(-1);
    await f.api.answer("parent", handoff, r.args.attempt, d.id, "Use current requirements", "parent");
    const fresh = await f.reload().resume("parent", h.run.id, false, {
      attempt: r.args.attempt, decisions: [d.id], operation: "continue" });
    assert.equal(fresh.phase, phase);
    const saved = current(f, handoff);
    assert.deepEqual(saved.reviewed, writer.reviewed);
    assert.deepEqual(saved.args.rechecks?.[checker], writer.args.rechecks?.[checker]);
    assert.equal(saved.progress?.[checker]?.rounds, 1);
    await runPhase(f, handoff, nextOutcome);
    await advanceTo(f, handoff, checker.toLowerCase());
    await runPhase(f, handoff, nextOutcome);
    if (phase === "Revise") {
      await advanceTo(f, handoff, "apply");
      await runPhase(f, handoff, nextOutcome);
      await advanceTo(f, handoff, "verify");
      await runPhase(f, handoff, iterateOutcome);
    }
  }
  await advanceTo(f, handoff, "archive");
});
