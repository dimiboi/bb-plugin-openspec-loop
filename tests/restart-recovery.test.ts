import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { currentExecution } from "../src/execution-record.ts";
import { continuation } from "../src/transition-policy.ts";
import { current, harness, lifecycleEvents, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";

const grant = { ...request, continuePhases: true };
const next = { destination: "next", reason: "clean", checks: ["suite"] };

function fixture(t: TestContext) {
  const f = harness(t);
  const notices: string[] = [];
  f.hooks.send = message => { notices.push(message.input[0].text); };
  return { ...f, notices };
}
type Fixture = ReturnType<typeof fixture>;

const settled = async (f: Fixture, worker: string) =>
  ({ thread: await f.bb.sdk.threads.get({ threadId: worker }), outcome: "completed" as const, lastAssistantText: null });

// BB saves the terminal turn and the accepted result. The completion callback never reaches Loop.
async function lostCallback(f: Fixture, id: string) {
  const { h, thread, r, stage } = await runPhase(f, id);
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = "succeeded";
  return { h, thread };
}

test("a completion lost before Loop recorded it is recovered once on load without a launch", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const { thread } = await lostCallback(f, handoff);
  // Baseline of the defect: nothing records the outcome or tells the parent.
  const peer = f.reload();
  assert.equal(currentExecution(current(f, handoff))!.completion, undefined);
  assert.deepEqual(f.notices, []);

  await peer.execution.recover();
  const saved = currentExecution(current(f, handoff))!;
  assert.equal(saved.completion?.kind, "completed");
  assert.equal(saved.completion?.turnId, "spawn-turn");
  assert.equal(f.notices.length, 1);
  assert.match(f.notices[0], new RegExp("run " + runId + " ended \\(completed\\).*advance " + runId));
  assert.equal(f.dispatches.length, 1);
  assert.equal(current(f, handoff).closed, undefined);

  // A second pass, a reload and the late live callback repeat neither the notice nor a launch.
  await f.reload().execution.recover();
  await f.reload().execution.settled(await settled(f, thread));
  assert.equal(f.notices.length, 1);
  assert.equal(f.dispatches.length, 1);
  assert.equal(current(f, handoff).executions!.length, 1);

  // The recovered success still needs the parent's exact advance, and the original grant then delegates.
  await f.reload().advance("parent", runId);
  assert.equal(currentExecution(current(f, handoff))!.phase, "Apply");
  assert.equal(f.dispatches.length, 2);
});

test("inspection cannot infer completion from a running worker, missing evidence, disposal or a moved attempt", async t => {
  for (const control of ["running", "unavailable", "disposed", "closed"] as const) await t.test(control, async t => {
    const f = fixture(t);
    const { handoff } = (await f.api.start("parent", grant))!;
    const { h, thread } = await lostCallback(f, handoff);
    const abort = new AbortController();
    if (control === "running") h.calls[0].status = "running";
    if (control === "unavailable") f.hooks.lifecycle = () => { throw new Error("history unavailable"); };
    if (control === "disposed") abort.abort();
    if (control === "closed") f.hooks.lifecycle = worker => {
      f.db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.closed',1)").run();
      return lifecycleEvents(worker, "spawn", "completed");
    };
    await f.reload().execution.recover(abort.signal);
    assert.equal(currentExecution(current(f, handoff))!.completion, undefined);
    assert.deepEqual(f.notices, []);
    assert.equal(f.dispatches.length, 1);
    if (control === "closed") return;
    // The failed observation does not prevent a later fresh completion from delegating once.
    delete f.hooks.lifecycle;
    h.calls[0].status = "succeeded";
    await f.reload().execution.settled(await settled(f, thread));
    assert.equal(f.dispatches.length, 2);
    assert.deepEqual(f.notices, []);
  });
});

