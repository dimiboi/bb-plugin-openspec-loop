import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { PluginCliContext } from "@get-bb/plugin-sdk";
import { loopCommand } from "../src/cli.ts";
import { EvidenceConflict } from "../src/handoffs.ts";
import { launchUnconfirmed } from "../src/transition-policy.ts";
import { current, harness, lifecycleEvents, phaseCall, request, runPhase, target } from "./fixtures/workflow-harness.ts";

const grant = { ...request, continuePhases: true };
const next = { destination: "next", reason: "clean", checks: ["suite"] };
const revise = { destination: "iterate", reason: "repair",
  findings: [{ location: "fixture", evidence: "Case missing", expected: "Handle both cases" }] };

function fixture(t: TestContext) {
  const f = harness(t);
  const notices: string[] = [];
  f.hooks.send = message => {
    assert.equal(message.threadId, "parent");
    notices.push(message.input[0].text);
  };
  return { ...f, notices };
}

type Fixture = ReturnType<typeof fixture>;

async function completed(f: Fixture, worker: string) {
  const thread = await f.bb.sdk.threads.get({ threadId: worker });
  return { thread, outcome: "completed" as const, lastAssistantText: null };
}

// Stop just before the BB callback to vary the ordering of independent observations.
async function accepted(f: Fixture, id: string, status: "failed" | "succeeded" = "succeeded") {
  const { h, thread, r, stage } = await runPhase(f, id);
  await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: stage, result: next });
  h.calls[0].status = status;
  return completed(f, thread);
}

test("only the winning start can grant continuation, including on promotion and checkout aliases", async t => {
  for (const mode of ["bare", "named", "promotion", "explicit"]) {
    const f = fixture(t);
    const cli = (args: string[]) => loopCommand(f.reload())([...args, "--json"], { threadId: "parent" } as PluginCliContext);
    const option = "--continue-phases";
    const delegated = mode !== "explicit";
    const name = mode === "bare" ? [] : [request.change];
    for (const invalid of [["start", option], ["status"], ["prepare", "feature", "--brief", "Agreed plan"],
      ["advance", "run"], ["resume", "run"]]) assert.equal((await cli([...invalid, option])).exitCode, 1);
    const plan = mode === "promotion" ? await f.api.prepare("parent", request, "Handle both cases.") : undefined;
    const first = await cli(["start", ...name, "--checkout", "/fixture", ...delegated ? [option] : []]);
    assert.equal(first.exitCode, 0, first.stderr);
    const { handoff, previewDirective, runId } = JSON.parse(first.stdout!);
    if (plan) assert.ok("brief" in plan && handoff === plan.id);
    assert.ok(previewDirective);
    const replay = await cli(["start", "feature", "--checkout", "/alias", ...delegated ? [] : [option]]);
    assert.equal(replay.exitCode, 0, replay.stderr);
    assert.equal(JSON.parse(replay.stdout!).previewDirective, undefined);
    assert.equal(JSON.parse(replay.stdout!).runId, runId);
    await assert.rejects(f.reload().start("sibling", grant), /claimed/);
    const saved = current(f, handoff);
    assert.equal(!!saved.request.continuePhases, delegated);
    assert.equal(saved.executions![0].trigger, "start");
    assert.equal(saved.executions![0].continuePhases, delegated);
    assert.equal(f.store.rows().length, 1);
    assert.equal(f.dispatches.length, 1);
  }
});

