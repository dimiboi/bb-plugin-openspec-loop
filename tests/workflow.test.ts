import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginCliContext } from "@get-bb/plugin-sdk";
import { deliveryView } from "../src/execution-ui.ts";
import { loopCommand } from "../src/cli.ts";
import { checkVerdict, phaseInput, supportedBbVersion, transition, verdict } from "../src/loop.ts";
import { advanceTo, current, harness, lifecycleEvents, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";
import { phaseAssignment } from "../src/assignment.ts";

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

test("Review iterate runs Revise and re-checks; Revise next returns to Review", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  await runPhase(f, id, iterateOutcome);
  await advanceTo(f, id, "revise");
  assert.equal(current(f, id).progress?.Review?.rounds, 1);

  await runPhase(f, id, nextOutcome);
  const recheck = await advanceTo(f, id, "review");
  const revision = deliveryView(recheck)!;
  assert.deepEqual(revision.history.map(row => row.phase), ["Review", "Revise", "Review"]);
  assert.deepEqual(revision.completed.map(row => row.outcome), ["iterate", "next"]);
  assert.deepEqual(revision.remaining, ["Apply", "Verify", "Archive"]);
  assert.equal(recheck.progress?.Review?.rounds, 1);
  assert.equal(recheck.progress?.Review?.repaired, true);
  assert.deepEqual(recheck.args.rechecks?.Review?.repairs.map(repair => repair.phase), ["Revise"]);

  await runPhase(f, id, nextOutcome);
  assert.equal(current(f, id).progress?.Review, undefined);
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
    assert.throws(() => f.api.answer("thr_fixture_sibling", id, call.input.attempt, decisionId, answer), /owning parent/);
    assert.throws(() => f.api.answer("parent", id, "stale-attempt", decisionId, answer), /Stale owner decision/);
    withoutBrief(f.api.answer("parent", id, call.input.attempt, decisionId, answer));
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
    withoutBrief(await f.api.resume("parent", id));
    assert.equal(current(f, id).args.entry, "revise");
    await refused(repeatBegin, /current, bound Loop submission/);
    assert.throws(() => f.api.answer("parent", id, call.input.attempt, decisionId, answer), /Stale owner decision/);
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
  assert.deepEqual(deliveryView(current(f, id))?.remaining, ["Revise", "Review", "Apply", "Verify", "Archive"]);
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
  assert.deepEqual(deliveryView(current(f, id))?.remaining, []);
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
  const recheck = await advanceTo(f, id, "verify");
  const repair = deliveryView(recheck)!;
  assert.deepEqual(repair.history.map(row => row.phase), ["Review", "Apply", "Verify", "Apply", "Verify"]);
  assert.deepEqual(repair.completed.map(row => row.phase), ["Review", "Verify", "Apply"]);
  assert.match(repair.completed[2].title, /^Repair:/);
  assert.deepEqual(repair.remaining, ["Archive"]);
  assert.equal(recheck.progress?.Verify?.repaired, true);
  assert.deepEqual(recheck.args.rechecks?.Verify?.repairs.map(repair => repair.phase), ["Apply"]);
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
    assert.deepEqual(deliveryView(saved)?.remaining, [], "a stopped checker has no fixed successor");
    assert.equal(saved.progress?.[phase]?.rounds, 2);
    assert.equal(saved.acceptances?.filter(entry => entry.call === h.calls[0].id).length, 1);
    assert.deepEqual(saved.latest?.result, iterateOutcome);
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
  f.api.answer("parent", id, r.args.attempt, saved.decision!.id, "Use A");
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
  const resumed = await f.api.resume("parent", id);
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
  assert.deepEqual(deliveryView(blocked)?.remaining, revisionPath);
  assert.deepEqual(blocked.decisionSources, saved.decisionSources);
  assert.deepEqual(blocked.latest?.result, nextOutcome);
  assert.deepEqual(blocked.acceptances?.at(-1)?.requested, requestAgain);
  assert.deepEqual(blocked.clearance?.processes, processes);
  assert.deepEqual(blocked.writerEvidence.grants.find(grant => grant.call === blocked.latest?.call)?.processes, processes);
  assert.deepEqual(blocked.acceptances?.filter(entry => entry.attempt === r.args.attempt).map(entry => entry.result),
    [nextOutcome, restored, repeated, escalateOutcome]);

  f.api.answer("parent", id, r.args.attempt, saved.decision.id, "Revise the approved plan");
  assert.deepEqual(deliveryView(current(f, id))?.remaining, revisionPath);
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
  await f.api.resume("parent", id);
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
    const reason = "Archive helper exit code 7\nfixture stderr";
    const result = await phaseCall(f, thread, { ...phase, action: "result", result: { ...escalateOutcome, reason } });
    assert.deepEqual(result, { accepted: true });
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
  assert.deepEqual(failed.remaining, [], "a failed Verify cannot predict Archive as its successor");
  const resumed = await f.api.resume("parent", id, true);
  assert.ok(resumed?.runId);
  const saved = current(f, id);
  assert.equal(saved.args.entry, "verify");
  assert.deepEqual(deliveryView(saved)?.remaining, ["Archive"]);
  assert.ok(saved.args.verifyCheckpoint);
  assert.equal(saved.progress, undefined);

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
    const review = await runPhase(f, handoff, { ...escalateOutcome, reason: "Inspect input " + round });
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
  await api.advance("parent", saved.boundRunId!);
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