test("the first writer of a completion owns the follow-up", async t => {
  for (const order of ["inspection first", "callback first", "concurrent"] as const) await t.test(order, async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    const { thread } = await lostCallback(f, handoff);
    const event = await settled(f, thread);
    const peer = f.reload();
    if (order === "inspection first") {
      await peer.execution.recover();
      await f.reload().execution.settled(event);
    } else if (order === "callback first") {
      await f.reload().execution.settled(event);
      await peer.execution.recover();
    } else await Promise.all([peer.execution.recover(), f.reload().execution.settled(event)]);
    const saved = current(f, handoff).executions!;
    const delegated = saved.length === 2;
    assert.equal(f.dispatches.length, delegated ? 2 : 1);
    assert.equal(f.notices.length, delegated ? 0 : 1, order);
    if (order !== "concurrent") assert.equal(delegated, order === "callback first");
    if (delegated) assert.equal(saved[0].notice?.state, "delegated");
    else {
      assert.equal((await f.reload().advance("parent", runId)).phase, "Apply");
      assert.equal(f.dispatches.length, 2);
    }
  });
});

test("an uncertain notice is never resent by inspection, reload or a duplicate callback", async t => {
  const f = fixture(t);
  let sends = 0;
  f.hooks.send = () => { sends++; throw new Error("fixture reply lost"); };
  const { handoff } = (await f.api.start("parent", grant))!;
  const { thread } = await lostCallback(f, handoff);
  await f.reload().execution.recover();
  assert.equal(currentExecution(current(f, handoff))!.notice?.state, "uncertain");
  await f.reload().execution.recover();
  await f.reload().execution.settled(await settled(f, thread));
  assert.equal(sends, 1);
  assert.equal(f.dispatches.length, 1);
});

test("a competing Stop is preserved when inspection finds the completion", async t => {
  const f = fixture(t);
  const { handoff } = (await f.api.start("parent", grant))!;
  await lostCallback(f, handoff);
  f.store.stop("parent", handoff);
  await f.reload().execution.recover();
  const saved = current(f, handoff);
  assert.equal(saved.ownerStopped, true);
  assert.equal(saved.delegationRevoked, true);
  assert.equal(f.dispatches.length, 1);
});

// BB appends the interrupted turn, then the thread's restart reason. Each control edits that history.
type Rows = ReturnType<typeof lifecycleEvents>;
const mark = (worker: string, seq: number, reason: string, extra: object = {}) =>
  ({ id: "mark-" + seq, seq, threadId: worker, type: "system/thread/interrupted", createdAt: 10 + seq,
    scope: { kind: "thread" }, data: { reason, ...extra } });
const foreign = (worker: string, seq: number) =>
  ({ ...lifecycleEvents(worker, "fixture-other", "completed", seq - 1)[0], id: "foreign-" + seq });

const restartControls: Record<string, { restart: boolean; events: (w: string) => object[]; rewrite?: (rows: Rows, w: string) => Rows }> = {
  "server restart": { restart: true, events: w => [mark(w, 1, "server-restarted")] },
  "host daemon restart": { restart: true, events: w => [mark(w, 1, "host-daemon-restarted")] },
  "manual stop": { restart: false, events: w => [mark(w, 1, "manual-stop")] },
  "connection loss alone": { restart: false, events: w => [mark(w, 1, "host-daemon-restarted", { cause: "host-connection-lost" })] },
  "host removal": { restart: false, events: w => [mark(w, 1, "host-removed")] },
  "no reason": { restart: false, events: () => [] },
  "conflicting reasons": { restart: false, events: w => [mark(w, 1, "server-restarted"), mark(w, 2, "manual-stop")] },
  "reason before the terminal turn": { restart: false, events: () => [],
    rewrite: (rows, w) => [...rows.slice(0, 3), mark(w, 4, "server-restarted"), { ...rows[3], seq: 5 }] as Rows },
  "intervening request": { restart: false, events: () => [],
    rewrite: (rows, w) => [...rows.slice(0, 3), foreign(w, 4), { ...rows[3], seq: 5 }, mark(w, 6, "server-restarted")] as Rows },
  "steer accepted on the original turn": { restart: false, events: () => [],
    rewrite: (rows, w) => {
      const [request, , accepted] = lifecycleEvents(w, "steer");
      const scope = rows[2].scope;
      return [...rows.slice(0, 3),
        { ...request, seq: 4, scope, data: { ...request.data, target: { kind: "steer", expectedTurnId: "spawn-turn" } } },
        { ...accepted, seq: 5, scope }, { ...rows[3], seq: 6 }, mark(w, 7, "server-restarted")] as Rows;
    } },
  "another accepted input on the original turn": { restart: false, events: () => [],
    rewrite: (rows, w) => [...rows.slice(0, 3), { ...lifecycleEvents(w, "steer")[2], scope: rows[2].scope, seq: 4 },
      { ...rows[3], seq: 5 }, mark(w, 6, "server-restarted")] as Rows },
  "reason after a later request": { restart: false, events: w => [foreign(w, 1), mark(w, 2, "server-restarted")] },
  "reason before a later request": { restart: true, events: w => [mark(w, 1, "server-restarted"), foreign(w, 2)] },
};