for (const delegated of [true, false]) test("clean delivery with " + (delegated ? "delegation" : "parent advance"), async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", delegated ? grant : request))!;
  for (const [i, phase] of ["Apply", "Verify", "Archive"].entries()) {
    const { h, thread } = await runPhase(f, handoff, next);
    const peer = f.reload();
    await peer.execution.settled(await completed(f, thread));
    assert.equal(f.dispatches.length, i + (delegated ? 2 : 1));
    if (!delegated) await peer.advance("parent", h.run.id);
    const attempts = current(f, handoff).executions!;
    assert.equal(attempts[i].notice?.state, delegated ? "delegated" : "sent");
    assert.equal(attempts[i + 1].phase, phase);
    assert.equal(attempts[i + 1].predecessor, h.run.id);
    assert.equal(attempts[i + 1].trigger, delegated ? "delegated" : "advance");
    assert.equal(f.dispatches.length, i + 2);
    assert.equal(f.notices.length, delegated ? 0 : i + 1);
  }
  const { h, thread, r } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "authorize", pid: 4321, phase: "Archive", handoff, attempt: r.args.attempt });
  h.calls[0].status = "succeeded";
  await f.api.execution.settled(await completed(f, thread));
  assert.equal(f.reads.includes("observe"), false);
  assert.ok(f.store.archiveHold(r.hostId, r.workspace.planningRoot));
  assert.equal(f.notices.length, delegated ? 1 : 4);
  assert.ok(f.notices.at(-1)?.includes(h.run.id));
  const result = await f.reload().advance("parent", h.run.id);
  assert.equal(result.disposition, "confirmed-archive");
  assert.equal(result.checkoutReleased, true);
  assert.equal(f.dispatches.length, 4);
  const later = (await f.api.start("parent", request))!;
  assert.notEqual(later.handoff, handoff);
  await f.api.advance("parent", runId);
  await runPhase(f, later.handoff, next);
  assert.equal(f.dispatches.length, 5);
});

test("native correction and repeated repairs use fresh checkers and stop at unchanged work", async t => {
  const f = fixture(t);
  const { handoff } = (await f.api.start("parent", grant))!;
  f.hooks.review = () => ({ findings: [{ evidence: "Native prerequisite missing" }], requirements: [] });
  await runPhase(f, handoff, revise);
  assert.equal(current(f, handoff).latest?.blocker?.kind, "native-review");
  delete f.hooks.review;
  await runPhase(f, handoff, next);
  await runPhase(f, handoff, next);
  for (const version of ["one", "two", "two"]) {
    const { h, r, thread } = await runPhase(f, handoff);
    f.snapshots.value = { ...f.snapshots.value, full: version, implementation: version };
    await phaseCall(f, thread, { action: "result", handoff, attempt: r.args.attempt, phase: "Apply", result: next });
    h.calls[0].status = "succeeded";
    await f.api.execution.settled(await completed(f, thread));
    await runPhase(f, handoff, revise);
  }
  const saved = current(f, handoff);
  assert.equal(saved.latest?.blocker?.kind, "checker-progress");
  assert.deepEqual(saved.executions!.map(e => e.phase),
    ["Review", "Revise", "Review", "Apply", "Verify", "Apply", "Verify", "Apply", "Verify"]);
  assert.equal(f.workers.size, 9);
  assert.equal(f.dispatches.length, 9);
  assert.equal(f.notices.length, 1);
});

for (const stop of [false, true]) test("a scoped answer " + (stop ? "cannot undo revocation" : "needs explicit continuation"), async t => {
  const f = fixture(t);
  const { handoff, runId, attempt } = (await f.api.start("parent", grant))!;
  const { thread } = await runPhase(f, handoff, { destination: "escalate", reason: "Missing case" }, {
    kind: "routine", planRevision: true, question: "Include reconnect?", evidence: "Case missing", consequence: "Add a test" });
  if (stop) await f.api.stop("parent", runId);
  const decision = current(f, handoff).decisions![0].id;
  await f.api.answer("parent", handoff, attempt, decision, "Cover reconnect", "parent");
  const peer = f.reload();
  await peer.execution.settled(await completed(f, thread));
  await peer.advance("parent", runId);
  const scope = { operation: "revise" as const, decisions: [decision], attempt, afterStop: stop };
  await assert.rejects(peer.resume("parent", runId, false, { ...scope, attempt: "stale" }));
  assert.equal(f.dispatches.length, 1);
  await peer.resume("parent", runId, false, scope);
  const resumed = current(f, handoff).executions![1];
  assert.equal(resumed.trigger, "resume");
  assert.equal(resumed.continuePhases, !stop);
  assert.equal(resumed.predecessor, runId);
  assert.deepEqual(resumed.answers.map(a => a.id), [decision]);
  await runPhase(f, handoff, next);
  assert.equal(f.dispatches.length, stop ? 2 : 3);
  assert.equal(current(f, handoff).args.entry, stop ? "revise" : "review");
});

