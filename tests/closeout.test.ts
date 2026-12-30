import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryView } from "../src/execution-ui.ts";
import { closeoutRows } from "../src/closeout.ts";
import { currentExecution } from "../src/execution-record.ts";
import { openHandoffs, type Record } from "../src/handoffs.ts";
import { advanceTo, harness, request, runPhase, target, workspace } from "./fixtures/workflow-harness.ts";

type Fixture = ReturnType<typeof harness>;
const brief = "agreed brief";
const question = { id: "d1", question: "Revise the criterion?", evidence: "e", consequence: "c", planRevision: true };
let sequence = 0;
function handoff(f: Fixture, owner: string, shape: (r: Record) => void = () => {}, bound = true) {
  const n = ++sequence;
  const ws = { ...workspace, checkout: "/" + owner + n, changeDir: workspace.changeDir + owner + n };
  const { record } = f.store.create({ ...target, owner, workspace: ws }, { ...request, change: "change-" + owner + n });
  f.store.update(record, r => { if (bound) r.boundRunId = "run-" + owner + n; shape(r); });
  return f.store.get(record.id);
}
function preparation(f: Fixture, owner: string) {
  const n = ++sequence;
  const ws = { ...workspace, checkout: "/prep" + n, changeDir: workspace.changeDir + "prep" + n };
  const planning = { owner, projectId: target.projectId, environmentId: target.environmentId, hostId: target.hostId,
    workspace: ws, request: { change: "prep-" + n }, brief, planIdentity: null };
  return f.store.prepare(planning, f.store.rootGeneration({ hostId: target.hostId, workspace: ws }));
}
const held = (f: Fixture, owner: string) => { const h = f.store.held(owner); return closeoutRows(h.handoffs, h.preparations); };
const only = (rows: ReturnType<typeof held>) => { assert.equal(rows.length, 1); return rows[0]; };

test("each hold reason maps from the saved handoff", t => {
  const f = harness(t);
  const cases: [string, (r: Record) => void, boolean?][] = [
    ["decision", r => { r.decision = { ...question }; }],
    ["archive-settling", r => { r.outcome = { kind: "success" } as Record["outcome"]; }],
    ["inspection", r => { r.inspection = { kind: "inspection", differences: ["first", "second"] } as Record["inspection"]; }],
    ["archive-hold", r => { r.intent = { id: "intent" } as Record["intent"]; }],
    ["submission-unproven", () => {}, false],
    ["launch-rejected", r => {
      currentExecution(r)!.completion = { kind: "rejected", at: 1, error: "Selected provider is unavailable" };
    }, false],
    ["owner-stopped", r => { r.ownerStopped = true; }],
    ["delivery", () => {}],
  ];
  for (const [expected, shape, bound] of cases) {
    const owner = "owner-" + expected;
    const r = handoff(f, owner, shape, bound);
    const row = only(held(f, owner));
    assert.deepEqual(row, { kind: "handoff", id: r.id, change: r.request.change, reason: expected });
  }
});

test("passive closeout carries only selectors, change names and typed reasons", t => {
  const f = harness(t);
  for (const [owner, reason, shape] of [
    ["decision-owner", "decision", (r: Record) => { r.decision = { ...question }; }],
    ["inspection-owner", "inspection", (r: Record) => {
      r.inspection = { differences: ["Private inspection difference"] } as Record["inspection"];
    }],
    ["rejected-owner", "launch-rejected", (r: Record) => {
      currentExecution(r)!.completion = { kind: "rejected", at: 1, error: "Private provider detail" };
    }],
  ] as const) {
    const saved = handoff(f, owner, shape);
    assert.deepEqual(only(held(f, owner)), { kind: "handoff", id: saved.id, change: saved.request.change, reason });
  }
});

test("the card reports a typed launch hold for an unproven dispatch", t => {
  const f = harness(t);
  handoff(f, "held", r => {
    const execution = currentExecution(r)!;
    execution.launchHeld = true;
    execution.diagnostic = "BB spawn acknowledgement unavailable";
  }, false);
  const row = only(held(f, "held"));
  assert.equal(row.reason, "submission-unproven");
  assert.ok(!("detail" in row));
});