test("a restart is attributed only from the exact turn's structured history", async t => {
  for (const [name, control] of Object.entries(restartControls)) await t.test(name, async t => {
    const f = fixture(t);
    const { handoff } = (await f.api.start("parent", grant))!;
    const { h, thread } = await runPhase(f, handoff);
    h.calls[0].status = "cancelled";
    f.hooks.events = w => w === thread ? control.events(w) : [];
    if (control.rewrite) f.hooks.rewriteEvents = ({ threadId, rows }) => control.rewrite!(rows, threadId);
    f.hooks.listed = () => ({ status: "error", runtime: { displayStatus: "error" } });
    await f.reload().execution.settled(await settled(f, thread));
    const saved = current(f, handoff);
    const attempt = currentExecution(saved)!;
    assert.equal(attempt.completion?.kind, "interrupted");
    assert.equal(!!attempt.completion?.restart, control.restart);
    assert.equal(!!saved.delegationRevoked, !control.restart);
    assert.equal(continuation(saved), control.restart ? "suspended" : "revoked");
    assert.equal(f.notices.length, 1);
    assert.equal(f.dispatches.length, 1, "an interruption never launches by itself");
  });
});

test("Stop, cancellation or closure that wins revokes the grant even when restart evidence exists", async t => {
  for (const winner of ["owner stop", "closure"] as const) await t.test(winner, async t => {
    const f = fixture(t);
    const { handoff } = (await f.api.start("parent", grant))!;
    const { h, thread } = await runPhase(f, handoff);
    h.calls[0].status = "cancelled";
    f.hooks.events = w => [mark(w, 1, "server-restarted")];
    if (winner === "owner stop") f.store.stop("parent", handoff);
    else f.db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.closed',1)").run();
    await f.reload().execution.settled(await settled(f, thread));
    const saved = current(f, handoff);
    assert.equal(currentExecution(saved)!.completion?.kind, "interrupted");
    assert.equal(saved.delegationRevoked, true);
    assert.equal(continuation(saved), winner === "closure" ? "ended" : "revoked");
    assert.equal(f.dispatches.length, 1);
  });
});

// The original interrupted Review, as BB leaves it after a restart: `error/error` with the matching restart history.
async function interruptedReview(t: TestContext, reason = "server-restarted", delegated = true) {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", delegated ? grant : request))!;
  const { h, thread } = await runPhase(f, handoff);
  h.calls[0].status = "cancelled";
  f.hooks.events = w => w === thread ? [mark(w, 1, reason)] : [];
  f.hooks.listed = () => ({ status: "error", runtime: { displayStatus: "error" } });
  f.hooks.archiveWorker = worker => { f.workers.get(worker)!.archived = true; delete f.hooks.listed; };
  await f.reload().execution.settled(await settled(f, thread));
  return { f, handoff, runId, thread };
}
const retained = (f: Fixture, handoff: string) => {
  const saved = current(f, handoff);
  assert.equal(saved.executions!.length, 1);
  assert.equal(saved.closed, undefined);
  assert.equal(saved.delegationRevoked, undefined);
  assert.deepEqual(saved.decisions ?? [], []);
  assert.equal(f.dispatches.length, 1);
};

