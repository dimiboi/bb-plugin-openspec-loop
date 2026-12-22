import assert from "node:assert/strict";
import { test } from "node:test";
import { closeoutRows } from "../src/closeout.ts";
import { openHandoffs, type Record } from "../src/handoffs.ts";
import { harness, request, target, workspace } from "./fixtures/workflow-harness.ts";

type Fixture = ReturnType<typeof harness>;
const brief = "agreed brief";
const question = { id: "d1", question: "Revise the criterion?", evidence: "e", consequence: "c", planRevision: true };
let sequence = 0;
// One open handoff for an owner, bound to a stock run unless told otherwise, then shaped by `shape`.
function handoff(f: Fixture, owner: string, shape: (r: Record) => void = () => {}, bound = true) {
  const n = ++sequence;
  const ws = { ...workspace, checkout: "/" + owner + n, changeDir: workspace.changeDir + owner + n };
  const { record } = f.store.create({ ...target, owner, workspace: ws }, { ...request, change: "change-" + owner + n });
  f.store.update(record, r => { if (bound) r.workflowId = "run-" + owner + n; shape(r); });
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

test("each hold reason maps from the saved handoff, with its detail", t => {
  const f = harness(t);
  const cases: [string, (r: Record) => void, string | undefined, boolean?][] = [
    ["decision", r => { r.decision = { ...question }; }, question.question],
    ["archive-settling", r => { r.outcome = { kind: "success" } as Record["outcome"]; }, undefined],
    ["inspection", r => { r.inspection = { kind: "inspection", differences: ["first", "second"] } as Record["inspection"]; }, "first"],
    ["archive-hold", r => { r.intent = { id: "intent" } as Record["intent"]; }, undefined],
    ["submission-unproven", () => {}, undefined, false],
    ["owner-stopped", r => { r.ownerStopped = true; }, undefined],
    ["delivery", () => {}, undefined],
  ];
  for (const [expected, shape, detail, bound] of cases) {
    const owner = "owner-" + expected;
    const r = handoff(f, owner, shape, bound);
    // The recovery lines are covered separately: they never change the reason or its detail.
    const { recovery: _lines, ...row } = only(held(f, owner));
    assert.deepEqual(row, { kind: "handoff", id: r.id, change: r.request.change, reason: expected, ...(detail && { detail }) });
  }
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

test("an answered or automatic decision is not shown as waiting for the owner", t => {
  const f = harness(t);
  handoff(f, "answered", r => { r.decision = { ...question, answer: "yes" }; });
  assert.equal(only(held(f, "answered")).reason, "delivery");
  handoff(f, "auto", r => { r.decision = { ...question, answer: "proceed", automatic: true }; });
  assert.equal(only(held(f, "auto")).reason, "delivery");
  handoff(f, "auto-unanswered", r => { r.decision = { ...question, automatic: true }; });
  assert.equal(only(held(f, "auto-unanswered")).reason, "delivery");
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
  f.store.close(handoff(f, "closed"), "closed", { phase: null, child: null });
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
  store.update(record, r => { r.workflowId = "run"; });
  assert.deepEqual(seen.splice(0), ["o1"]);
  store.close(store.get(record.id), "o1", { phase: null, child: null });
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

test("an owner answer, a phase-tool write and an owner close each invalidate exactly the owner's tag", async t => {
  const f = harness(t);
  const out = await f.api.start("parent", request);
  const r = f.store.get(out!.handoff);
  const h = f.publish(r.id, "Review");
  await f.api.status("parent", r.id);
  f.invalidated.length = 0;
  const scope = { handoff: r.id, attempt: r.args.attempt, phase: "Review" as const };
  await f.api.phase("child", { ...scope, action: "begin" });
  assert.ok(f.invalidated.length > 0);
  assert.ok(f.invalidated.every(tags => tags.length === 1 && tags[0] === "loop-closeout:parent"));
  await f.api.phase("child", { ...scope, action: "result",
    result: { kind: "blocked", findings: [], checks: ["c"], evidence: "input-hash" },
    decision: { kind: "scope", question: question.question, evidence: "e", consequence: "c", planRevision: true } });
  h.run.status = h.calls[0].status = "succeeded";
  const decision = f.store.get(r.id).decision!;
  assert.equal(held(f, "parent")[0].reason, "decision");
  f.invalidated.length = 0;
  f.api.answer("parent", r.id, r.args.attempt, decision.id, "Revise it.");
  assert.deepEqual(f.invalidated, [["loop-closeout:parent"]]);
  assert.equal(held(f, "parent")[0].reason, "delivery");
  f.invalidated.length = 0;
  await f.api.close("parent", r.id);
  assert.ok(f.invalidated.length > 0);
  assert.ok(f.invalidated.every(tags => tags.length === 1 && tags[0] === "loop-closeout:parent"));
  assert.deepEqual(held(f, "parent"), []);
});

test("a failing invalidation leaves the saved record intact", async t => {
  for (const failure of ["reject", "throw"] as const) {
    const f = harness(t);
    f.hooks.invalidate = () => { if (failure === "throw") throw new Error("sync"); return Promise.reject(new Error("async")); };
    const out = await f.api.start("owner-" + failure, request);
    assert.ok(out && f.store.get(out.handoff).owner === "owner-" + failure);
  }
});

const deferral = (run: string, dueAt: number) => ({ at: 1, kind: "deferral" as const, reason: "Retry deferred for ENOTFOUND. Stock error: getaddrinfo ENOTFOUND secret.example.com",
  signal: "ENOTFOUND", confirmed: true, dueAt, run });

test("saved recovery detail sits under the unchanged reason and carries no raw error or extra identifier", t => {
  const f = harness(t);
  const r = handoff(f, "scheduled", r => {
    r.automatic = [deferral(r.workflowId!, 1_700_000_060_000)];
    r.latest = { phase: "Verify", fingerprint: "fp-secret", result: null, child: "c", call: "k", attempt: "a" } as Record["latest"];
    r.recoveryBudget = { used: 1, slots: [] };
  });
  const row = only(held(f, "scheduled"));
  assert.equal(row.reason, "delivery");
  assert.deepEqual(row.recovery, [
    "Recovery: scheduled (Retry deferred for ENOTFOUND)", "Checkpoint: Verify",
    "Next check: 2023-11-14T22:14:20.000Z", "Recovery budget: 1 used, 2 left", "Action: unavailable",
  ]);
  const text = JSON.stringify(row);
  for (const hidden of ["secret", "fp-secret", "/scheduled", r.workspace.checkout]) assert.ok(!text.includes(hidden), hidden);
});

test("recovery detail never reorders or adds a hold reason, and shows quarantine, stop and exhausted budget", t => {
  const f = harness(t);
  const decided = handoff(f, "d", r => { r.decision = { ...question }; r.ownerStopped = true; });
  const rowD = only(held(f, "d"));
  assert.equal(rowD.reason, "decision");
  assert.equal(rowD.recovery?.[0], "Recovery: owner-action (decision)");
  const quarantine = { at: 1, reason: "ambiguous-dispatch" as const, missing: ["run"], recheck: { command: "bb openspec-loop status X --json", instruction: "i" } };
  handoff(f, "q", r => { r.quarantine = { ...quarantine, restored: { at: 2, evidence: "e" } }; });
  const q = only(held(f, "q"));
  assert.equal(q.reason, "delivery");
  assert.match(q.recovery!.at(-1)!, /^Action: bb openspec-loop resume \S+ --json$/);
  handoff(f, "s", r => { r.ownerStopped = true; });
  const s = only(held(f, "s"));
  assert.deepEqual([s.reason, s.recovery?.[0]], ["owner-stopped", "Recovery: stopped (ownerStopped)"]);
  handoff(f, "x", r => { r.automatic = [deferral(r.workflowId!, 5)]; r.recoveryBudget = { used: 3, slots: [] }; });
  assert.deepEqual(only(held(f, "x")).recovery?.slice(0, 1).concat(only(held(f, "x")).recovery!.slice(3, 4)),
    ["Recovery: owner-action (Retry deferred for ENOTFOUND)", "Recovery budget: 3 used, 0 left"]);
  assert.equal(decided.id, rowD.id);
});

test("a plain running handoff and a closed one show no recovery detail, and the card read is offline and read-only", t => {
  const f = harness(t);
  handoff(f, "plain");
  assert.equal(only(held(f, "plain")).recovery, undefined);
  handoff(f, "legacy", r => { r.reconciliation = { at: 1, reason: "boom: raw", nextCheckAt: 9 }; });
  const legacy = only(held(f, "legacy"));
  assert.ok(legacy.recovery!.some(line => line === "Checkpoint: unavailable"));
  assert.ok(!JSON.stringify(legacy).includes("boom"));
  const before = f.db.prepare("SELECT total_changes()").pluck().get();
  f.api.closeout("legacy");
  assert.equal(f.db.prepare("SELECT total_changes()").pluck().get(), before);
  const gone = handoff(f, "gone", r => { r.reconciliation = { at: 1, reason: "r", nextCheckAt: 9 }; });
  assert.ok(only(held(f, "gone")).recovery);
  f.store.close(gone, "gone", { phase: null, child: null });
  assert.deepEqual(held(f, "gone"), []);
});