test("bare status identifies the reserved phase in each saved handoff summary", async t => {
  const f = harness(t);
  const held = handoff(f, "parent", r => {
    r.quarantine = { at: 1, reason: "ambiguous-dispatch", missing: ["attachment"],
      recheck: { command: "bb openspec-loop status " + r.id, instruction: "Recheck the attempt." } };
  }, false);
  const other = f.store.create({ ...target, owner: "parent", workspace: {
    ...workspace, checkout: "/other-checkout", planningRoot: "/other-plan", changeDir: "/other-plan/changes/other",
  } }, { change: "other" }).record;
  const status = await f.api.status("parent");
  assert.deepEqual(JSON.parse(JSON.stringify(status)).records, [
    { handoff: other.id, change: "other", phase: "Review", runId: currentExecution(other)!.id,
      preparation: false, state: "reserved" },
    { handoff: held.id, change: held.request.change, phase: "Review", runId: currentExecution(held)!.id,
      preparation: false, state: "quarantined", quarantine: held.quarantine },
  ]);
});

test("exact abandonment retains the claim when the attempt record is absent", async t => {
  const f = harness(t);
  const saved = handoff(f, "parent", r => { delete r.executions; }, false);
  await assert.rejects(f.api.close("parent", saved.id, saved.args.attempt), /exact Loop attempt/);
  assert.equal(f.store.get(saved.id).closed, undefined);
  assert.equal(f.store.held("parent").handoffs[0].id, saved.id);
});

test("the first reason in the fixed order wins", t => {
  const f = harness(t);
  handoff(f, "all", r => {
    r.decision = { ...question }; r.outcome = { kind: "success" } as Record["outcome"];
    r.inspection = { differences: ["d"] } as Record["inspection"]; r.intent = { id: "i" } as Record["intent"]; r.ownerStopped = true;
  }, false);
  assert.equal(only(held(f, "all")).reason, "decision");
  handoff(f, "later", r => {
    r.outcome = { kind: "success" } as Record["outcome"]; r.inspection = { differences: ["d"] } as Record["inspection"];
    r.intent = { id: "i" } as Record["intent"]; r.ownerStopped = true;
  }, false);
  assert.equal(only(held(f, "later")).reason, "archive-settling");
  handoff(f, "stopped", r => { r.ownerStopped = true; }, false);
  assert.equal(only(held(f, "stopped")).reason, "submission-unproven");
});

test("an answered decision is not shown as waiting for the owner", t => {
  const f = harness(t);
  handoff(f, "answered", r => { r.decision = { ...question, answer: "yes" }; });
  assert.equal(only(held(f, "answered")).reason, "delivery");
});

test("a new interrupted-baseline hold projects as a decision despite an earlier adoption", t => {
  const f = harness(t);
  const saved = handoff(f, "interrupted-owner", r => {
    r.interrupted = { phase: "Apply", call: "fixture-call", hold: { ...question } };
    r.decisionSources = { "fixture-earlier-hold": {
      interruptedWriter: { phase: "Revise", call: "fixture-earlier-call" },
      adoption: { fingerprint: "fixture-previously-adopted" },
    } };
  });
  assert.deepEqual(only(held(f, "interrupted-owner")), { kind: "handoff", id: saved.id, change: saved.request.change,
    reason: "decision" });
});

test("the card distinguishes adopted inputs from a resumed Review awaiting clearance", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { destination: "iterate", reason: "Plan incomplete",
    findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] });
  await advanceTo(f, handoff, "revise");
  const revise = await runPhase(f, handoff);
  f.snapshots.value = { ...f.snapshots.value, implementation: "partial implementation", full: "fixture-adopted" };
  revise.h.calls[0].status = "failed";
  await assert.rejects(f.api.resume("parent", handoff), /pending baseline/i);
  const status = (await f.api.status("parent", handoff))!;
  const hold = status.interruptedBaseline!;
  const reason = () => only(f.reload().closeout("parent").rows).reason;
  assert.equal(reason(), "decision");
  await f.api.adopt("parent", handoff, status.attempt, hold.decisionId, hold.candidateFingerprint);
  const adopted = reason();
  await f.reload().resume("parent", handoff);
  const awaitingClearance = reason();
  await runPhase(f, handoff);
  assert.equal(reason(), "delivery");
  assert.deepEqual({ adopted, awaitingClearance }, {
    adopted: "baseline-adopted", awaitingClearance: "baseline-awaiting-clearance",
  });
});