for (const timing of ["during", "after", "earlier request", "conflicting request", "failed inspection", "failed launch check"]) {
  test("status racing original attachment: " + timing, async t => {
    const f = fixture(t);
    const peer = f.reload();
    let observed: string | undefined;
    if (timing !== "after") f.hooks.lifecycle = async worker => {
      delete f.hooks.lifecycle;
      const id = f.workers.get(worker)!.runId;
      const attempt = f.store.execution(id)!.attempt;
      assert.equal(attempt.acknowledgedWorker, worker);
      assert.equal(attempt.attachment, undefined);
      if (timing === "failed inspection") {
        f.hooks.lifecycle = () => [];
        await peer.status("parent", id);
        delete f.hooks.lifecycle;
      }
      await peer.status("parent", id);
      observed = f.store.execution(id)!.attempt.attachment?.workerId;
      if (timing.endsWith("request")) f.hooks.rewriteEvents = ({ rows }) => {
        delete f.hooks.rewriteEvents;
        if (timing === "conflicting request") Object.assign(rows[0].data, { requestId: "other" });
        return rows.slice(0, 1);
      };
      if (timing === "failed launch check") throw Error("Original worker history unavailable");
    };
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    if (timing === "after") await peer.status("parent", runId);
    else assert.equal(observed, "child-" + current(f, handoff).args.attempt);
    assert.equal(f.dispatches.length, 1);
    const saved = current(f, handoff).executions![0];
    assert.equal(saved.dispatch?.turnId, "spawn-turn");
    if (timing === "conflicting request") {
      assert.equal(saved.dispatchObservation?.kind, "conflict");
      assert.ok(launchUnconfirmed(saved));
      assert.equal(saved.launchHeld, undefined);
      await assert.rejects(runPhase(f, handoff), /conflict|dispatch|evidence/i);
      assert.equal(f.dispatches.length, 1);
      return;
    }
    const held = timing.startsWith("failed");
    assert.equal((await peer.status("parent", runId))!.execution.continuation, held ? "suspended" : "granted");
    const event = await accepted(f, handoff);
    await peer.execution.settled(event);
    await f.api.execution.settled(event);
    const attempts = current(f, handoff).executions!;
    assert.equal(launchUnconfirmed(attempts[0]), held);
    assert.equal(attempts[0].notice?.state, held ? "sent" : "delegated");
    assert.deepEqual(attempts.map(e => e.trigger), held ? ["start"] : ["start", "delegated"]);
    assert.equal(f.dispatches.length, held ? 1 : 2);
    assert.equal(f.notices.length, held ? 1 : 0);
  });
}

// An inspection binds the worker while the original launch reads its dispatch. The worker's first begin reads that row,
// and the original launch then confirms the binding before the begin commits. The confirmation changes the compared
// row, so the begin is refused and grants nothing. A repeated begin is the passing control and is granted once.
test("the original launch's confirmation of an inspection's binding refuses a begin that read the row before it", async t => {
  const f = fixture(t);
  const peer = f.reload();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let begin: Promise<unknown> | undefined;
  f.hooks.lifecycle = async worker => {
    delete f.hooks.lifecycle;
    const id = f.workers.get(worker)!.runId;
    await peer.status("parent", id);
    const row = f.store.execution(id)!;
    const h = f.publish(row.handoff.id, row.attempt.phase);
    let waited = false;
    f.hooks.snapshot = async () => {
      if (!waited) { waited = true; await gate; }
      return f.snapshots.value;
    };
    begin = phaseCall(f, h.calls[0].childThreadId!, { action: "begin", handoff: row.handoff.id,
      attempt: row.attempt.attempt, phase: row.attempt.phase }).then(() => "granted", (error: unknown) => error);
    return undefined;
  };
  const { handoff } = (await f.api.start("parent", grant))!;
  release();
  const outcome = await begin;
  delete f.hooks.snapshot;
  const refused = current(f, handoff);
  assert.ok(outcome instanceof EvidenceConflict);
  assert.equal(refused.clearance, undefined);
  assert.equal(refused.writerEvidence.grants.length, 0);
  assert.equal(f.dispatches.length, 1);
  const { attempt, phase } = { attempt: refused.args.attempt, phase: refused.executions![0].phase };
  await phaseCall(f, f.publish(handoff, phase).calls[0].childThreadId!, { action: "begin", handoff, attempt, phase });
  assert.equal(current(f, handoff).writerEvidence.grants.length, 1);
  assert.equal(f.dispatches.length, 1);
});