test("an interrupted worker in the error state settles through cleanup and one explicit resume", async t => {
  const { f, handoff, runId } = await interruptedReview(t);
  // The worker keeps its error state until cleanup retires it. The exact interruption stays on the saved completion.
  const before = currentExecution(current(f, handoff))!;
  assert.equal(before.completion?.restart?.reason, "server-restarted");
  assert.equal(f.notices.length, 1);
  assert.equal(before.cleanup?.state, "archived");
  retained(f, handoff);
  const resumed = await f.reload().resume("parent", runId);
  assert.equal(f.dispatches.length, 2);
  const saved = current(f, handoff);
  const attempt = currentExecution(saved)!;
  assert.equal(attempt.trigger, "resume");
  assert.equal(attempt.phase, "Review");
  assert.equal(attempt.predecessor, runId);
  assert.equal(attempt.continuePhases, true, "the original grant carries forward");
  assert.equal(saved.executions![0].completion?.kind, "interrupted");
  assert.equal(resumed.state, "running");
  // Its fresh success delegates one successor without another parent advance.
  await runPhase(f, handoff, next);
  await f.reload().execution.settled(await settled(f, "child-2"));
  assert.equal(current(f, handoff).executions!.length, 3);
  assert.equal(currentExecution(current(f, handoff))!.phase, "Apply");
  assert.equal(currentExecution(current(f, handoff))!.trigger, "delegated");
  assert.equal(f.dispatches.length, 3);
  assert.equal(f.notices.length, 1);
});

test("a delivery without a grant stays parent-driven after the same recovery", async t => {
  const { f, handoff, runId } = await interruptedReview(t, "host-daemon-restarted", false);
  await f.reload().resume("parent", runId);
  const attempt = currentExecution(current(f, handoff))!;
  assert.equal(attempt.continuePhases, false);
  await runPhase(f, handoff, next);
  await f.reload().execution.settled(await settled(f, "child-2"));
  assert.equal(current(f, handoff).executions!.length, 2);
  assert.equal(f.dispatches.length, 2);
});

test("a restart error state alone is not settlement", async t => {
  const blocked: Record<string, { expect: RegExp; arrange: (f: Fixture) => void }> = {
    "a retirement that BB did not perform": { expect: /restart continuation/, arrange: () => {} },
    "a missing retry decision": { expect: /Unresolved automatic retry/, arrange: f => {
      const base = f.hooks.events as (worker: string) => object[];
      f.hooks.events = w => [...base(w), { id: "failure", seq: 2, threadId: w, type: "system/error", createdAt: 9,
        scope: { kind: "turn", turnId: "spawn-turn" }, data: { code: "thread_command_failed" } }];
      f.hooks.retryDecision = () => null;
    } },
    "a late dispatch": { expect: /Unresolved additional Loop send for request late/, arrange: f => {
      const base = f.hooks.events as (worker: string) => object[];
      f.hooks.events = w => [...base(w), ...lifecycleEvents(w, "late", "completed", 1).map((event, index) =>
        index ? event : { ...event, data: { ...event.data, originPluginId: "openspec-loop" } })];
    } },
    "queued work": { expect: /queued work or retry/, arrange: f => { f.hooks.queue = () => [{ id: "queued" }]; } },
    "live work": { expect: /not settled/, arrange: f => { f.hooks.listed = () => ({ status: "active", runtime: { displayStatus: "active" } }); } },
  };
  for (const [name, { expect, arrange }] of Object.entries(blocked)) await t.test(name, async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    const { h, thread } = await runPhase(f, handoff);
    h.calls[0].status = "cancelled";
    f.hooks.events = w => w === thread ? [mark(w, 1, "host-daemon-restarted")] : [];
    f.hooks.listed = () => ({ status: "error", runtime: { displayStatus: "error" } });
    // Cleanup may retire an inactive worker, yet retirement never replaces the retry and dispatch proof.
    // A worker with queued or live work never reaches the archive call.
    let archives = 0;
    f.hooks.archiveWorker = worker => {
      archives++;
      if (name === "a retirement that BB did not perform") throw new Error("fixture archive unavailable");
      f.workers.get(worker)!.archived = true;
    };
    arrange(f);
    if (name === "queued work" || name === "live work") f.hooks.queue = f.hooks.queue ?? (() => []);
    await f.reload().execution.settled(await settled(f, thread));
    assert.equal(archives, name === "queued work" || name === "live work" ? 0 : 1);
    await assert.rejects(f.reload().resume("parent", runId), expect);
    retained(f, handoff);
    assert.equal(f.notices.length, 1);
    // Release keeps the checkout claim too.
    await assert.rejects(f.reload().close("parent", handoff), expect);
    assert.equal(current(f, handoff).closed, undefined);
  });
});