test("the card reasons agree with the status disposition", async t => {
  const f = harness(t);
  const started = await f.api.start("parent", request);
  const r0 = f.store.get(started!.handoff);
  f.publish(r0.id, "Review");
  await f.api.status("parent", r0.id);
  f.store.update(f.store.get(r0.id), r => { r.inspection = { kind: "inspection", differences: ["changed"] } as Record["inspection"]; });
  const inspected = await f.api.status("parent", r0.id);
  assert.equal(inspected?.disposition, "inspection");
  assert.equal(only(held(f, "parent")).reason, "inspection");
  f.store.update(f.store.get(r0.id), r => { delete r.inspection; r.outcome = { kind: "success" } as Record["outcome"]; });
  assert.equal((await f.api.status("parent", r0.id))?.disposition, "confirmed-archive");
  assert.equal(only(held(f, "parent")).reason, "archive-settling");
});

test("quarantine and escalation use one typed hold reason", t => {
  const f = harness(t);
  handoff(f, "escalated", r => {
    r.latest = {
      phase: "Review", fingerprint: "fp", child: "worker", call: "call",
      attempt: r.args.attempt, stop: true,
      result: { destination: "escalate", reason: "Needs owner input", findings: [], checks: [] },
    } as Record["latest"];
  });
  assert.deepEqual(only(held(f, "escalated")), {
    kind: "handoff", id: held(f, "escalated")[0].id,
    change: held(f, "escalated")[0].change, reason: "delivery",
  });
  handoff(f, "quarantined", r => {
    r.quarantine = { at: 1, reason: "ambiguous-dispatch", missing: ["run"],
      recheck: { command: "bb openspec-loop status " + r.id + " --json", instruction: "Recheck." } };
  });
  assert.equal(only(held(f, "quarantined")).reason, "submission-unproven");
});

test("a preparation is listed as held for plan preparation", t => {
  const f = harness(t);
  const p = preparation(f, "parent");
  assert.deepEqual(only(held(f, "parent")), { kind: "preparation", id: p.id, change: p.request.change, reason: "preparation" });
});

test("closed handoffs and finished preparations are left out", t => {
  const f = harness(t);
  const archived = handoff(f, "archived", r => {
    r.intent = { id: "i1", workspace: r.workspace } as Record["intent"];
    r.outcome = { kind: "success", intentId: "i1" } as Record["outcome"];
  });
  assert.equal(held(f, "archived").length, 1);
  f.store.release(f.store.get(archived.id));
  const resolved = handoff(f, "resolved", r => {
    r.intent = { id: "i2", workspace: r.workspace } as Record["intent"];
    r.inspection = { kind: "inspect", intentId: "i2", observation: "seen" } as unknown as Record["inspection"];
  });
  f.store.resolve(f.store.get(resolved.id), "i2", "seen");
  const closed = handoff(f, "closed", r => {
    currentExecution(r)!.completion = { kind: "rejected", at: Date.now() };
  }, false);
  f.store.close(closed, "closed", { kind: "closed", phase: null, child: null });
  f.store.staleRelease(handoff(f, "stale"), "caller", "stale");
  const released = preparation(f, "released");
  assert.equal(held(f, "released").length, 1);
  f.store.releasePreparation("released", released.id);
  const promoted = preparation(f, "promoted");
  f.db.prepare("UPDATE workflow_preparations SET body=json_set(body,'$.promoted',json('true')) WHERE id=?").run(promoted.id);
  for (const owner of ["archived", "resolved", "closed", "stale", "released", "promoted"]) assert.deepEqual(held(f, owner), [], owner);
});

test("two owners are filtered apart and an unknown thread is empty", async t => {
  const f = harness(t);
  const a = handoff(f, "a");
  const b = handoff(f, "b");
  assert.deepEqual(held(f, "a").map(r => r.id), [a.id]);
  assert.deepEqual(held(f, "b").map(r => r.id), [b.id]);
  const before = f.db.prepare("SELECT total_changes()").pluck().get();
  assert.deepEqual(f.api.closeout("nobody"), { rows: [] });
  assert.deepEqual(f.api.closeout("a").rows.map(r => r.id), [a.id]);
  assert.equal(f.db.prepare("SELECT total_changes()").pluck().get(), before);
  assert.throws(() => f.api.closeout(""), /thread ID/);
});