// The original launch confirms a binding that an inspection made while the launch was reading, but only under its
// conditions. An inspection reaches the binding only while the row is unattached, so each case starts a read before
// another read binds the worker. A confirmed attempt lets its completion launch a successor, and an unconfirmed one
// stays held with the transition left to the parent.
async function successorCounts(f: Fixture, handoff: string) {
  const event = await accepted(f, handoff);
  await f.reload().execution.settled(event);
  await f.api.execution.settled(event);
  return { executions: current(f, handoff).executions!.length, dispatches: f.dispatches.length };
}

const continuation = async (f: Fixture, runId: string) => (await f.reload().status("parent", runId))!.execution.continuation;

test("the original launch's own read that binds and matches lets the completion launch a successor", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  assert.equal(await continuation(f, runId), "granted");
  assert.deepEqual(await successorCounts(f, handoff), { executions: 2, dispatches: 2 });
});

test("an inspection's binding is not confirmed by the original launch's failed read, nor by another inspection", async t => {
  const f = fixture(t);
  const [peerA, peerB] = [f.reload(), f.reload()];
  // During the original launch's read, inspection A starts reading the unattached row and inspection B binds the worker.
  f.hooks.lifecycle = async worker => {
    const id = f.workers.get(worker)!.runId;
    f.hooks.lifecycle = async () => {
      delete f.hooks.lifecycle;
      await peerB.status("parent", id);
      return undefined;
    };
    await peerA.status("parent", id);
    delete f.hooks.lifecycle;
    throw Error("Original worker history unavailable");
  };
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  assert.equal(current(f, handoff).executions![0].attachment?.workerId, "child-" + current(f, handoff).args.attempt);
  assert.equal(await continuation(f, runId), "suspended");
  assert.deepEqual(await successorCounts(f, handoff), { executions: 1, dispatches: 1 });
});

test("an inspection's binding is not confirmed by an original read that cannot attribute the worker", async t => {
  const f = fixture(t);
  const peer = f.reload();
  // The original read sees only the worker's queued message. During it an inspection binds from the observed dispatch.
  f.hooks.lifecycle = () => [];
  f.hooks.queue = async worker => {
    delete f.hooks.queue;
    delete f.hooks.lifecycle;
    const spawned = f.workers.get(worker)!;
    await peer.status("parent", spawned.runId);
    return [{ id: "fixture-queue", threadId: worker, originPluginId: f.bb.pluginId, payload: { kind: "inline" },
      ...spawned.execution, content: [{ type: "text", text: spawned.prompt, mentions: [] }] }];
  };
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  assert.ok(current(f, handoff).executions![0].attachment);
  assert.equal(await continuation(f, runId), "suspended");
  assert.deepEqual(await successorCounts(f, handoff), { executions: 1, dispatches: 1 });
});

test("an inspection's binding is not confirmed while the merged dispatch observation conflicts", async t => {
  const f = fixture(t);
  const peer = f.reload();
  // The original read matches the request and turn but sees the accepted-input event at a later position.
  f.hooks.lifecycle = async worker => {
    delete f.hooks.lifecycle;
    await peer.status("parent", f.workers.get(worker)!.runId);
    f.hooks.rewriteEvents = ({ rows }) => {
      delete f.hooks.rewriteEvents;
      return rows.map(row => row.type === "turn/input/accepted" ? { ...row, seq: row.seq + 10 } : row);
    };
    return undefined;
  };
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  assert.equal(current(f, handoff).executions![0].dispatchObservation?.kind, "conflict");
  assert.equal(await continuation(f, runId), "suspended");
  await assert.rejects(runPhase(f, handoff), /Missing or conflicting BB dispatch evidence/);
  assert.equal(f.dispatches.length, 1);
});