test("cleanup alone never authorizes progress", async t => {
  const { f, handoff } = await interruptedReview(t, "host-daemon-restarted");
  assert.equal(currentExecution(current(f, handoff))!.cleanup?.state, "archived");
  // The archived worker proves retirement, yet nothing started until the owner resumed.
  retained(f, handoff);
  assert.equal(f.notices.length, 1);
});

test("cleanup checks the original terminal turn even when the restart marker matches", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const { h, thread } = await runPhase(f, handoff);
  h.calls[0].status = "cancelled";
  f.hooks.events = w => [mark(w, 1, "server-restarted")];
  f.hooks.listed = () => ({ status: "error", runtime: { displayStatus: "error" } });
  let archives = 0;
  f.hooks.archiveWorker = () => { archives++; };
  f.hooks.send = () => {
    f.hooks.rewriteEvents = ({ rows }) => rows.map(event => event.scope.kind === "turn"
      ? { ...event, scope: { kind: "turn", turnId: "other-turn" } } : event);
  };
  await f.reload().execution.settled(await settled(f, thread));
  assert.equal(archives, 0);
  const attempt = currentExecution(current(f, handoff))!;
  assert.equal(attempt.cleanup, undefined);
  assert.equal(attempt.completion?.turnId, "spawn-turn");
  await assert.rejects(f.reload().resume("parent", runId), /conflicting BB dispatch/);
  assert.equal(f.dispatches.length, 1);
});

test("an inspection during resume preserves a conflicting interruption before reservation", async t => {
  const { f, handoff, runId, thread } = await interruptedReview(t);
  let observed: string | undefined;
  f.hooks.providers = async () => {
    delete f.hooks.providers;
    f.hooks.events = w => w === thread ? [mark(w, 1, "server-restarted"), mark(w, 2, "manual-stop")] : [];
    observed = (await f.reload().status("parent", runId))!.execution.continuation;
    return f.bb.sdk.providers.list({});
  };
  await assert.rejects(f.reload().resume("parent", runId), /evidence changed concurrently/);
  assert.equal(observed, "revoked");
  const saved = current(f, handoff);
  assert.equal(saved.delegationRevoked, true);
  assert.equal(saved.executions!.length, 1);
  assert.equal(currentExecution(saved)!.restartConflict, true);
  assert.equal(currentExecution(saved)!.completion?.restart?.reason, "server-restarted");
  assert.equal(f.dispatches.length, 1);
});

test("a missing marker blocks resume without fabricating a conflicting interruption", async t => {
  const { f, handoff, runId } = await interruptedReview(t);
  const original = f.hooks.events;
  f.hooks.events = () => [];
  await assert.rejects(f.reload().resume("parent", runId), /restart evidence changed/);
  retained(f, handoff);
  assert.equal(currentExecution(current(f, handoff))!.restartConflict, undefined);
  f.hooks.events = original;
  await f.reload().resume("parent", runId);
  assert.equal(f.dispatches.length, 2);
  assert.equal(currentExecution(current(f, handoff))!.continuePhases, true);
});