test("the store notifies once per handoff and preparation save, including the previous owner", t => {
  const f = harness(t);
  const seen: string[] = [];
  const store = openHandoffs(f.db, owner => seen.push(owner));
  const { record } = store.create({ ...target, owner: "o1" }, request, {} as never);
  assert.deepEqual(seen.splice(0), ["o1"]);
  store.update(record, r => { currentExecution(r)!.completion = { kind: "rejected", at: Date.now() }; });
  assert.deepEqual(seen.splice(0), ["o1"]);
  store.close(store.get(record.id), "o1", { kind: "closed", phase: null, child: null });
  assert.deepEqual(seen.splice(0), ["o1"]);
  const second = store.create({ ...target, owner: "o2", workspace: { ...workspace, checkout: "/x", changeDir: workspace.changeDir + "x" } },
    { ...request, change: "x" }, {} as never).record;
  seen.length = 0;
  store.update(second, r => { r.owner = "o3"; });
  assert.deepEqual(seen.splice(0), ["o2", "o3"]);
  store.staleRelease(store.get(second.id), "caller", "why");
  assert.deepEqual(seen.splice(0), ["o3"]);
  const ws = { ...workspace, checkout: "/prep", changeDir: workspace.changeDir + "prep" };
  const p = store.prepare({ owner: "o4", projectId: "project", environmentId: "environment", hostId: "host", workspace: ws,
    request: { change: "prep" }, brief, planIdentity: null }, store.rootGeneration({ hostId: "host", workspace: ws }));
  assert.deepEqual(seen.splice(0), ["o4"]);
  store.releasePreparation("o4", p.id);
  assert.deepEqual(seen.splice(0), ["o4"]);
});

test("owner and phase writes invalidate the exact owner and attempt surfaces", async t => {
  const f = harness(t);
  const out = await f.api.start("parent", request);
  const r = f.store.get(out!.handoff);
  const h = f.publish(r.id, "Review");
  const thread = h.calls[0].childThreadId!;
  const expected = ["loop-closeout:parent", "loop-executions:parent", "loop-execution:" + out!.runId];
  const assertScope = () => {
    assert.ok(f.invalidated.length > 0);
    for (const tags of f.invalidated) assert.deepEqual(tags, expected);
  };
  await f.api.status("parent", r.id);
  f.invalidated.length = 0;
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await f.api.phase(thread, { ...scope, action: "begin" });
  assertScope();
  await f.api.phase(thread, { ...scope, action: "result",
    result: { destination: "escalate", reason: "question", findings: [], checks: [] },
    decision: { kind: "scope", question: question.question, evidence: "e", consequence: "c", planRevision: true } });
  h.calls[0].status = "succeeded";
  const decision = f.store.get(r.id).decision!;
  assert.equal(held(f, "parent")[0].reason, "decision");
  f.invalidated.length = 0;
  await f.api.answer("parent", r.id, r.args.attempt, decision.id, "Revise it.", "human");
  assert.deepEqual(f.invalidated, [expected]);
  assert.equal(held(f, "parent")[0].reason, "delivery");
  f.invalidated.length = 0;
  await f.api.close("parent", r.id);
  assertScope();
  assert.deepEqual(held(f, "parent"), []);
});

test("a failing invalidation leaves the saved record intact", async t => {
  for (const failure of ["reject", "throw"] as const) {
    const f = harness(t);
    f.hooks.invalidate = () => { if (failure === "throw") throw new Error("sync"); return Promise.reject(new Error("async")); };
    const out = await f.api.start("owner-" + failure, request);
    assert.ok(out && f.store.get(out.handoff).owner === "owner-" + failure);
    assert.equal(f.reload().execution.delivery({ ownerThreadId: "owner-" + failure, handoffId: out.handoff })?.id,
      out.handoff);
  }
});

test("late predecessor evidence refreshes its delivery without retargeting the head", async t => {
  const f = harness(t);
  const { handoff, runId } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { destination: "next", reason: "private result", checks: [], findings: [] });
  const successor = await advanceTo(f, handoff, "apply");
  const changes: [string, string | undefined][] = [];
  const observer = openHandoffs(f.db, (owner, run) => changes.push([owner, run]));
  observer.updateExecution(runId, (_, e) => {
    e.latePermission = { kind: "permission", worker: e.attachment!.workerId, call: e.call,
      interactionId: "private interaction", evidence: "private details" };
    return true;
  });
  assert.deepEqual(changes, [["parent", runId]]);
  const view = deliveryView(f.store.get(handoff), runId)!;
  assert.equal(view.current.runId, currentExecution(successor)!.id);
  assert.equal(view.selected.blocker, "permission");
  assert.equal(view.selected.outcome, "next");
  assert.doesNotMatch(JSON.stringify(view), /private/);
});