test("an inspection's binding is not confirmed after the worker's deletion is recorded without a completion", async t => {
  const f = fixture(t);
  const peer = f.reload();
  // The purge is recorded while the original read is in flight, and later thread lookups fail with another error than
  // "not found", so no deleted completion is written and the original read still matches.
  f.hooks.lifecycle = async worker => {
    delete f.hooks.lifecycle;
    await peer.status("parent", f.workers.get(worker)!.runId);
    await peer.observeWorkerPurge({ threadId: worker, projectId: target.projectId });
    f.hooks.thread = threadId => {
      if (threadId === worker) throw Error("Lookup unavailable");
      return undefined;
    };
    return undefined;
  };
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const saved = current(f, handoff).executions![0];
  assert.equal(saved.workerDeleted, true);
  assert.equal(saved.completion, undefined);
  assert.equal(await continuation(f, runId), "suspended");
});

test("status read during the spawn of a granted attempt reports the grant before any worker is attached", async t => {
  const f = fixture(t);
  const seen: { state: string; continuation: string }[] = [];
  f.hooks.beforeSpawn = async (input: { pluginMetadata: { runId: string } }) => {
    delete f.hooks.beforeSpawn;
    const { execution } = (await f.reload().status("parent", input.pluginMetadata.runId))!;
    seen.push({ state: execution.state, continuation: execution.continuation });
  };
  const { handoff } = (await f.api.start("parent", grant))!;
  assert.deepEqual(seen, [{ state: "dispatching", continuation: "granted" }]);
  assert.equal(current(f, handoff).executions![0].attachment?.workerId, "child-" + current(f, handoff).args.attempt);
});

test("passive recovery and late events leave the transition to the parent after a missed callback", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const event = await accepted(f, handoff);
  const peer = f.reload();
  await peer.status("parent", runId);
  await f.api.execution.settled(event);
  await peer.execution.settled({ thread: event.thread, outcome: "archived" });
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.notices.length, 1);
  await peer.advance("parent", runId);
  await runPhase(f, handoff, next);
  assert.deepEqual(current(f, handoff).executions!.map(e => e.trigger), ["start", "advance", "delegated"]);
  assert.equal(f.dispatches.length, 3);
});

test("completion during spawn without an acceptance asks once and starts no successor", async t => {
  const f = fixture(t);
  f.hooks.afterSpawn = async input => {
    const call = f.publish(input.pluginMetadata.handoffId, "Review").calls[0];
    call.status = "succeeded";
    await f.reload().execution.settled(await completed(f, call.childThreadId));
  };
  const { handoff } = (await f.api.start("parent", grant))!;
  const saved = current(f, handoff);
  assert.equal(saved.executions![0].completion?.kind, "completed");
  assert.equal(saved.latest, undefined);
  assert.equal(f.dispatches.length, 1);
  assert.equal(f.notices.length, 1);
});

for (const timing of ["advance first", "callback first"]) test(timing + " wins one launch across coordinators", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const event = await accepted(f, handoff);
  const peer = f.reload();
  let calls = 0;
  f.hooks.beforeSpawn = async () => {
    calls++;
    assert.equal(current(f, handoff).executions!.length, 2);
    await peer.execution.settled(event);
    await peer.advance("parent", runId);
  };
  if (timing === "advance first") await f.api.advance("parent", runId);
  else await f.api.execution.settled(event);
  await Promise.all([peer.execution.settled(event), f.api.execution.settled(event), peer.advance("parent", runId)]);
  const saved = current(f, handoff);
  assert.equal(calls, 1);
  assert.equal(f.dispatches.length, 2);
  assert.equal(saved.executions!.length, 2);
  assert.equal(saved.executions![1].trigger, timing === "advance first" ? "advance" : "delegated");
  assert.equal(saved.executions![1].predecessor, runId);
  assert.equal(saved.args.entry, "apply");
});