test("an Apply interrupted by a restart is followed by an independent Review and then delegation", async t => {
  const f = fixture(t);
  const { handoff } = (await f.api.start("parent", grant))!;
  await runPhase(f, handoff, next);
  await f.reload().execution.settled(await settled(f, "child-1"));
  const apply = await runPhase(f, handoff);
  apply.h.calls[0].status = "cancelled";
  f.hooks.events = w => w === apply.thread ? [mark(w, 1, "server-restarted")] : [];
  f.hooks.listed = () => ({ status: "error", runtime: { displayStatus: "error" } });
  f.hooks.archiveWorker = worker => { f.workers.get(worker)!.archived = true; delete f.hooks.listed; };
  const before = f.snapshots.value;
  f.snapshots.value = { ...before, full: "partial-work", implementation: "partial-code" };
  await f.reload().execution.settled(await settled(f, apply.thread));
  assert.equal(current(f, handoff).delegationRevoked, undefined);
  const dispatches = f.dispatches.length;
  await f.reload().resume("parent", handoff);
  const resumed = current(f, handoff);
  // The interrupted edits stay untrusted and only an independent Review follows.
  assert.equal(resumed.args.entry, "review");
  assert.equal(resumed.interrupted?.call, apply.h.calls[0].id);
  assert.equal(currentExecution(resumed)!.continuePhases, true);
  assert.equal(f.dispatches.length, dispatches + 1);
  assert.equal(f.notices.length, 1);
});

test("an ungranted or revoked delivery never delegates after recovery", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const { h, thread } = await runPhase(f, handoff);
  h.calls[0].status = "cancelled";
  f.hooks.events = w => w === thread ? [mark(w, 1, "manual-stop")] : [];
  f.hooks.archiveWorker = worker => { f.workers.get(worker)!.archived = true; };
  await f.reload().execution.settled(await settled(f, thread));
  assert.equal(current(f, handoff).delegationRevoked, true);
  await f.reload().resume("parent", runId);
  assert.equal(currentExecution(current(f, handoff))!.continuePhases, false);
  await runPhase(f, handoff, next);
  await f.reload().execution.settled(await settled(f, "child-2"));
  assert.equal(f.dispatches.length, 2, "the fresh success waits for the parent");
});

test("recovery races a Stop before reservation, dispatch and clearance", async t => {
  for (const point of ["before dispatch", "after dispatch", "compatible update"] as const) await t.test(point, async t => {
    const { f, handoff, runId } = await interruptedReview(t);
    let acted = false;
    const act = () => {
      if (acted) return;
      acted = true;
      if (point === "compatible update")
        f.store.updateExecution(runId, (_r, e) => { e.notice = { state: "sent", at: 1 }; return true; });
      else f.store.stop("parent", handoff);
    };
    if (point === "before dispatch") f.hooks.providers = () => act();
    else f.hooks.beforeSpawn = () => act();
    await f.reload().resume("parent", runId).catch(() => {});
    const saved = current(f, handoff);
    if (point === "compatible update") {
      assert.equal(f.dispatches.length, 2);
      assert.equal(currentExecution(saved)!.continuePhases, true);
      return;
    }
    assert.equal(saved.ownerStopped, true);
    assert.equal(saved.delegationRevoked, true);
    // Stop before the dispatch commit leaves no stale launch. Stop after it leaves no stale clearance.
    assert.equal(f.dispatches.length, point === "before dispatch" ? 1 : 2);
    if (point === "after dispatch") {
      const attempt = currentExecution(saved)!;
      await assert.rejects(phaseCall(f, "child-2", { action: "begin", handoff, attempt: attempt.attempt, phase: "Review" }),
        /current, bound Loop submission/);
      assert.equal(current(f, handoff).clearance, undefined);
    }
  });
});