test("a lost notice receipt on a failed turn stays on that turn across explicit recovery", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const { thread } = await accepted(f, handoff, "failed");
  let sends = 0;
  f.hooks.send = async () => {
    sends++;
    assert.equal(f.dispatches.length, 1);
    await f.reload().advance("parent", runId);
    throw new Error("Missing send acknowledgement");
  };
  const event = { thread, outcome: "failed" as const, error: "lost reply" };
  await f.api.execution.settled(event);
  await f.reload().execution.settled(event);
  const attempts = current(f, handoff).executions!;
  assert.equal(sends, 1);
  assert.equal(attempts[0].notice?.state, "uncertain");
  assert.equal(attempts[1].trigger, "advance");
  assert.equal(attempts[1].notice, undefined);
  assert.equal(f.dispatches.length, 2);
});

for (const at of ["qualification", "reserved", "spawn", "acknowledgement"]) {
  test("Stop during " + at + " fences the exact delegated transition", async t => {
    const f = fixture(t);
    const { handoff } = (await f.api.start("parent", grant))!;
    const event = await accepted(f, handoff);
    const peer = f.reload();
    let stopped = false;
    async function stop() {
      if (stopped) return;
      stopped = true;
      await peer.stop("parent", handoff);
    }
    const before = at === "qualification" || at === "reserved";
    if (at === "qualification") f.hooks.detached = async () => { await stop(); return []; };
    if (at === "reserved") f.hooks.providers = () => {
      if (current(f, handoff).predecessor) {
        stopped = true;
        f.store.stop("parent", handoff);
      }
    };
    if (at === "spawn") f.hooks.beforeSpawn = stop;
    if (at === "acknowledgement") f.hooks.afterSpawn = stop;
    await f.api.execution.settled(event);
    await peer.execution.settled(event);
    const saved = current(f, handoff);
    assert.ok(stopped && saved.ownerStopped);
    assert.equal(f.dispatches.length, before ? 1 : 2);
    assert.equal(saved.executions!.length, at === "qualification" ? 1 : 2);
    if (!before) {
      const successor = saved.executions![1];
      assert.equal(successor.acknowledgedWorker, "child-" + successor.attempt);
      await assert.rejects(runPhase(f, handoff), /read-only|stopped|bound/);
      assert.equal(current(f, handoff).writerEvidence.grants.length, saved.writerEvidence.grants.length);
    }
  });
}

for (const condition of ["held", "rejected", "lost reply", "late attachment"]) {
  test("a successor with " + condition + " has one exact parent handoff", async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    const event = await accepted(f, handoff);
    const reserved = () => current(f, handoff).predecessor === runId;
    if (condition === "held") f.hooks.environment = () => reserved() ? { status: "provisioning" } : {};
    if (condition === "rejected") f.hooks.providers = () => reserved() ? [] : undefined;
    if (condition === "lost reply") f.hooks.afterSpawn = () => { throw Error("Lost spawn acknowledgement"); };
    if (condition === "late attachment") f.hooks.afterSpawn = () => {
      f.hooks.lifecycle = worker => worker !== event.thread.id ? [] : undefined;
    };
    await f.api.execution.settled(event);
    const attempt = current(f, handoff).executions![1];
    assert.equal(attempt.trigger, "delegated");
    assert.equal(attempt.predecessor, runId);
    assert.equal(attempt.attachment, undefined);
    assert.equal(attempt.completion?.kind, condition === "rejected" ? "rejected" : undefined);
    assert.equal((attempt.completion ? attempt.notice : attempt.holdNotice)?.state, "sent");
    assert.equal(f.notices.length, 1);
    assert.ok(f.notices[0].includes(attempt.id));
    if (!attempt.completion) assert.ok(!f.notices[0].includes("advance " + attempt.id));
    delete f.hooks.afterSpawn;
    delete f.hooks.lifecycle;
    delete f.hooks.providers;
    delete f.hooks.environment;
    const peer = f.reload();
    const seen = await peer.status("parent", attempt.id);
    assert.equal(seen!.execution.acceptance, undefined);
    if (condition === "late attachment") assert.equal(seen!.execution.workerId, attempt.acknowledgedWorker);
    await peer.execution.settled(event);
    await peer.advance("parent", runId);
    assert.equal(f.notices.length, 1);
    assert.equal(f.dispatches.length, attempt.dispatchedAt ? 2 : 1);
    if (condition === "late attachment") {
      assert.equal(seen!.execution.continuation, "suspended");
      await runPhase(f, handoff, next);
      assert.equal(f.dispatches.length, 2);
      assert.equal(f.notices.length, 2);
      await peer.advance("parent", attempt.id);
      assert.equal(f.dispatches.length, 3);
      assert.equal(current(f, handoff).executions![2].trigger, "advance");
      assert.ok(current(f, handoff).executions![2].continuePhases);
    }
    if (condition === "held" || condition === "lost reply") {
      f.expireLease(handoff);
      await peer.resume("parent", attempt.id);
      assert.equal(current(f, handoff).executions!.length, 2);
      assert.equal(f.dispatches.length, 2);
      if (condition === "held") assert.equal(current(f, handoff).boundRunId, attempt.id);
      else assert.equal(current(f, handoff).executions![1].acknowledgedWorker, undefined);
    }
  });
}

test("a transient permission change cannot substitute another spawn mode for the grant", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const event = await accepted(f, handoff);
  let changed = false;
  f.hooks.execution = () => {
    if (!changed && current(f, handoff).predecessor === runId) {
      changed = true;
      return { model: "gpt-6.2-sol", reasoningLevel: "medium", permissionMode: "full" };
    }
  };
  await f.api.execution.settled(event);
  assert.ok(changed);
  assert.equal(f.dispatches.length, 1);
  assert.equal(current(f, handoff).executions![1].dispatchedAt, undefined);
});

for (const blocker of ["superseded", "session", "second turn", "orphan acceptance", "identity", "host", "model",
  "skill", "denied", "snapshot", "late competing turn", "retired competing turn", "post-dispatch drift", "moved owner"]) {
  test("delegated transition rechecks " + blocker, async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    const event = await accepted(f, handoff);
    const drift = () => { f.snapshots.value = { ...f.snapshots.value, full: "changed", implementation: "different" }; };
    switch (blocker) {
      case "superseded":
        f.hooks.workerMetadata = () => {
          delete f.hooks.workerMetadata;
          f.store.update(current(f, handoff), r => { r.acceptances![0].superseded = true; });
        };
        break;
      case "session":
        f.hooks.rewriteEvents = ({ rows }) => {
          Object.assign(rows[1].data, { providerThreadId: "different" });
          return rows;
        };
        break;
      case "second turn": f.hooks.events = worker => lifecycleEvents(worker, "another"); break;
      case "orphan acceptance": f.hooks.events = worker => [lifecycleEvents(worker, "another")[2]]; break;
      case "identity": f.hooks.identity = () => "elsewhere"; break;
      case "host": f.hooks.environment = () => ({ hostId: "another" }); break;
      case "model": f.hooks.models = () => ({ models: [], selectedOnlyModels: [] }); break;
      case "skill": f.hooks.skillContent = () => undefined; break;
      case "denied":
        f.hooks.events = worker => [{ id: "denial", seq: 1, type: "system/permissionGrant/lifecycle", createdAt: 3,
          threadId: worker, scope: lifecycleEvents(worker)[1].scope,
          data: { interactionId: "denial", status: "resolved", resolution: { decision: "deny" } } }];
        break;
      case "snapshot":
        f.hooks.providers = () => { if (current(f, handoff).predecessor === runId) drift(); };
        break;
      case "retired competing turn":
      case "late competing turn":
        f.hooks.providers = () => {
          if (current(f, handoff).predecessor !== runId) return;
          if (blocker === "retired competing turn") f.workers.get(event.thread.id)!.archived = true;
          f.hooks.events = worker => lifecycleEvents(worker, "another");
        };
        break;
      case "post-dispatch drift": f.hooks.beforeSpawn = drift; break;
      case "moved owner": f.hooks.thread = id => id === "parent" ? { environmentId: "other" } : {}; break;
    }
    await f.api.execution.settled(event);
    await f.reload().execution.settled(event);
    const saved = current(f, handoff);
    if (blocker === "post-dispatch drift") {
      assert.equal(f.dispatches.length, 2);
      await assert.rejects(runPhase(f, handoff));
      assert.equal(current(f, handoff).writerEvidence.grants.length, saved.writerEvidence.grants.length);
    } else assert.equal(f.dispatches.length, 1);
    if (blocker === "moved owner") {
      assert.equal(saved.executions![0].notice?.state, "unavailable");
      assert.equal(f.notices.length, 0);
    }
    if (blocker === "snapshot") assert.equal(saved.executions![1].holdNotice?.state, "sent");
    if (blocker === "denied") assert.equal(saved.executions![0].latePermission?.interactionId, "denial");
    assert.equal(saved.closed, undefined);
  });
}

test("retirement with only the exact original turn preserves delegated dispatch", async t => {
  const f = fixture(t);
  const { handoff, runId } = (await f.api.start("parent", grant))!;
  const event = await accepted(f, handoff);
  f.hooks.providers = () => {
    if (current(f, handoff).predecessor === runId) f.workers.get(event.thread.id)!.archived = true;
  };
  await f.api.execution.settled(event);
  assert.equal(f.dispatches.length, 2);
  assert.equal(current(f, handoff).executions![0].notice?.state, "delegated");
  await runPhase(f, handoff);
});

for (const evidence of ["retired", "inventory", "retry", "interaction", "command", "terminal", "process"]) {
  test("an earlier hidden writer with " + evidence + " evidence must settle before delegated Archive", async t => {
    const f = fixture(t);
    const { handoff } = (await f.api.start("parent", grant))!;
    await runPhase(f, handoff, next);
    const { thread } = await runPhase(f, handoff, next);
    const event = await accepted(f, handoff);
    const writer = f.workers.get(thread)!;
    writer.hidden = true;
    switch (evidence) {
      case "retired": writer.archived = true; break;
      case "inventory": f.hooks.page = ({ listed, offset }: { listed: { id: string }[]; offset: number }) => listed.filter(row => row.id !== thread).slice(offset); break;
      case "retry":
        f.hooks.events = id => id === thread ? lifecycleEvents(thread, "retry", "failed") : [];
        f.hooks.retryDecision = () => null;
        break;
      case "interaction": f.hooks.interactions = id => id === thread ? [{ status: "pending" }] : []; break;
      case "command": f.hooks.commands = id => Number(id === thread); break;
      case "terminal": f.hooks.terminals = id => id === thread ? [{ status: "running" }] : []; break;
      case "process": f.hooks.detached = () => [{ pid: 4321, command: "fixture writer", path: "/fixture" }]; break;
    }
    await f.api.execution.settled(event);
    const saved = current(f, handoff);
    const clear = evidence === "retired";
    assert.equal(f.dispatches.length, clear ? 4 : 3);
    assert.equal(saved.args.entry, clear ? "archive" : "verify");
    assert.equal(saved.intent, undefined);
    assert.equal(saved.closed, undefined);
    assert.equal(f.notices.length, clear ? 0 : 1);
  });
}

for (const at of ["reservation", "dispatch", "clearance"]) {
  test("deletion of the delegated predecessor during " + at + " invalidates live proof", async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start("parent", grant))!;
    const event = await accepted(f, handoff);
    const peer = f.reload();
    async function deleted() {
      await peer.execution.settled({ ...event, outcome: "deleted" });
    }
    f.hooks.snapshot = async () => {
      const row = current(f, handoff);
      if (at === "reservation" && row.boundRunId === runId ||
          at === "dispatch" && row.predecessor === runId && !row.boundRunId ||
          at === "clearance" && row.predecessor === runId && row.boundRunId) await deleted();
      return f.snapshots.value;
    };
    await f.api.execution.settled(event);
    if (at === "clearance") await assert.rejects(runPhase(f, handoff));
    const saved = current(f, handoff);
    assert.ok(saved.executions![0].workerDeleted);
    assert.equal(saved.writerEvidence.grants.length, 1);
    assert.equal(saved.executions!.length, at === "reservation" ? 1 : 2);
    assert.equal(f.dispatches.length, at === "clearance" ? 2 : 1);
    if (at === "dispatch") assert.equal(saved.executions![1].holdNotice?.state, "sent");
  });
}
