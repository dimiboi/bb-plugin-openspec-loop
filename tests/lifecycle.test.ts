import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { experimental_BbHttpError } from "@get-bb/plugin-sdk";
import Database from "better-sqlite3";

import { currentExecution } from "../src/execution-record.ts";
import { deliveryView } from "../src/execution-ui.ts";
import { loopCommand } from "../src/cli.ts";
import { isAbandoned } from "../src/handoffs.ts";
import { ownerExecutionsTag } from "../src/ui-contract.ts";
import {
  advanceTo, current, harness, lifecycleEvents, phaseCall, request, runPhase, target, workspace,
} from "./fixtures/workflow-harness.ts";

const accepted = { destination: "next", reason: "Accepted", findings: [], checks: [] };

async function reviewed(t: TestContext) {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const review = await runPhase(f, id, accepted);
  return { f, id, review };
}

test("exact evidence expires with its closed handoff after 30 days unless an archive hold protects it", async t => {
  const { f, id, review } = await reviewed(t);
  const run = review.h.run.id;
  const inspect = async () => (await f.reload().status("parent", run))!.execution.acceptance;
  const result = await inspect();
  assert.deepEqual(result?.result, accepted);
  const retention = 30 * 24 * 60 * 60 * 1000;
  let now = Date.now() + retention + 1;
  t.mock.method(Date, "now", () => now);
  assert.deepEqual(await inspect(), result);
  await f.api.close("parent", id);
  const closed = current(f, id);
  now = closed.closedAt! + retention;
  assert.deepEqual(await inspect(), result);
  f.db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)")
    .run(closed.hostId, closed.workspace.planningRoot, id, "fixture-intent");
  now++;
  assert.deepEqual(await inspect(), result);
  f.db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=?").run(id);
  f.invalidated.length = 0;
  await assert.rejects(inspect(), /Unknown Loop handoff/);
  assert.ok(f.invalidated.some(tags => tags.includes("loop-executions:parent")));
  assert.equal(f.api.execution.delivery({ ownerThreadId: "parent", handoffId: id }), null);
  const later = (await f.api.start("parent", request))!;
  assert.notEqual(later.handoff, id);
  assert.equal(f.store.execution(run), undefined);
  assert.equal(f.store.find(id), undefined);
  assert.equal(f.dispatches.length, 2);
});

test("a workerless Archive rejection survives reload and requires predecessor settlement for owner close", async t => {
  const { f, id, review } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "verify");
  const verify = await runPhase(f, id, accepted);
  f.hooks.providers = () => current(f, id).args.entry === "archive" ? [] : undefined;
  const rejected = await f.api.advance("parent", verify.h.run.id);
  assert.equal(rejected.execution.phase, "Archive");
  assert.equal(rejected.failedDispatch, true);
  assert.equal(rejected.execution.workerId, undefined);
  assert.equal(rejected.checkoutReleased, false);
  assert.equal(f.dispatches.length, 3);

  const reloaded = f.reload();
  f.hooks.queue = worker => worker === review.thread ? [{ id: "fixture-queued-work" }] : [];
  await assert.rejects(reloaded.close("parent", rejected.runId), /queued work or retry/);
  await assert.rejects(reloaded.resume("parent", id), /queued work or retry/);
  assert.equal((await reloaded.status("parent", rejected.runId))?.checkoutReleased, false);
  assert.equal(f.dispatches.length, 3);

  delete f.hooks.queue;
  const closed = await reloaded.close("parent", rejected.runId);
  assert.equal(closed.disposition, "owner-closed");
  assert.equal(closed.checkoutReleased, true);
  assert.equal(closed.runId, rejected.runId);
  assert.equal(closed.execution.completion?.kind, "rejected");
  assert.equal(f.dispatches.length, 3);
});

test("explicit resume reserves a fresh attempt after a proved rejection and retains an uncertain dispatch", async t => {
  for (const proof of ["rejected", "held"]) await t.test(proof, async t => {
    const { f, id, review } = await reviewed(t);
    let spawnRequests = 0;
    f.hooks.beforeSpawn = () => {
      spawnRequests++;
      if (proof === "held") throw new Error("Fixture lost spawn acknowledgement");
    };
    if (proof === "rejected")
      f.hooks.providers = () => current(f, id).args.entry === "apply" ? [] : undefined;
    const blocked = await f.api.advance("parent", review.h.run.id);
    assert.equal(blocked.state, proof);
    assert.equal(blocked.checkoutReleased, false);
    assert.equal(spawnRequests, proof === "held" ? 1 : 0);
    const reloaded = f.reload();
    assert.equal((await reloaded.status("parent", blocked.runId))?.runId, blocked.runId);
    assert.equal((await reloaded.advance("parent", review.h.run.id)).runId, blocked.runId);
    delete f.hooks.providers;
    if (proof === "held") {
      assert.equal((await reloaded.resume("parent", id)).runId, blocked.runId);
      await assert.rejects(reloaded.close("parent", blocked.runId), /Missing exact terminal dispatch/);
      f.expireLease(id);
      const quarantined = await reloaded.status("parent", blocked.runId);
      assert.equal(quarantined?.quarantine?.reason, "ambiguous-dispatch");
      assert.equal((await f.reload().resume("parent", id)).runId, blocked.runId);
      await assert.rejects(reloaded.close("parent", blocked.runId), /unproven quarantine/);
    } else {
      const resumed = await reloaded.resume("parent", id);
      assert.notEqual(resumed.runId, blocked.runId);
      assert.equal(current(f, id).predecessor, blocked.runId);
      assert.equal((await reloaded.status("parent", blocked.runId))?.state, "rejected");
      assert.deepEqual(f.dispatches.map(({ entry }) => entry), ["review", "review"]);
    }
    assert.equal(spawnRequests, 1);
  });
});

test("the owning parent can start a fresh handoff with its old worker still in the inventory", async t => {
  const { f, id, review } = await reviewed(t);
  f.workers.get(review.thread)!.archived = true;
  assert.equal((await f.api.close("parent", id)).checkoutReleased, true);
  const fresh = await f.reload().start("parent", request);
  assert.notEqual(fresh!.handoff, id);
  assert.equal(fresh?.state, "running");
  assert.deepEqual((await runPhase(f, fresh!.handoff, accepted)).response, { accepted: true });
});

test("sparse BB events settle when they retain the original request's acceptance", async t => {
  const { f, id, review } = await reviewed(t);
  let omitAcceptance = true;
  let differentTurn = false;
  f.hooks.rewriteEvents = ({ threadId, rows }) => threadId === review.thread
    ? rows.filter(event => !omitAcceptance || event.type !== "turn/input/accepted")
      .map(event => {
        if (differentTurn && event.scope.kind === "turn") Object.assign(event.scope, { turnId: "fixture-conflicting-turn" });
        return { ...event, seq: event.seq * 2 };
      })
    : rows;
  const blocked = await f.api.advance("parent", review.h.run.id);
  assert.match(blocked.settlement!, /call .* worker .*Missing or conflicting BB dispatch evidence/);
  assert.equal(blocked.checkoutReleased, false);
  assert.equal(f.dispatches.length, 1);
  await assert.rejects(f.api.close("parent", id), /Missing or conflicting BB dispatch evidence/);
  omitAcceptance = false;
  differentTurn = true;
  await assert.rejects(f.api.close("parent", id), /Missing or conflicting BB dispatch evidence/);
  assert.equal(current(f, id).closed, undefined);
  differentTurn = false;
  await advanceTo(f, id, "apply");
});

test("a detached process from an earlier attempt still blocks release", async t => {
  const { f, id } = await reviewed(t);
  const firstReservation = current(f, id).reservedAt;
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  let since: number | undefined;
  f.hooks.detached = input => {
    since = input.since;
    return [{ pid: 4321, command: "fixture writer", path: workspace.checkout }];
  };
  await assert.rejects(f.api.close("parent", id), /Detached process requires settlement/);
  assert.equal(since, firstReservation);
  assert.equal(current(f, id).closed, undefined);
  delete f.hooks.detached;
  assert.equal((await f.api.close("parent", id)).checkoutReleased, true);
});

test("an unresolved retry on the exact predecessor blocks close after a later phase settles", async t => {
  const { f, id, review } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  f.hooks.events = worker => worker === review.thread ? lifecycleEvents(worker, "fixture-retry", "failed") : [];
  f.hooks.retryDecision = () => null;
  const before = current(f, id);
  await assert.rejects(f.api.close("parent", id), /call .* worker .*Unresolved automatic retry for failed request fixture-retry/);
  await assert.rejects(f.api.resume("parent", id), /Unresolved automatic retry for failed request fixture-retry/);
  assert.deepEqual(current(f, id), before);
  assert.equal(f.dispatches.length, 2);
});

test("activity reported in the inventory blocks release even when its task list is already empty", async t => {
  const { f, id, review } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  f.hooks.commands = worker => worker === review.thread ? 1 : 0;
  await assert.rejects(f.api.close("parent", id), /call .* worker .*Unsettled background commands.*task details unavailable/);
  assert.equal(current(f, id).closed, undefined);
  delete f.hooks.commands;
  assert.equal((await f.api.close("parent", id)).checkoutReleased, true);
});

test("advance requires the current saved acceptance and its exact terminal live call", async t => {
  const { f, id, review } = await reviewed(t);
  const { run } = review.h;
  const latest = current(f, id).latest!;
  for (const change of [
    { call: "fixture-substitute-call" },
    { phase: "Apply" },
    { child: "thr_fixture_substitute" },
    { attempt: "fixture-substitute-attempt" },
    { acceptanceId: "fixture-mismatched-acceptance" },
  ]) {
    f.store.update(current(f, id), row => { row.latest = { ...latest, ...change }; });
    const result = await f.reload().advance("parent", run.id);
    assert.match(result.submissionDiagnostic!, /No saved phase outcome/);
    assert.equal(f.dispatches.length, 1);
  }
  f.store.update(current(f, id), row => {
    row.latest = latest;
    row.acceptances = row.acceptances!.map(entry => ({ ...entry, superseded: true }));
  });
  const held = await f.reload().advance("parent", run.id);
  assert.match(held.submissionDiagnostic!, /No saved phase outcome/);
  assert.equal(f.dispatches.length, 1);
  assert.equal(held.checkoutReleased, false);
  assert.equal(current(f, id).boundRunId, run.id);
});

test("advance refuses an acceptance from a different latest attempt", async t => {
  const { f, id, review } = await reviewed(t);
  f.store.update(current(f, id), row => {
    row.latest!.attempt = "fixture-conflicting-latest-attempt";
  });

  await Promise.allSettled([f.api.advance("parent", review.h.run.id)]);
  assert.equal(f.dispatches.length, 1, "Conflicting acceptance must prevent successor dispatch");
  assert.equal(current(f, id).boundRunId, review.h.run.id);
});

test("advance refuses an acceptance superseded while proving settlement", async t => {
  const { f, id, review } = await reviewed(t);
  f.hooks.workerMetadata = () => {
    delete f.hooks.workerMetadata;
    f.store.update(current(f, id), row => {
      row.acceptances = row.acceptances!.map(entry => ({ ...entry, superseded: true }));
    });
  };

  await Promise.allSettled([f.api.advance("parent", review.h.run.id)]);
  assert.equal(current(f, id).acceptances?.at(-1)?.superseded, true);
  assert.equal(f.dispatches.length, 1, "Superseded acceptance must prevent successor dispatch");
  assert.equal(current(f, id).boundRunId, review.h.run.id);
});

for (const { state, initiallyArchived, switchTo } of [
  { state: "stays live", initiallyArchived: false },
  { state: "stays archived", initiallyArchived: true },
  { state: "switches from archived to live", initiallyArchived: true, switchTo: false },
  { state: "switches from live to archived", initiallyArchived: false, switchTo: true },
]) {
  test("close holds the checkout for a conflicting earlier worker when it " + state, async t => {
    const { f, id, review } = await reviewed(t);
    const { run, calls: [call] } = review.h;
    const earlier = "thr_fixture_prior_worker";
    const worker = { callId: call.id, runId: run.id, archived: initiallyArchived, hidden: true };
    const before = current(f, id);
    assert.equal(call.childThreadId, review.thread);
    assert.ok(!before.writerEvidence.grants.some(grant => grant.child === earlier));
    f.workers.set(earlier, worker);
    f.hooks.lifecycle = thread => thread === earlier
      ? lifecycleEvents(thread, "spawn", "failed") : undefined;

    let switched = false;
    f.hooks.page = ({ archived, listed, offset, limit }) => {
      const page = listed.slice(offset, offset + limit);
      // Capture the empty tail of the live or mixed inventory before changing archive state.
      if (switchTo !== undefined && !switched && archived !== true && offset > 0 && !page.length) {
        assert.equal(offset, listed.length);
        assert.equal(listed.some(({ id }: { id: string }) => id === earlier),
          archived === undefined || !initiallyArchived);
        worker.archived = switchTo;
        switched = true;
      }
      return page;
    };

    const [close] = await Promise.allSettled([f.api.close("parent", id)]);
    const reloaded = f.reload();
    const status = await reloaded.status("parent", id);
    const [conflictingStart] = await Promise.allSettled([reloaded.start("sibling", request)]);
    assert.equal(switched, switchTo !== undefined);
    assert.deepEqual({
      close: close.status,
      state: status?.state,
      checkoutReleased: status?.checkoutReleased,
      conflictingStart: conflictingStart.status,
    }, {
      close: "rejected", state: "completed", checkoutReleased: false, conflictingStart: "rejected",
    });
    assert.equal(conflictingStart.status, "rejected");
    assert.match(conflictingStart.reason.message, new RegExp("Checkout .* is claimed by " + id));
    assert.deepEqual(current(f, id), before);
    assert.equal(close.status, "rejected");
    assert.match(close.reason.message, new RegExp(
      "Missing or conflicting BB identity for worker " + earlier + " in Loop run " + run.id));
  });
}

test("overlapping advances dispatch one Apply when the settled Review worker retires during discovery", async t => {
  const { f, id, review } = await reviewed(t);
  const run = review.h.run.id;
  let release!: () => void;
  const barrier = new Promise<void>(resolve => { release = resolve; });
  let captured = 0;
  f.hooks.page = async ({ archived, listed, offset, limit }) => {
    const page = listed.slice(offset, offset + limit);
    if (archived !== true && offset === 1 && !page.length && captured < 2) {
      assert.equal(listed[0].id, review.thread);
      assert.equal(listed[0].archivedAt, null);
      if (++captured === 2) {
        f.workers.get(review.thread)!.archived = true;
        release();
      }
      await barrier;
    }
    return page;
  };
  const reloaded = f.reload();
  const pair = await Promise.all([
    f.api.advance("parent", run).finally(release), reloaded.advance("parent", run).finally(release),
  ]);
  assert.equal(captured, 2);
  for (const result of pair) {
    assert.equal(result.checkoutReleased, false);
    assert.equal(result.handoff, id);
  }
  assert.equal((await reloaded.status("parent", id))?.checkoutReleased, false);
  await assert.rejects(reloaded.start("sibling", request), new RegExp("Checkout .* is claimed by " + id));
  assert.deepEqual({
    dispatched: f.dispatches.map(({ entry }) => entry),
    blockers: pair.flatMap(result => result.settlement ?? []),
  }, { dispatched: ["review", "apply"], blockers: [] });
  assert.equal(current(f, id).args.entry, "apply");
});

test("close retains the claim when project worker coverage cannot be proven", async t => {
  for (const { fault, diagnostic } of [
    { fault: "short page with a nonempty tail", diagnostic: /more threads follow offset 1/ },
    { fault: "conflicting membership witness", diagnostic: /membership witness differs from paged discovery/ },
    { fault: "unsupported server version", diagnostic: /effective thread list limit is unknown.*Detected BB server version "0.51.0"/ },
    { fault: "missing recorded worker", diagnostic: /BB worker inventory omits worker/ },
    { fault: "unattributed same-owner worker", diagnostic: /Missing or conflicting BB identity.*thr_fixture_unattributed/ },
  ]) {
    await t.test(fault, async t => {
      const { f, id, review } = await reviewed(t);
      const before = current(f, id);
      const addWorker = (name: string, archived = true) => f.workers.set(name, {
        runId: review.h.run.id, callId: review.h.calls[0].id, hidden: true, archived,
      });
      switch (fault) {
        case "short page with a nonempty tail":
          addWorker("thr_fixture_later_page");
          f.hooks.page = ({ archived, listed, limit, offset }) => {
            assert.equal(archived, undefined);
            return offset === 0 ? listed.slice(0, 1) : listed.slice(offset, offset + limit);
          };
          break;
        case "conflicting membership witness": {
          for (let index = 0; index < 201; index++)
            addWorker("thr_fixture_page_worker_" + index, index % 2 === 0);
          f.hooks.page = ({ archived, listed, limit, offset }) => {
            assert.equal(archived, undefined);
            const page = listed.slice(offset, offset + limit);
            if (limit === 203 && offset === 0) page[0] = { ...page[0], id: "thr_fixture_boundary_shift" };
            return page;
          };
          break;
        }
        case "unsupported server version":
          f.hooks.version = () => "0.51.0";
          break;
        case "missing recorded worker":
          f.workers.delete(review.thread);
          break;
        case "unattributed same-owner worker":
          addWorker("thr_fixture_unattributed");
          f.hooks.listed = worker => worker === "thr_fixture_unattributed" ? { queuedWork: "queued" } : {};
          break;
      }

      await assert.rejects(f.api.close("parent", id), diagnostic);
      const reloaded = f.reload();
      assert.equal((await reloaded.status("parent", id))?.checkoutReleased, false);
      await assert.rejects(reloaded.start("sibling", request), new RegExp("Checkout .* is claimed by " + id));
      assert.deepEqual(current(f, id), before);
      assert.equal(f.dispatches.length, 1);
    });
  }
});

test("competing advances across coordinator instances dispatch one successor", async t => {
  const { f, id, review } = await reviewed(t);
  const { id: runId } = review.h.run;
  let launched!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { launched = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let launches = 0;
  f.hooks.beforeSpawn = async () => {
    launches++;
    if (launches === 1) {
      launched();
      await gate;
    }
  };
  const first = f.api.advance("parent", runId);
  try {
    await Promise.race([entered, first]);
    assert.equal(launches, 1);
    assert.equal((await f.reload().advance("parent", runId)).handoff, id);
    assert.equal(launches, 1);
  } finally {
    release();
    await first;
  }
  await f.reload().advance("parent", runId);
  assert.equal(current(f, id).args.entry, "apply");
  assert.equal(f.dispatches.length, 2);
});

test("workspace drift after Review refuses advance and separately refuses Apply clearance after dispatch", async t => {
  const { f, id, review } = await reviewed(t);
  const before = f.snapshots.value;
  const changed = { ...before, full: "changed-implementation", implementation: "changed-code" };
  f.snapshots.value = changed;
  await assert.rejects(f.api.advance("parent", review.h.run.id), /Inputs changed after the accepted phase/);
  assert.equal(f.dispatches.length, 1);
  f.snapshots.value = before;
  const apply = await advanceTo(f, id, "apply");
  const h = f.publish(id, "Apply");
  const grants = current(f, id).writerEvidence.grants;
  f.snapshots.value = changed;
  await assert.rejects(phaseCall(f, h.calls[0].childThreadId!, {
    action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply",
  }), /Reviewed inputs changed/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, grants);
});

test("Linux process coverage failure blocks clearance and keeps the checkout held until an explicit close", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const { calls: [call] } = f.publish(id, "Review");
  const blocker = "Linux process coverage incomplete: pid=123456 operation=fd-link code=EACCES fd=3";
  const diagnostic = new RegExp(blocker);
  const blockCoverage = () => {
    f.hooks.detached = () => { throw new Error(blocker); };
  };
  blockCoverage();
  await assert.rejects(phaseCall(f, call.childThreadId!, {
    action: "begin", handoff: id, attempt: current(f, id).args.attempt, phase: "Review",
  }), diagnostic);
  assert.equal(current(f, id).clearance, undefined);
  assert.equal((await f.api.status("parent", id))?.checkoutReleased, false);

  delete f.hooks.detached;
  await runPhase(f, id, accepted);
  blockCoverage();
  await assert.rejects(f.api.close("parent", id), diagnostic);
  const held = await f.api.status("parent", id);
  assert.match(held!.settlement!, diagnostic);
  assert.equal(held!.checkoutReleased, false);
  assert.equal(f.dispatches.length, 1);

  delete f.hooks.detached;
  assert.equal((await f.api.close("parent", id)).checkoutReleased, true);
});

test("Apply refuses begin when inputs drift during the host writability check", async t => {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  f.hooks.writable = () => {
    f.snapshots.value = { ...f.snapshots.value, full: "changed-while-checking-writability", implementation: "changed-code" };
    return true;
  };

  const [begin] = await Promise.allSettled([phaseCall(f, call.childThreadId!, {
    action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply",
  })]);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);
  assert.equal(current(f, id).clearance, undefined);
  assert.equal(begin.status, "rejected");
});

test("a second BB request on the current worker refuses writer clearance", async t => {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  const worker = call.childThreadId!;
  f.hooks.events = id => id === worker ? lifecycleEvents(worker, "retry", "failed") : [];
  await assert.rejects(phaseCall(f, worker, input), /exact accepted BB spawn turn/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);

  delete f.hooks.events;
  await assert.rejects(phaseCall({ ...f, api: f.reload() }, worker, input), /conflicting BB dispatch evidence/i);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);
});

test("an earlier worker on an unknown call refuses writer clearance", async t => {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { run, calls: [call] } = f.publish(id, "Apply");
  const earlier = "thr_fixture_prior_worker";
  f.workers.set(earlier, { callId: "fixture-earlier-call", runId: run.id });
  f.hooks.listed = worker => worker === earlier ? { status: "running" } : {};
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };

  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing or conflicting BB identity.*thr_fixture_prior_worker/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);

  f.workers.delete(earlier);
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

for (const omission of ["the initial inventory", "every metadata batch"]) {
  test("Loop refuses Apply when the earlier worker's metadata is omitted from " + omission, async t => {
    const { f, id } = await reviewed(t);
    const apply = await advanceTo(f, id, "apply");
    const { run, calls: [call] } = f.publish(id, "Apply");
    const earlier = "thr_fixture_prior_worker";
    const child = call.childThreadId!;
    assert.equal(f.dispatches.length, 2);
    f.workers.set(earlier, { callId: "fixture-earlier-call", runId: run.id });
    const metadata: string[] = [];
    f.hooks.workerMetadata = (threadIds: string[]) => {
      assert.ok(threadIds.includes(earlier));
      const omit = metadata.length === 0 || omission === "every metadata batch";
      metadata.push(omit ? "omitted" : "returned");
      return omit ? [earlier] : [];
    };
    const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };

    const [begin] = await Promise.allSettled([phaseCall(f, child, input)]);
    const reloaded = f.reload();
    const status = await reloaded.status("parent", id);
    const saved = current(f, id);
    assert.equal(metadata[0], "omitted");
    t.diagnostic("Metadata for " + earlier + " in successive requests: " + metadata.join(", "));
    assert.equal(status?.checkoutReleased, false);
    await assert.rejects(reloaded.start("sibling", request), new RegExp("Checkout .* is claimed by " + id));
    assert.deepEqual({
      begin: begin.status,
      grants: saved.writerEvidence.grants,
      clearance: saved.clearance && { call: saved.clearance.call, child: saved.clearance.child, phase: saved.clearance.phase },
    }, { begin: "rejected", grants: apply.writerEvidence.grants, clearance: undefined });
    assert.equal(begin.status, "rejected");
    assert.match(begin.reason.message, new RegExp(earlier));
    const refusal = saved.beginRefusal;
    assert.ok(refusal);
    assert.deepEqual(status?.beginRefusal, refusal);
    assert.deepEqual(
      { attempt: refusal.attempt, phase: refusal.phase, call: refusal.call, worker: refusal.worker, error: refusal.error },
      { attempt: apply.args.attempt, phase: "Apply", call: call.id, worker: child, error: begin.reason.message },
    );
    t.diagnostic("Saved begin refusal: " + refusal.error);
  });
}

test("Loop refuses conflicting attribution and requires the live caller in the inventory", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const child = call.childThreadId!;
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  const cases: { rewrite: NonNullable<typeof f.hooks.metadataRows>; diagnostic: RegExp }[] = [
    { rewrite: rows => [...rows, rows[0]], diagnostic: /Conflicting BB metadata inventory/ },
    { rewrite: rows => [...rows, { ...rows[0], threadId: "thr_fixture_unrequested" }],
      diagnostic: /Conflicting BB metadata inventory for worker thr_fixture_unrequested/ },
    { rewrite: rows => rows.map(row => row.threadId === review.thread
      ? { ...row, metadata: { ...row.metadata, callId: call.id } } : row),
      diagnostic: /Missing or conflicting BB identity/ },
    { rewrite: rows => rows.map(row => row.threadId === review.thread
      ? { ...row, metadata: { ...row.metadata, ownerThreadId: "thr_fixture_other_owner" } } : row),
      diagnostic: /Missing or conflicting .* identity for/ },
    { rewrite: rows => rows.map(row => row.threadId === child
      ? { ...row, metadata: { ...row.metadata, callId: "fixture-other-call" } } : row),
      diagnostic: /Missing or conflicting BB identity/ },
  ];
  for (const { rewrite, diagnostic } of cases) {
    let batches = 0;
    f.hooks.metadataRows = rows => {
      batches++;
      return rewrite(rows);
    };
    await assert.rejects(phaseCall(f, child, input), diagnostic);
    assert.equal(batches, 1, "The initial inventory check must refuse before predecessor settlement");
    const saved = current(f, id);
    assert.equal(saved.clearance, undefined);
    assert.deepEqual(saved.writerEvidence.grants, apply.writerEvidence.grants);
  }
  delete f.hooks.metadataRows;
  f.hooks.page = ({ listed, offset, limit }) => listed.filter((worker: { id: string }) => worker.id !== child).slice(offset, offset + limit);
  await assert.rejects(phaseCall(f, child, input), /BB worker inventory omits worker/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);
});

test("Apply saves one grant with a settled predecessor and sparse metadata for another owner's worker", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { run, calls: [call] } = f.publish(id, "Apply");
  const child = call.childThreadId!;
  const unrelated = "thr_fixture_unrelated_worker";
  f.workers.set(unrelated, { callId: "fixture-unrelated-call", runId: "fixture-unrelated-run", hidden: true });
  f.hooks.listed = worker => worker === unrelated ? { lifecycleOwnerThreadId: "thr_fixture_other_owner" } : {};
  f.hooks.workerMetadata = threadIds => {
    assert.ok(threadIds.includes(review.thread));
    assert.ok(threadIds.includes(unrelated));
    return [unrelated];
  };
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };

  assert.ok("clearance" in await phaseCall(f, child, input));
  // The attached caller corroborates an omitted batch entry through an exact BB lookup.
  f.hooks.workerMetadata = () => [unrelated, child];
  assert.ok("clearance" in await phaseCall(f, child, input));
  assert.deepEqual(current(f, id).writerEvidence.grants, [...apply.writerEvidence.grants, {
    run: run.id, attempt: apply.args.attempt, call: call.id, child, phase: "Apply",
  }]);
});

test("a dispatched successor requires its exact settled BB predecessor before clearance", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  const worker = review.thread;
  const saved = current(f, id);
  const predecessor = saved.executions!.find(e => e.id === apply.predecessor)!;
  f.store.update(saved, row => { delete row.executions!.find(e => e.id === predecessor.id)!.completion; });
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing exact terminal dispatch/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);
  f.store.update(current(f, id), row => {
    row.executions!.find(e => e.id === predecessor.id)!.completion = predecessor.completion;
  });
  f.hooks.listed = id => id === worker ? { status: "active", runtime: { displayStatus: "active" } } : {};
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /is not settled/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);

  delete f.hooks.listed;
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

test("ordinary Verify refuses implementation drift after its successor is dispatched", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  const verify = await advanceTo(f, id, "verify");
  const { calls: [call] } = f.publish(id, "Verify");
  const input = { action: "begin", handoff: id, attempt: verify.args.attempt, phase: "Verify" };
  const before = f.snapshots.value;
  f.snapshots.value = { ...before, full: "changed-implementation", implementation: "changed-code" };
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Inputs changed after the accepted phase/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, verify.writerEvidence.grants);

  f.snapshots.value = before;
  const saved = current(f, id);
  f.store.update(saved, row => {
    row.acceptances = row.acceptances?.map(entry =>
      entry.phase === "Apply" ? { ...entry, run: "unrelated-fixture-run" } : entry);
  });
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing or conflicting .* identity for/);
  f.store.update(current(f, id), row => {
    row.acceptances = saved.acceptances?.filter(entry => entry.phase !== "Apply");
  });
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing exact predecessor acceptance/);
  assert.equal(current(f, id).clearance, undefined);
  f.store.update(current(f, id), row => { row.acceptances = saved.acceptances; });
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

test("Verify and Archive clearance identify the run and worker for each accepted outcome", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  const apply = await runPhase(f, id, accepted);
  for (const stage of ["Verify", "Archive"] as const) {
    const attempt = await advanceTo(f, id, stage.toLowerCase());
    const { calls: [call] } = f.publish(id, stage);
    const clearance = await phaseCall(f, call.childThreadId!, {
      action: "begin", handoff: id, attempt: attempt.args.attempt, phase: stage,
    });
    assert.ok("clearance" in clearance && clearance.clearance);
    const evidence = clearance.accepted.find(entry => entry.phase === "Apply");
    assert.deepEqual(evidence && { run: evidence.run, child: evidence.child, call: evidence.call },
      { run: apply.h.run.id, child: apply.thread, call: apply.h.calls[0].id });
    if (stage === "Verify") {
      const input = { handoff: id, attempt: attempt.args.attempt, phase: stage };
      await phaseCall(f, call.childThreadId!, { ...input, action: "opened" });
      await phaseCall(f, call.childThreadId!, { ...input, action: "result", result: accepted });
      call.status = "succeeded";
    }
  }
});

for (const recover of [false, true]) {
  test("owner-authorized Revise can begin after plan edits" + (recover ? " and reservation recovery" : ""), async t => {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    const review = current(f, id);
    const { calls: [call] } = f.publish(id, "Review");
    const input = { handoff: id, attempt: review.args.attempt, phase: "Review" };
    await phaseCall(f, call.childThreadId!, { ...input, action: "begin" });
    await phaseCall(f, call.childThreadId!, {
      ...input, action: "result", result: { ...accepted, destination: "escalate" },
      decision: { kind: "scope", planRevision: true, question: "Revise the plan?",
        evidence: "Acceptance criteria changed", consequence: "Review the revised plan independently" },
    });
    call.status = "succeeded";
    await f.api.answer("parent", id, review.args.attempt, current(f, id).decision!.id, "Revise.", "human");
    f.snapshots.value = { ...f.snapshots.value, full: "changed-plan", plan: "revised", meaning: "revised" };
    if (recover) f.hooks.environment = () => current(f, id).predecessor ? { status: "provisioning" } : {};
    const scope = { operation: "revise" as const, decisions: [current(f, id).decision!.id], attempt: review.args.attempt };
    const reservation = await f.api.resume("parent", review.boundRunId!, false, scope);
    if (recover) {
      assert.equal(reservation.state, "reserved");
      assert.equal(f.dispatches.length, 1);
      f.expireLease(id);
      delete f.hooks.environment;
      assert.equal((await f.reload().resume("parent", reservation.runId, false, { ...scope, attempt: reservation.attempt })).runId, reservation.runId);
      assert.equal(f.dispatches.length, 2);
    }

    const revise = current(f, id);
    assert.equal(revise.args.entry, "revise");
    const worker = f.publish(id, "Revise").calls[0].childThreadId!;
    const begin = { handoff: id, attempt: revise.args.attempt, phase: "Revise", action: "begin" };
    assert.ok("clearance" in await phaseCall(f, worker, begin));
    assert.ok("clearance" in await phaseCall(f, worker, begin));
    f.snapshots.value = { ...f.snapshots.value, full: "worker-edited-plan", plan: "worker-edited", meaning: "worker-edited" };
    await assert.rejects(phaseCall(f, worker, begin), /Inputs changed after clearance/);
  });
}

test("an interrupted writer with a recorded grant remains untrusted through reload and Review", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  const apply = await runPhase(f, id);
  apply.h.calls[0].status = "failed";
  const before = f.snapshots.value;
  f.snapshots.value = { ...before, full: "partial-work", implementation: "partial-code" };

  await f.reload().resume("parent", id);
  const resumed = current(f, id);
  assert.equal(resumed.args.entry, "review");
  assert.equal(resumed.applied, undefined);
  assert.equal(resumed.interrupted?.call, apply.h.calls[0].id);
  assert.equal(resumed.interrupted?.worker, apply.thread);
  assert.equal(resumed.interrupted?.trusted?.full, before.full);
  assert.equal(resumed.interrupted?.grant?.call, apply.h.calls[0].id);
  assert.deepEqual(resumed.args.interrupted, resumed.interrupted);

  await runPhase(f, id, accepted);
  assert.equal(current(f, id).interrupted?.call, apply.h.calls[0].id);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  assert.equal(current(f, id).interrupted, undefined);
  assert.equal(current(f, id).applied?.full, "partial-work");
});

test("an interrupted Revise requires explicit adoption of the inspected inputs", async t => {
  for (const control of ["adopt", "restore", "changed before action", "changed before resume"] as const)
    await t.test(control, async t => {
      const f = harness(t);
      const { handoff } = (await f.api.start("parent", request))!;
      await runPhase(f, handoff, { ...accepted, destination: "iterate",
        findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] });
      await advanceTo(f, handoff, "revise");
      const { h } = await runPhase(f, handoff);
      const trusted = f.snapshots.value;
      const candidate = { ...trusted, implementation: "partial implementation", full: "fixture-inspected" };
      const moved = { ...candidate, implementation: "more partial work", full: "fixture-moved" };
      f.snapshots.value = candidate;
      h.calls[0].status = "failed";
      await assert.rejects(f.api.resume("parent", handoff), /pending|adopt/i);
      const held = (await f.reload().status("parent", handoff))!;
      const decision = held.decision!.id;
      const command = loopCommand(f.reload());
      const answer = (args: string[], threadId = "parent") => command(
        ["answer", handoff, held.attempt, decision, ...args, "--json"], { threadId } as never);
      assert.equal((await answer(["--answer", "Reject the edits"])).exitCode, 1);
      assert.equal((await answer(["--adopt", candidate.full], "another-parent")).exitCode, 1);
      assert.equal(held.interruptedBaseline?.candidateFingerprint, candidate.full);
      if (control === "changed before action") f.snapshots.value = moved;
      if (control === "restore") {
        f.snapshots.value = trusted;
      } else {
        assert.equal((await answer(["--adopt", candidate.full, "--answer", "Use the inspected edits"])).exitCode,
          control === "changed before action" ? 1 : 0);
        if (control === "changed before resume") f.snapshots.value = moved;
      }
      if (control.startsWith("changed")) {
        await assert.rejects(f.reload().resume("parent", handoff), /adopt|fingerprint/i);
        assert.equal(f.dispatches.length, 2);
        const inspected = await f.reload().status("parent", handoff);
        assert.equal(inspected?.interruptedBaseline?.candidateFingerprint, moved.full);
        assert.equal((await answer(["--adopt", moved.full])).exitCode, 0);
        await f.reload().resume("parent", handoff);
        await runPhase(f, handoff);
        assert.equal(current(f, handoff).interrupted?.before?.full, moved.full);
      } else {
        await f.reload().resume("parent", handoff);
        await runPhase(f, handoff);
        const resumed = current(f, handoff);
        assert.equal(resumed.args.entry, "review");
        assert.equal(resumed.interrupted?.trusted?.full, trusted.full);
        assert.equal(resumed.interrupted?.before?.full, control === "restore" ? trusted.full : candidate.full);
      }
    });
});

test("exact owner status shows the interrupted Revise hold after an answered plan revision", async t => {
  const f = harness(t);
  const { handoff, attempt, runId } = (await f.api.start("parent", request))!;
  const review = await runPhase(f, handoff);
  await phaseCall(f, review.thread, {
    handoff, attempt, phase: "Review", action: "result",
    result: { ...accepted, destination: "escalate" },
    decision: { kind: "scope", planRevision: true, question: "Revise the plan?",
      evidence: "Acceptance criteria changed", consequence: "Review the revised plan independently" },
  });
  review.h.calls[0].status = "succeeded";
  await f.api.answer("parent", handoff, attempt, current(f, handoff).decision!.id, "Revise the plan.", "human");
  const answered = current(f, handoff).decision!;
  await f.api.resume("parent", runId, false, { attempt, decisions: [answered.id], operation: "revise" });
  const revise = await runPhase(f, handoff);
  assert.equal(revise.stage, "Revise");
  const candidate = { ...f.snapshots.value, implementation: "partial implementation", full: "fixture-inspected" };
  f.snapshots.value = candidate;
  revise.h.calls[0].status = "failed";
  await assert.rejects(f.api.resume("parent", handoff), /pending baseline/i);

  const reloaded = f.reload();
  const status = (await reloaded.status("parent", revise.h.run.id))!;
  const saved = current(f, handoff);
  const hold = saved.interrupted?.hold;
  assert.ok(hold?.question && hold.evidence && hold.consequence);
  assert.equal(status.attempt, revise.r.args.attempt);
  assert.deepEqual(status.interruptedBaseline, {
    decisionId: hold.id, candidateFingerprint: candidate.full, adoptedFingerprint: undefined,
  });
  assert.deepEqual(status.decision, hold);
  assert.deepEqual(saved.decision, answered);
  assert.equal(saved.answers?.find(answer => answer.id === answered.id)?.answer, "Revise the plan.");
  assert.deepEqual((await reloaded.status("parent", runId))?.decision, answered);
  await assert.rejects(reloaded.resume("parent", handoff), /adopt/i);
  assert.equal(f.dispatches.length, 2);
});

test("an ungranted Revise uses only a matching Review iterate checkpoint", async t => {
  for (const match of [true, false]) await t.test(match ? "matching" : "changed", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    await runPhase(f, handoff, { ...accepted, destination: "iterate",
      findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] });
    await advanceTo(f, handoff, "revise");
    f.publish(handoff, "Revise").calls[0].status = "failed";
    const checkpoint = f.snapshots.value;
    if (!match) f.snapshots.value = { ...checkpoint, full: "fixture-unproved" };
    if (!match) {
      await assert.rejects(f.reload().resume("parent", handoff), /pending|adopt/i);
      assert.equal(f.dispatches.length, 2);
      f.snapshots.value = checkpoint;
    }
    await f.reload().resume("parent", handoff);
    await runPhase(f, handoff);
    const resumed = current(f, handoff);
    assert.equal(resumed.args.entry, "review");
    assert.equal(resumed.decision, undefined);
    assert.equal(resumed.interrupted?.trusted?.full, f.snapshots.value.full);
  });
});

test("a second ungranted Revise uses its own Review iterate checkpoint", async t => {
  for (const change of ["matching", "plan", "implementation"] as const) await t.test(change, async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    const iterate = { ...accepted, destination: "iterate",
      findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] };
    await runPhase(f, handoff, iterate);
    await advanceTo(f, handoff, "revise");
    f.publish(handoff, "Revise").calls[0].status = "failed";
    await f.reload().resume("parent", handoff);
    const previous = current(f, handoff).interrupted;
    assert.ok(previous && !previous.hold);

    const older = f.snapshots.value;
    const checkpoint = { ...older, full: "fixture-second-review", plan: "fixture-second-plan" };
    f.snapshots.value = checkpoint;
    await runPhase(f, handoff, iterate);
    const second = await advanceTo(f, handoff, "revise");
    f.publish(handoff, "Revise").calls[0].status = "failed";
    if (change !== "matching") {
      f.snapshots.value = change === "plan"
        ? { ...checkpoint, full: "fixture-unreviewed-plan", plan: "fixture-unreviewed-plan" }
        : { ...checkpoint, full: "fixture-unreviewed-code", implementation: "fixture-unreviewed-code" };
      await assert.rejects(f.reload().resume("parent", handoff), /pending baseline/i);
      const saved = current(f, handoff);
      assert.equal(saved.args.attempt, second.args.attempt);
      assert.equal(saved.interrupted?.call, currentExecution(second)?.call);
      assert.ok(saved.interrupted?.hold);
      await assert.rejects(f.reload().resume("parent", handoff), /adopt/i);
      f.snapshots.value = older;
      await assert.rejects(f.reload().resume("parent", handoff), /adopt/i);
      assert.equal(current(f, handoff).interrupted?.hold?.id, saved.interrupted.hold.id);
      assert.equal(f.dispatches.length, 4);
      f.snapshots.value = checkpoint;
    }
    await f.reload().resume("parent", handoff);
    await runPhase(f, handoff);
    const saved = current(f, handoff);
    assert.equal(saved.interrupted?.hold, undefined);
    assert.equal(saved.interrupted?.before?.full, checkpoint.full);
    assert.equal(saved.clearance?.before.full, checkpoint.full);
    assert.equal(f.dispatches.length, 5);
  });
});

test("first clearance requires the adopted baseline after resume reserves the Review", async t => {
  for (const move of [true, false]) await t.test(move ? "inputs moved before spawn" : "inputs matched", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    await runPhase(f, handoff, { ...accepted, destination: "iterate",
      findings: [{ location: "proposal.md", evidence: "Missing input", expected: "Record the input" }] });
    await advanceTo(f, handoff, "revise");
    const revise = await runPhase(f, handoff);
    const original = f.snapshots.value;
    const adopted = { ...original, implementation: "partial implementation", full: "fixture-adopted" };
    const changed = { ...adopted, implementation: "different implementation", full: "fixture-changed" };
    f.snapshots.value = adopted;
    revise.h.calls[0].status = "failed";
    await assert.rejects(f.api.resume("parent", handoff), /pending baseline/i);
    const held = (await f.api.status("parent", handoff))!;
    const decision = held.interruptedBaseline!.decisionId;
    await f.api.adopt("parent", handoff, held.attempt, decision, adopted.full);
    f.hooks.beforeSpawn = () => { if (move) f.snapshots.value = changed; };
    const resumed = await f.reload().resume("parent", handoff);
    delete f.hooks.beforeSpawn;
    const review = f.publish(handoff, "Review");
    const begin = () => phaseCall(f, review.calls[0].childThreadId, {
      action: "begin", handoff, attempt: resumed.attempt, phase: "Review",
    });
    if (!move) {
      assert.ok("clearance" in await begin());
      assert.equal(current(f, handoff).interrupted?.hold, undefined);
      assert.equal(current(f, handoff).clearance?.before.full, adopted.full);
      return;
    }
    await assert.rejects(begin(), /interrupted baseline.*changed|inputs.*adopt/i);
    const refused = current(f, handoff);
    assert.equal(refused.clearance, undefined);
    assert.equal(refused.writerEvidence.grants.length, 2);
    review.calls[0].status = "failed";
    const inspection = (await f.reload().status("parent", review.run.id))!;
    assert.deepEqual(inspection.interruptedBaseline, {
      decisionId: decision, candidateFingerprint: changed.full, adoptedFingerprint: adopted.full,
    });
    await assert.rejects(f.api.answer("parent", handoff, resumed.attempt, decision, "Accept the edits", "human"), /stale/i);
    await assert.rejects(f.api.resume("parent", handoff), /adopt|fingerprint/i);
    assert.equal(f.dispatches.length, 3);
    await f.api.adopt("parent", handoff, resumed.attempt, decision, changed.full);
    await f.reload().resume("parent", handoff);
    await runPhase(f, handoff);
    const cleared = current(f, handoff);
    assert.equal(cleared.interrupted?.hold, undefined);
    assert.equal(cleared.interrupted?.trusted?.full, original.full);
    assert.equal(cleared.interrupted?.before?.full, changed.full);
    assert.equal(cleared.clearance?.before.full, changed.full);
  });
});

test("queued clearance tolerates only concurrent matching dispatch evidence", async t => {
  const controls = ["matching", "different request", "different turn", "different start", "terminal", "uncontended"] as const;
  for (const control of controls) await t.test(control, async t => {
    const f = harness(t);
    f.hooks.lifecycle = () => [];
    f.hooks.queue = worker => {
      const spawned = f.workers.get(worker)!;
      return [{ id: "fixture-queue", threadId: worker, originPluginId: f.bb.pluginId,
        payload: { kind: "inline" }, ...spawned.execution,
        content: [{ type: "text", text: spawned.prompt, mentions: [] }] }];
    };
    const { handoff, attempt, runId } = (await f.api.start("parent", request))!;
    const queued = currentExecution(current(f, handoff))!;
    assert.equal(queued.attachment?.queueId, "fixture-queue");
    assert.equal(queued.dispatch, undefined);
    delete f.hooks.lifecycle;
    delete f.hooks.queue;
    const { calls: [call] } = f.publish(handoff, "Review");
    const inspect = async () => (await f.reload().status("parent", runId))!;
    if (control === "matching") {
      f.hooks.review = async () => {
        assert.equal((await inspect()).execution.startedAt, 2);
        const observed = current(f, handoff);
        assert.deepEqual(currentExecution(observed)?.dispatch, {
          requestId: "spawn", turnId: "spawn-turn", startedAt: 2, providerSession: call.childThreadId + "-session",
        });
        assert.equal(observed.writerEvidence.grants.length, 0);
        return { findings: [], requirements: [] };
      };
    } else if (control !== "uncontended") {
      let reads = 0;
      f.hooks.snapshot = async () => {
        if (++reads === 2) {
          if (control === "terminal") call.status = "succeeded";
          else f.hooks.rewriteEvents = ({ rows }) => {
            for (const row of rows) {
              if (control === "different request") {
                if (row.type === "client/turn/requested") Object.assign(row.data, { requestId: "fixture-conflicting-request" });
                if (row.type === "turn/input/accepted") Object.assign(row.data, { clientRequestId: "fixture-conflicting-request" });
              } else if (control === "different turn" && row.scope.kind === "turn") {
                Object.assign(row.scope, { turnId: "fixture-conflicting-turn" });
              } else if (control === "different start" && row.type === "turn/started") {
                row.createdAt = 3;
              }
            }
            return rows;
          };
          await inspect();
        }
        return f.snapshots.value;
      };
    }
    const begin = () => phaseCall(f, call.childThreadId, { action: "begin", handoff, attempt, phase: "Review" });
    const eligible = control === "matching" || control === "uncontended";
    if (eligible) {
      assert.ok("clearance" in await begin());
      const saved = current(f, handoff);
      assert.equal(saved.writerEvidence.grants.length, 1);
      assert.equal(saved.clearance?.call, call.id);
    } else {
      await assert.rejects(begin(), /evidence changed concurrently/i);
      const saved = current(f, handoff);
      assert.equal(saved.clearance, undefined);
      assert.equal(saved.writerEvidence.grants.length, 0);
      assert.equal(currentExecution(saved)?.dispatchObservation?.kind, control === "terminal" ? "observed" : "conflict");
      assert.equal(currentExecution(saved)?.completion?.kind, control === "terminal" ? "completed" : undefined);
    }
    assert.deepEqual(currentExecution(current(f, handoff))?.dispatch, {
      requestId: "spawn", turnId: "spawn-turn", startedAt: 2, providerSession: call.childThreadId + "-session",
    });
  });
});

test("missing command exit holds advance and the claim until the same operation has an exit", async t => {
  const { f, id, review } = await reviewed(t);
  const { thread } = review;
  const item = { id: "fixture-command", type: "commandExecution", command: "printf fixture", cwd: workspace.checkout };
  const start = { threadId: thread, seq: 1, id: "fixture-start", createdAt: 1,
    type: "item/started", scope: lifecycleEvents(thread)[1].scope,
    data: { providerThreadId: thread + "-session", item: { ...item, status: "pending" } } };
  let exit: number | undefined;
  f.hooks.events = worker => worker === thread ? [start, {
    ...start, seq: 2, id: "fixture-interrupted", type: "item/completed",
    data: { ...start.data, item: { ...item, status: "interrupted", exitCode: exit } },
  }] : [];
  const before = current(f, id);
  const held = await f.api.advance("parent", review.h.run.id);
  assert.match(held.settlement!, /Unsettled foreground operation: fixture-command/);
  assert.equal(held.checkoutReleased, false);
  assert.deepEqual(current(f, id), before);
  assert.equal(f.dispatches.length, 1);

  exit = 1;
  await advanceTo(f, id, "apply");
});

test("deletion finalization updates closed history without granting teardown proof", async t => {
  const { f, id, review } = await reviewed(t);
  await f.api.close("parent", id);
  const before = current(f, id);
  assert.equal(before.closed, true);
  await f.api.observeWorkerPurge({ threadId: review.thread, projectId: target.projectId });
  currentExecution(before)!.workerDeleted = true;
  assert.deepEqual(current(f, id), before);
});

test("advance and stale release after worker deletion require covering terminal evidence in both passes", async t => {
  for (const control of ["advance after missed deletion", "settled", "qualified purge", "purged during recheck",
    "pending teardown", "purged without proof", "unconfirmed terminal exit",
    "owner lookup unavailable", "live terminal", "late terminal", "live database thread", "unknown deletion",
    "unavailable registry", "recorded process", "detached process", "other worker"]) await t.test(control, async t => {
    const { f, id, review } = await reviewed(t);
    const advance = control === "advance after missed deletion";
    if (advance || control === "other worker") {
      await advanceTo(f, id, "apply");
      const { thread } = await runPhase(f, id, accepted);
      if (!advance) f.hooks.queue = worker => worker === thread ? [{ id: "fixture-queue" }] : [];
    }
    await f.api.status("parent", id);
    const serverData = mkdtempSync(join(tmpdir(), "loop-terminal-proof-"));
    const db = new Database(join(serverData, "bb.db"));
    t.after(() => { db.close(); rmSync(serverData, { recursive: true, force: true }); });
    db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, project_id TEXT, environment_id TEXT, deleted_at INTEGER, storage_deleted_at INTEGER);
      CREATE TABLE environments (id TEXT, host_id TEXT); CREATE TABLE hosts (id TEXT, destroyed_at INTEGER);
      CREATE TABLE terminal_sessions (id TEXT, thread_id TEXT, status TEXT, exit_code INTEGER)`);
    db.prepare("INSERT INTO environments VALUES (?, ?)").run(target.environmentId, target.hostId);
    db.prepare("INSERT INTO hosts VALUES (?, NULL)").run(target.hostId);
    if (control !== "purged without proof") db.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?)").run(
      review.thread, target.projectId, target.environmentId, control === "live database thread" ? null : Date.now(),
      control === "pending teardown" ? null : Date.now());
    const terminal = db.prepare("INSERT INTO terminal_sessions VALUES (?, ?, ?, ?)");
    if (control !== "purged without proof")
      terminal.run("fixture-closed", review.thread, "exited", control === "unconfirmed terminal exit" ? null : 0);
    terminal.run("fixture-unrelated", "thr_fixture_other", "running", null);
    Object.defineProperty(f.bb.server, "experimental_dataDir", { value: serverData });
    const missing = (code: string) => new experimental_BbHttpError({
      status: 404, code, message: "Thread not found", body: null,
    });
    f.hooks.thread = thread => {
      if (!advance && thread === "parent") {
        if (control === "owner lookup unavailable") throw new experimental_BbHttpError({
          status: 503, code: "service_unavailable", message: "Thread not found", body: null,
        });
        throw missing("thread_not_found");
      }
      if (thread === review.thread) throw missing(control === "unknown deletion" ? "not_found" : "thread_not_found");
    };
    f.hooks.page = ({ listed, offset, limit }) => listed.filter((worker: { id: string }) => worker.id !== review.thread)
      .slice(offset, offset + limit);
    f.hooks.terminalInventory = thread => {
      if (thread === review.thread) throw missing("thread_not_found");
      return { sessions: [] };
    };
    if (advance) {
      // The Review worker was deleted during downtime. No lifecycle event or exact Review inspection follows.
      f.api = f.reload();
      const selected = () => deliveryView(current(f, id), review.h.run.id)!.selected;
      const before = selected();
      assert.equal(before.workerDeleted, false);
      assert.equal(before.state, "completed");
      // Snapshot the whole delivery at every owner refresh. Exactly one refresh shows the deletion, and that write changed nothing else.
      const delivery = () => deliveryView(current(f, id))!;
      const snapshots = [delivery()];
      f.hooks.invalidate = tags => { if (tags.includes(ownerExecutionsTag("parent"))) snapshots.push(delivery()); };
      await advanceTo(f, id, "verify");
      delete f.hooks.invalidate;
      assert.deepEqual(selected(), { ...before, workerDeleted: true });
      const views = (d: ReturnType<typeof delivery>) => [d.current, d.selected, ...d.history].filter(e => e.runId === review.h.run.id);
      const deleted = (d: ReturnType<typeof delivery>) => views(d).some(e => e.workerDeleted);
      const flips = snapshots.flatMap((d, i) => i && deleted(d) && !deleted(snapshots[i - 1]) ? [i] : []);
      assert.equal(flips.length, 1);
      const previous = structuredClone(snapshots[flips[0] - 1]);
      for (const e of views(previous)) e.workerDeleted = true;
      assert.deepEqual(snapshots[flips[0]], previous);
      assert.equal(f.store.execution(review.h.run.id)!.attempt.deletionProof, undefined);
      assert.equal(f.dispatches.length, 3);
      return;
    }
    if (control === "live terminal") terminal.run("fixture-live", review.thread, "running", null);
    if (control === "late terminal") f.hooks.detached = () => {
      terminal.run("fixture-late", review.thread, "running", null);
      return [];
    };
    if (control === "unavailable registry") db.exec("DROP TABLE terminal_sessions");
    if (control === "recorded process") {
      f.store.update(current(f, id), row => {
        row.writerEvidence.grants.push({ run: review.h.run.id, attempt: row.args.attempt,
          phase: "Review", call: review.h.calls[0].id, child: review.thread, processes: [{ pid: 4321 }] });
      });
      f.hooks.processes = () => [4321];
    }
    if (control === "detached process") f.hooks.detached = () => [{ pid: 4321, command: "fixture writer", path: workspace.checkout }];
    const purge = async () => {
      assert.deepEqual(await f.api.observeWorkerPurge({ threadId: review.thread, projectId: target.projectId }), { action: "proceed" });
      const saved = f.store.execution(review.h.run.id)!.attempt;
      assert.equal(saved.workerDeleted, true);
      assert.equal(saved.deletionProof?.workerId, review.thread);
      db.prepare("DELETE FROM threads WHERE id=?").run(review.thread);
      db.prepare("DELETE FROM terminal_sessions WHERE thread_id=?").run(review.thread);
    };
    if (control === "qualified purge") await purge();
    if (control === "purged during recheck") f.hooks.detached = async () => { await purge(); return []; };
    if (["settled", "qualified purge", "purged during recheck"].includes(control)) {
      const next = await f.api.start("sibling", request);
      assert.equal(next?.automaticSteps[0]?.kind, "stale-release");
      assert.equal(current(f, id).closed, true);
      assert.equal(f.dispatches.length, 2);
    } else {
      const diagnostics: Record<string, RegExp> = {
        "pending teardown": /teardown/i,
        "purged without proof": /purge/i,
        "unconfirmed terminal exit": /Unsettled terminal command fixture-closed/,
        "owner lookup unavailable": /is claimed by/,
        "live terminal": /Unsettled terminal command fixture-live/,
        "late terminal": /Cannot recheck Loop run .*Unsettled terminal command fixture-late/,
        "live database thread": /deletion.*terminal registry/i,
        "unknown deletion": /Thread not found/,
        "unavailable registry": /no such table: terminal_sessions/,
        "recorded process": /Earlier process requires settlement.*pid:4321/,
        "detached process": /Detached process requires settlement/,
        "other worker": /queued work or retry/,
      };
      await assert.rejects(f.api.start("sibling", request), diagnostics[control]);
      assert.equal(current(f, id).closed, undefined);
      if (control === "pending teardown" || control === "unknown deletion")
        assert.equal(!!f.store.execution(review.h.run.id)!.attempt.workerDeleted, control === "pending teardown");
      assert.equal(f.dispatches.length, control === "other worker" ? 2 : 1);
    }
  });
});

test("explicit resume after Deny requires exact proof the command never ran", async t => {
  for (const control of ["denied", "missing approval", "wrong command", "wrong turn", "ambiguous approval",
    "different command at denial", "different cwd at denial", "different waiting command", "different waiting cwd",
    "started after approval", "command output", "recorded duration"]) await t.test(control, async t => {
    const f = harness(t);
    const launch = (await f.api.start("parent", request))!;
    const { handoff: id } = launch;
    const { run, calls: [call] } = f.publish(id, "Review");
    const worker = call.childThreadId;
    const [ , started ] = lifecycleEvents(worker);
    const providerThreadId = worker + "-session";
    const item = { id: "fixture-command", type: "commandExecution", command: "printf fixture", cwd: workspace.checkout };
    const interaction = { id: "fixture-approval", origin: { kind: "provider", providerId: "codex", providerRequestId: "fixture-request" },
      payload: { kind: "approval", subject: { kind: "command", itemId: item.id, command: item.command, cwd: item.cwd } } };
    const commandStart = (approvalStatus: string | null) => ({
      type: "item/started", data: { providerThreadId, item: { ...item, status: "pending", approvalStatus,
        ...(approvalStatus && control === "different waiting command" && { command: "printf other" }),
        ...(approvalStatus && control === "different waiting cwd" && { cwd: "/fixture-other" }) } },
    });
    const approval = (status: string, value = interaction) => ({ type: "system/interaction/lifecycle", data: {
      interaction: { ...value, status, resolution: status === "resolved" ? { decision: "deny" } : null },
    } });
    const rows = [
      commandStart(null),
      ...(control === "missing approval" ? [] : [approval("pending")]),
      commandStart("waiting_for_approval"),
      ...(control === "started after approval" ? [commandStart(null)] : []),
      ...(control === "command output" ? [{ type: "item/commandExecution/outputDelta", data: { itemId: item.id, providerThreadId, delta: "ran" } }] : []),
      ...(control === "ambiguous approval" ? [approval("pending", { ...interaction, id: "fixture-other-approval" })] : []),
      { type: "system/interaction/lifecycle", data: { interaction: { ...interaction, status: "resolving",
        resolution: { decision: "deny" } } } },
      { ...approval("resolved", control === "wrong command" ? {
        ...interaction, payload: { ...interaction.payload, subject: { ...interaction.payload.subject, itemId: "fixture-other-command" } },
      } : interaction), ...(control === "wrong turn" && { scope: { kind: "turn", turnId: "fixture-other-turn" } }) },
      { type: "item/completed", data: { providerThreadId, item: { ...item, status: "interrupted", approvalStatus: "denied",
        ...(control === "different command at denial" && { command: "printf other" }),
        ...(control === "different cwd at denial" && { cwd: "/fixture-other" }),
        ...(control === "recorded duration" && { durationMs: 2 }) } } },
    ];
    const input = { handoff: id, attempt: launch.attempt, phase: "Review" };
    await phaseCall(f, worker, { ...input, action: "begin" });
    f.hooks.events = thread => thread === worker ? rows.map((row, i) => ({
      threadId: worker, id: "fixture-event-" + i, seq: i + 1, createdAt: i + 3, scope: started.scope, ...row,
    })) : [];
    await phaseCall(f, worker, { ...input, action: "result", result: accepted });
    call.status = "succeeded";
    const blocked = await f.api.advance("parent", run.id);
    assert.equal(blocked.stopReason?.kind, "permission");
    assert.equal(blocked.checkoutReleased, false);
    assert.equal(f.dispatches.length, 1);
    if (control === "denied") {
      const resumed = await f.api.resume("parent", id);
      assert.equal(resumed.phase, "Review");
      assert.notEqual(resumed.runId, run.id);
      assert.equal(resumed.execution.predecessor, run.id);
      assert.equal(f.dispatches.length, 2);
    } else {
      await assert.rejects(f.api.resume("parent", id), /Unsettled foreground operation: fixture-command/);
      assert.equal(f.dispatches.length, 1);
    }
  });
});

test("quarantine refuses clearance and retains its checkout claim after reload", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const h = f.publish(id, "Review");
  const saved = f.store.quarantine(id, row => {
    row.quarantine = {
      at: 1, reason: "ambiguous-dispatch", missing: ["acknowledged run ID"],
      recheck: { command: "bb openspec-loop status handoff --json", instruction: "Recheck the held run." },
    };
  });
  const api = f.reload();
  await assert.rejects(phaseCall({ ...f, api }, h.calls[0].childThreadId!, {
    action: "begin", handoff: id, attempt: saved.args.attempt, phase: "Review",
  }), /Clearance refused.*quarantined/);
  const status = await api.status("parent", id);
  assert.equal(status?.quarantine?.reason, "ambiguous-dispatch");
  assert.equal(status?.checkoutReleased, false);
  await assert.rejects(api.start("sibling", request), /Checkout .* is claimed by/);
  assert.deepEqual(current(f, id), saved);
  assert.equal(f.dispatches.length, 1);
});

test("releasing a preparation during admission prevents promotion and frees its claim", async t => {
  const f = harness(t);
  const preparation = await f.api.prepare("parent", request, "Deliver the agreed and independently verified outcome.");
  assert.ok(preparation && "preparation" in preparation);
  f.hooks.intake = async ({ identify }) => {
    if (!identify) await f.reload().release("parent", preparation.id);
    return { workspace, change: request.change, ...(!identify && { handoff: target.admitted }) };
  };
  await assert.rejects(f.api.start("parent", request), /changed during admission/);
  assert.equal(f.store.activePreparation("parent"), undefined);
  assert.equal(f.dispatches.length, 0);
  delete f.hooks.intake;
  assert.ok(await f.reload().start("sibling", request));
  assert.equal(f.dispatches.length, 1);
});

test("Verify-only requires a failed live Verify even after an accepted Apply with a late denial", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  const apply = await runPhase(f, id, accepted);
  f.hooks.events = worker => worker === apply.thread ? [{
    id: "fixture-late-denial", seq: 1, threadId: worker, type: "system/permissionGrant/lifecycle", createdAt: 3,
    scope: lifecycleEvents(worker)[1].scope,
    data: { interactionId: "fixture-late-denial", status: "resolved", resolution: { decision: "deny" } },
  }] : [];
  const blocked = await f.api.advance("parent", apply.h.run.id);
  assert.equal(blocked.stopReason?.kind, "permission");
  assert.deepEqual((await f.reload().status("parent", apply.h.run.id))?.stopReason, blocked.stopReason);
  assert.equal(f.dispatches.length, 2);
  const before = current(f, id);
  await assert.rejects(f.reload().resume("parent", id, true), /failed live Verify/);
  assert.deepEqual(current(f, id), before);
  assert.equal(f.dispatches.length, 2);
});

test("exact status and advance classify a failed turn without a verdict by native denial", async t => {
  for (const exact of [true, false]) await t.test(exact ? "exact turn" : "another turn", async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    const { h, thread } = await runPhase(f, handoff);
    const interactionId = "fixture-native-denial";
    f.hooks.events = worker => worker === thread ? [{
      id: interactionId, seq: 1, threadId: worker, type: "system/permissionGrant/lifecycle", createdAt: 3,
      scope: lifecycleEvents(worker, exact ? "spawn" : "fixture-other")[1].scope,
      data: { interactionId, status: "resolved", resolution: { decision: "deny" } },
    }] : [];
    h.calls[0].status = "failed";
    const status = (await f.reload().status("parent", h.run.id))!;
    const advanced = await f.api.advance("parent", h.run.id);
    assert.equal(advanced.stopReason?.kind, exact ? "permission" : "failed-call");
    if (advanced.stopReason.kind === "permission") assert.equal(advanced.stopReason.interactionId, interactionId);
    assert.deepEqual(status.stopReason, advanced.stopReason);
    assert.equal(f.dispatches.length, 1);
  });
});

test("ordinary close preserves late receipts while proof-changing evidence still conflicts", async t => {
  for (const change of ["receipts", "stop"] as const) await t.test(change, async t => {
    const { f, id, review } = await reviewed(t);
    let updated = false;
    f.hooks.terminals = worker => {
      if (!updated && worker === review.thread) {
        updated = true;
        if (change === "stop") f.store.stop("parent", id);
        else f.store.updateExecution(review.h.run.id, (_row, execution) => {
          execution.notice = { state: "sent", at: 123 };
          execution.cleanup = { state: "archived", at: 456 };
          return true;
        });
      }
      return [];
    };
    if (change === "stop") {
      await assert.rejects(f.api.close("parent", id), /evidence changed concurrently/i);
      assert.equal(current(f, id).closed, undefined);
      return;
    }
    const closed = await f.api.close("parent", id);
    assert.equal(closed.checkoutReleased, true);
    assert.deepEqual(closed.execution.notice, { state: "sent", at: 123 });
    assert.deepEqual(closed.execution.cleanup, { state: "archived", at: 456 });
  });
});

test("clearance and Archive observation retain independent execution receipts", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  let updated = false;
  f.hooks.snapshot = () => {
    if (!updated) {
      updated = true;
      f.store.updateExecution(review.h.run.id, (_row, execution) => {
        execution.cleanup = { state: "archived", at: 456 };
        execution.workerDeleted = true;
        return true;
      });
    }
    return f.snapshots.value;
  };
  await runPhase(f, id, accepted);
  assert.equal(current(f, id).clearance?.call, currentExecution(apply)?.call);
  assert.deepEqual(f.store.execution(review.h.run.id)?.attempt.cleanup, { state: "archived", at: 456 });
  assert.equal(f.store.execution(review.h.run.id)?.attempt.workerDeleted, true);
  delete f.hooks.snapshot;
  await advanceTo(f, id, "verify");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "archive");
  const { h, thread, r } = await runPhase(f, id);
  const intent = r.assessed!;
  await phaseCall(f, thread, { action: "authorize", phase: "Archive", handoff: id, attempt: r.args.attempt, pid: 4321 });
  h.calls[0].status = "succeeded";
  f.db.exec(`CREATE TRIGGER fixture_store_failure BEFORE UPDATE ON workflow_handoffs
    WHEN json_extract(NEW.body, '$.outcome.kind') = 'success'
    BEGIN SELECT RAISE(FAIL, 'fixture storage failure'); END`);
  f.hooks.observe = () => {
    f.store.updateExecution(h.run.id, (_row, execution) => {
      execution.notice = { state: "sent", at: 789 };
      return true;
    });
    return { kind: "success", change: request.change, intentId: intent.id, checks: intent.checks, active: r.workspace.changeDir,
      archive: intent.destination, specRoot: "/specs", differences: [], lastAction: intent.lastAction,
      gitStatus: [], observation: "fixture-disk" };
  };
  await assert.rejects(f.reload().status("parent", h.run.id), /fixture storage failure/);
  assert.equal(current(f, id).outcome, undefined);
  f.db.exec("DROP TRIGGER fixture_store_failure");
  const archived = (await f.reload().status("parent", h.run.id))!;
  assert.equal(archived.disposition, "confirmed-archive");
  assert.equal(archived.checkoutReleased, true);
  assert.deepEqual(archived.execution.notice, { state: "sent", at: 789 });
});

test("advance uses the exact terminal event after a worker was already archived", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  const { h, r, thread } = await runPhase(f, handoff);
  await phaseCall(f, thread, { action: "result", phase: "Review", handoff, attempt: r.args.attempt, result: accepted });
  f.workers.get(thread)!.archived = true;
  let notices = 0;
  f.hooks.send = () => { notices++; throw new Error("fixture notice reply lost"); };
  const worker = await f.bb.sdk.threads.get({ threadId: thread });
  await f.api.execution.settled({ outcome: "archived", thread: worker });
  const early = await f.reload().advance("parent", h.run.id);
  assert.equal(early.execution.completion, undefined);
  assert.equal(f.dispatches.length, 1);
  assert.equal(notices, 0);
  h.calls[0].status = "succeeded";
  const settled = (await f.reload().status("parent", h.run.id))!;
  assert.equal(settled.execution.completion?.kind, "completed");
  assert.equal(settled.execution.notice?.state, "uncertain");
  await f.api.execution.settled({ outcome: "archived", thread: worker });
  const next = await f.reload().advance("parent", h.run.id);
  assert.equal(next.phase, "Apply");
  assert.equal(f.dispatches.length, 2);
  assert.equal(notices, 1);
});

test("owner Stop reaches an acknowledged active worker during an inventory outage", async t => {
  const f = harness(t);
  f.hooks.page = ({ listed }) => {
    if (listed.length) throw new Error("fixture inventory unavailable");
    return [];
  };
  const launch = (await f.api.start("parent", request))!;
  assert.equal(launch.execution.workerId, undefined);
  const stoppedWorkers: string[] = [];
  f.hooks.stop = worker => { stoppedWorkers.push(worker); };
  const stop = await f.api.stop("parent", launch.runId);
  await f.reload().stop("parent", launch.runId);
  assert.deepEqual(stoppedWorkers, [stop.execution.workerId]);
  assert.equal(stop.execution.cancellation?.source, "owner");
  assert.equal(current(f, launch.handoff).boundRunId, undefined);
  assert.equal(stop.checkoutReleased, false);
  await assert.rejects(f.api.close("parent", launch.handoff), /inventory/i);
});

test("failed execution classification survives empty and changed wording", async t => {
  for (const [message, verdict] of [["", undefined], ["", "escalate"], ["Changed failure wording", "escalate"]] as const)
    await t.test(JSON.stringify([message, verdict]), async t => {
      const f = harness(t);
      const { handoff } = (await f.api.start("parent", request))!;
      const { h, thread, r } = await runPhase(f, handoff);
      if (verdict) await phaseCall(f, thread, { action: "result", phase: "Review", handoff, attempt: r.args.attempt,
        result: { ...accepted, destination: verdict } });
      f.hooks.rewriteEvents = ({ threadId, rows }) => {
        const terminal = threadId === thread && rows.find(event => event.type === "turn/completed");
        if (terminal) Object.assign(terminal.data, { error: { message } });
        return rows;
      };
      h.calls[0].status = "failed";
      const status = (await f.reload().status("parent", h.run.id))!;
      assert.equal(status.stopReason?.kind, "failed-call");
      assert.equal(status.stopReason.evidence, message);
      assert.equal(status.acceptedRounds.at(-1)?.destination, verdict);
      assert.deepEqual((await f.api.advance("parent", h.run.id)).stopReason, status.stopReason);
    });
});

test("initial abandonment is identified by its recorded closure kind", async t => {
  const f = harness(t);
  f.hooks.afterSpawn = () => { throw new Error("fixture spawn reply lost"); };
  const started = (await f.api.start("parent", request))!;
  const closed = await f.api.close("parent", started.handoff, started.attempt);
  assert.equal(closed.ownerClosure?.kind, "abandoned-unbound");
  const saved = current(f, started.handoff);
  assert.ok(isAbandoned({ ...saved, ownerClosure: { ...saved.ownerClosure!, reason: "Changed wording" } }));
  assert.equal(isAbandoned({ ...saved, ownerClosure: { ...saved.ownerClosure!, kind: "closed" } }), false);
});

test("owner Stop before dispatch keeps ordinary close and resume subject to predecessor settlement", async t => {
  for (const action of ["close", "resume"] as const) await t.test(action, async t => {
    const f = harness(t);
    const initial = (await f.api.start("parent", request))!;
    const review = await runPhase(f, initial.handoff);
    review.h.calls[0].status = "cancelled";
    await f.api.status("parent", initial.runId);
    f.hooks.environment = () => ({ status: "provisioning" });
    const reserved = await f.api.resume("parent", initial.handoff);
    assert.equal(reserved.state, "reserved");
    const stopped = await f.api.stop("parent", reserved.runId);
    assert.equal(stopped.state, "cancelled");
    assert.equal(stopped.execution.dispatchedAt, undefined);
    assert.equal(stopped.execution.workerId, undefined);
    assert.equal(stopped.checkoutReleased, false);
    delete f.hooks.environment;
    f.expireLease(initial.handoff);
    const reloaded = f.reload();
    f.hooks.queue = worker => worker === review.thread ? [{ id: "fixture-queued-work" }] : [];
    await assert.rejects(reloaded[action]("parent", reserved.runId), /queued work or retry/);
    assert.equal(f.dispatches.length, 1);
    delete f.hooks.queue;
    const next = await reloaded[action]("parent", reserved.runId);
    assert.equal(next.checkoutReleased, action === "close");
    if (action === "resume") assert.equal(next.execution.predecessor, reserved.runId);
    assert.equal(f.dispatches.length, action === "close" ? 1 : 2);
  });
});

test("Verify-only resume refuses drift from the saved Apply checkpoint before dispatch", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "verify");
  const verify = await runPhase(f, id);
  verify.h.calls[0].status = "failed";
  await f.api.status("parent", id);
  const before = current(f, id);
  f.snapshots.value = { ...f.snapshots.value, full: "drift-from-apply", implementation: "changed-code" };

  await assert.rejects(f.reload().resume("parent", id, true), /Checkout differs from the accepted Apply checkpoint/);
  assert.deepEqual(current(f, id), before);
  assert.equal(f.dispatches.length, 3);
});

test("recovery of an expired Verify reservation uses the original resume form", async t => {
  for (const verifyOnly of [false, true]) await t.test(verifyOnly ? "Verify-only" : "ordinary", async t => {
    const { f, id } = await reviewed(t);
    await advanceTo(f, id, "apply");
    await runPhase(f, id, accepted);
    await advanceTo(f, id, "verify");
    const verify = await runPhase(f, id);
    verify.h.calls[0].status = "failed";
    await f.api.status("parent", id);

    f.hooks.environment = () => ({ status: "provisioning" });
    const reserved = await f.api.resume("parent", id, verifyOnly);
    assert.equal(reserved.state, "reserved");
    assert.equal(reserved.execution.phase, "Verify");
    assert.equal(reserved.execution.predecessor, verify.h.run.id);
    const checkpoint = current(f, id).args.verifyCheckpoint;
    assert.ok(checkpoint);
    const liveReplay = await f.reload().resume("parent", reserved.runId, !verifyOnly);
    assert.equal(liveReplay.runId, reserved.runId);
    assert.equal(liveReplay.state, "reserved");
    assert.equal(f.dispatches.length, 3);
    f.expireLease(id);
    delete f.hooks.environment;
    const reloaded = f.reload();

    await assert.rejects(reloaded.resume("parent", reserved.runId, !verifyOnly), /same resume form/);
    assert.equal(f.dispatches.length, 3);
    const qualified = f.snapshots.value;
    f.hooks.providers = () => {
      f.snapshots.value = { ...qualified, full: "drift during launch qualification", implementation: "changed code" };
    };
    await assert.rejects(reloaded.resume("parent", reserved.runId, verifyOnly), /Checkout differs from the accepted Apply checkpoint/);
    assert.equal(f.dispatches.length, 3);
    assert.equal(currentExecution(current(f, id))!.dispatchedAt, undefined);
    f.snapshots.value = qualified;

    f.hooks.providers = () => {
      f.hooks.queue = worker => worker === verify.thread ? [{ id: "fixture-queued-work" }] : [];
    };
    await assert.rejects(reloaded.resume("parent", reserved.runId, verifyOnly), /queued work or retry/);
    assert.equal(f.dispatches.length, 3);
    delete f.hooks.providers;
    delete f.hooks.queue;

    const resumed = await reloaded.resume("parent", reserved.runId, verifyOnly);
    assert.equal(resumed.runId, reserved.runId);
    assert.equal(resumed.execution.phase, "Verify");
    assert.equal(resumed.execution.predecessor, verify.h.run.id);
    assert.deepEqual(current(f, id).args.verifyCheckpoint, checkpoint);
    assert.equal(f.dispatches.length, 4);
  });
});

test("recovery of an expired advance reservation rechecks accepted inputs after launch qualification", async t => {
  const { f, id, review } = await reviewed(t);
  f.hooks.environment = () => ({ status: "provisioning" });
  const reserved = await f.api.advance("parent", review.h.run.id);
  assert.equal(reserved.state, "reserved");
  assert.equal(reserved.execution.phase, "Apply");
  f.expireLease(id);
  delete f.hooks.environment;
  const reloaded = f.reload();
  assert.equal((await reloaded.advance("parent", review.h.run.id)).runId, reserved.runId);
  await assert.rejects(reloaded.resume("parent", reserved.runId, true), /same resume form/);
  assert.equal(f.dispatches.length, 1);

  const qualified = f.snapshots.value;
  f.hooks.providers = () => {
    f.snapshots.value = { ...qualified, full: "drift during launch qualification" };
  };
  await assert.rejects(reloaded.resume("parent", reserved.runId), /inputs changed after the accepted phase/i);
  assert.equal(f.dispatches.length, 1);
  assert.equal(currentExecution(current(f, id))!.dispatchedAt, undefined);
  delete f.hooks.providers;
  f.snapshots.value = qualified;

  const resumed = await reloaded.resume("parent", reserved.runId);
  assert.equal(resumed.runId, reserved.runId);
  assert.equal(resumed.execution.predecessor, review.h.run.id);
  assert.equal(f.dispatches.length, 2);
});

test("Verify-only retry requires the current Apply acceptance before dispatch and clearance", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "verify");
  const verify = await runPhase(f, id);
  verify.h.calls[0].status = "failed";
  await f.api.status("parent", id);
  const saved = current(f, id).acceptances!;
  const superseded = saved.map(entry => entry.phase === "Apply" ? { ...entry, superseded: true as const } : entry);

  for (const acceptances of [saved.filter(entry => entry.phase !== "Apply"), superseded]) {
    f.store.update(current(f, id), row => { row.acceptances = acceptances; });
    const before = current(f, id);
    const status = await f.reload().status("parent", id);
    assert.equal(status?.recovery?.kind, "blocked");
    await assert.rejects(f.reload().resume("parent", id, true), /accepted Apply checkpoint/);
    assert.deepEqual(current(f, id), before);
    assert.equal(f.dispatches.length, 3);
  }

  f.store.update(current(f, id), row => { row.acceptances = saved; });
  await f.api.resume("parent", id, true);
  assert.equal(f.dispatches.length, 4);
  const retry = current(f, id);
  const { calls: [call] } = f.publish(id, "Verify");
  const input = { action: "begin", handoff: id, attempt: retry.args.attempt, phase: "Verify" };
  f.store.update(retry, row => { row.acceptances = superseded; });
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /accepted Apply checkpoint/);
  assert.equal(current(f, id).clearance, undefined);

  f.store.update(current(f, id), row => { row.acceptances = saved; });
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

test("native reassessment preserves the submitted next outcome while withholding the successor", async t => {
  for (const stage of ["Review", "Verify"] as const) {
    const f = harness(t);
    const id = (await f.api.start("parent", request))!.handoff;
    if (stage === "Review") {
      f.hooks.review = input => ({
        findings: input.includeRequirements ? [] : [{ location: "tasks.md", expected: "Agreed task", evidence: "Missing task" }],
        requirements: [],
      });
    } else {
      await runPhase(f, id, accepted);
      await advanceTo(f, id, "apply");
      await runPhase(f, id, accepted);
      await advanceTo(f, id, "verify");
      f.hooks.prepare = () => { throw new Error("Native Archive preflight failed"); };
    }
    const phase = await runPhase(f, id, accepted);
    assert.equal(phase.stage, stage);
    const saved = current(f, id);
    assert.deepEqual(saved.latest?.result, accepted);
    assert.equal(saved.latest?.stop, true);
    assert.ok(saved.latest?.blocker);
    assert.equal(saved.decision, undefined);
    assert.equal(stage === "Review" ? saved.reviewed : saved.assessed, undefined);
    const dispatched = f.dispatches.length;
    await f.reload().advance("parent", phase.h.run.id);
    assert.equal(f.dispatches.length, dispatched);
  }
});
for (const decision of ["deny", "allow"] as const) {
  test(`Verify records a native ${decision} that arrives during its result assessment`, async t => {
    const { f, id } = await reviewed(t);
    await advanceTo(f, id, "apply");
    await runPhase(f, id, accepted);
    const verify = await advanceTo(f, id, "verify");
    const h = f.publish(id, "Verify");
    const [call] = h.calls;
    const worker = call.childThreadId!;
    const input = { handoff: id, attempt: verify.args.attempt, phase: "Verify" };
    await phaseCall(f, worker, { ...input, action: "begin" });
    await phaseCall(f, worker, { ...input, action: "opened" });
    f.hooks.events = thread => thread === worker && f.reads.includes("prepare") ? [{
      id: "fixture-permission-event", seq: 99, threadId: worker, createdAt: 3,
      type: "system/permissionGrant/lifecycle",
      scope: lifecycleEvents(worker)[1].scope,
      data: { interactionId: "fixture-permission", status: "resolved", resolution: { decision } },
    }] : [];

    await phaseCall(f, worker, { ...input, action: "result", result: accepted });
    call.status = "succeeded";
    const saved = current(f, id);
    assert.ok(f.reads.includes("prepare"), "The permission event must arrive during assessment");
    assert.deepEqual(saved.latest?.result, accepted);
    if (decision === "deny") {
      await f.api.advance("parent", h.run.id);
      assert.equal(f.dispatches.length, 3, "Native denial must prevent Archive dispatch");
      assert.equal(saved.latest?.blocker?.kind, "permission");
      assert.equal(saved.verified, undefined);
      assert.equal(saved.assessed, undefined);
    } else {
      assert.equal(saved.latest?.blocker, undefined);
      assert.ok(saved.verified);
      assert.ok(saved.assessed);
      const archive = await advanceTo(f, id, "archive");
      assert.deepEqual(archive.assessed, saved.assessed);
    }
  });
}

test("an advance rechecks input drift observed during successor qualification", async t => {
  const { f, id, review } = await reviewed(t);
  f.hooks.identity = () => {
    f.snapshots.value = { ...f.snapshots.value, full: "changed-while-qualifying", implementation: "changed-code" };
    return target.admitted.identity;
  };

  const [outcome] = await Promise.allSettled([f.api.advance("parent", review.h.run.id)]);
  assert.equal(f.dispatches.length, 1);
  assert.equal(current(f, id).closed, undefined);
  const diagnostic = outcome.status === "rejected" ? String(outcome.reason) : outcome.value.submissionDiagnostic;
  assert.match(diagnostic ?? "", /inputs changed after the accepted phase/i);
});

for (const timing of ["advance", "clearance"] as const) {
  test("a late Verify denial prevents Archive " + timing, async t => {
    const { f, id } = await reviewed(t);
    await advanceTo(f, id, "apply");
    await runPhase(f, id, accepted);
    await advanceTo(f, id, "verify");
    const { h, thread } = await runPhase(f, id, accepted);
    const archive = timing === "clearance" ? await advanceTo(f, id, "archive") : undefined;
    let denied = false;
    f.hooks.snapshot = () => {
      denied = true;
      return f.snapshots.value;
    };
    f.hooks.events = worker => denied && worker === thread ? [{
      id: "fixture-late-denial", seq: 99, threadId: worker, createdAt: 3,
      type: "system/permissionGrant/lifecycle", scope: lifecycleEvents(worker)[1].scope,
      data: { interactionId: "fixture-permission", status: "resolved", resolution: { decision: "deny" } },
    }] : [];
    if (archive) {
      const { calls: [call] } = f.publish(id, "Archive");
      await assert.rejects(phaseCall(f, call.childThreadId!, {
        action: "begin", handoff: id, attempt: archive.args.attempt, phase: "Archive",
      }), /BB permission denied/);
      assert.equal(current(f, id).clearance, undefined);
      assert.deepEqual(current(f, id).writerEvidence.grants, archive.writerEvidence.grants);
      return;
    }
    const report = await f.api.advance("parent", h.run.id);
    assert.equal(f.dispatches.length, 3);
    assert.equal(report.stopReason?.kind, "permission");
  });
}

test("ordinary resume preserves an interrupted repair budget", async t => {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { destination: "iterate", reason: "missing case",
    findings: [{ location: "spec", evidence: "missing", expected: "cover reconnect" }] });
  await advanceTo(f, handoff, "revise");
  const repair = await runPhase(f, handoff);
  repair.h.calls[0].status = "failed";
  await f.reload().resume("parent", handoff);
  assert.equal(current(f, handoff).progress?.Review?.rounds, 1);
});

for (const changed of [false, true]) {
  test("repeated escalation stops despite changed " + (changed ? "inputs" : "wording"), async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start("parent", request))!;
    const limit = changed ? 8 : 1;
    for (let i = 0; i <= limit; i++) {
      const { r } = await runPhase(f, handoff, { destination: "escalate", reason: "Inspect " + i },
        { kind: "routine", question: "Question " + i, evidence: "Issue " + i, consequence: "Wait", planRevision: false });
      const decision = current(f, handoff).decision!;
      const api = f.reload();
      await api.answer("parent", handoff, r.args.attempt, decision.id, "Response " + i, "parent");
      if (changed) f.snapshots.value.full = "fixture-input-" + i;
      const action = api.resume("parent", r.boundRunId!, false,
        { attempt: r.args.attempt, decisions: [decision.id], operation: "continue" });
      if (i < limit) await action;
      else await assert.rejects(action, /escalation.*call/i);
    }
    assert.equal(f.dispatches.length, limit + 1);
  });
}

async function routineApply(t: TestContext) {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { h, thread } = await runPhase(f, id, { destination: "escalate", reason: "Omitted reconnect case" },
    { kind: "routine", question: "Revise?", evidence: "Missing test", consequence: "Add case", planRevision: true });
  const decision = current(f, id).decision!;
  const answer = () => f.api.answer("parent", id, apply.args.attempt, decision.id, "Add the case.", "parent");
  const scope = { attempt: apply.args.attempt, decisions: [decision.id], operation: "revise" as const };
  const run = h.run.id;
  const resume = (api = f.reload()) => api.resume("parent", run, false, scope);
  return { f, id, scope, run, thread, resume, answer };
}

async function answeredApply(t: TestContext) {
  const fixture = await routineApply(t);
  await fixture.answer();
  return fixture;
}

test("a lost answer and two concurrent decision resumes reserve one successor", async t => {
  const { f, id, scope, run, resume } = await answeredApply(t);
  const peer = f.reload();
  const status = (await peer.status("parent", run))!;
  assert.equal(status.decisions[0].state, "answered");
  await assert.rejects(peer.answer("parent", id, scope.attempt, scope.decisions[0], "Replace", "human"), /Stale/);
  await assert.rejects(peer.resume("parent", run), /governing decision/);
  await assert.rejects(peer.resume("parent", run, true), /Verify-only/);
  await assert.rejects(peer.resume("parent", run, false, { ...scope, afterStop: true }), /after-stop/);
  await Promise.all([resume(), resume(peer), peer.advance("parent", run)]);
  const saved = current(f, id);
  assert.equal(saved.answers?.length, 1);
  assert.equal(saved.executions?.length, 3);
  assert.equal(saved.decisions![0].reserved?.run, saved.boundRunId);
  assert.equal(saved.predecessor, run);
  assert.equal(f.dispatches.length, 3);
  await assert.rejects(resume(), /exact current/);
  await runPhase(f, id, accepted);
  assert.equal((await peer.status("parent", run))!.decisions[0].state, "delivered");
  assert.equal(current(f, id).writerEvidence.grants.length, 3);
});

function denial(worker: string, request = "spawn") {
  return {
    id: "fixture-denial", seq: 1, threadId: worker, type: "system/permissionGrant/lifecycle", createdAt: 3,
    scope: lifecycleEvents(worker, request)[1].scope,
    data: { interactionId: "fixture-denial", status: "resolved", resolution: { decision: "deny" } },
  };
}

for (const source of ["original", "final", "pending then denied", "pending then allowed", "worker"] as const) {
  test("Apply drift keeps the " + source + " permission evidence separate from human authority", async t => {
    const { f, id } = await reviewed(t);
    const { args: { attempt } } = await advanceTo(f, id, "apply");
    const { h, thread } = await runPhase(f, id);
    f.snapshots.value = { ...f.snapshots.value, mainSpecs: "new criteria", full: "changed" };
    let reads = 0;
    f.hooks.snapshot = () => { reads++; return f.snapshots.value; };
    f.hooks.events = worker => {
      if (worker !== thread || source === "worker" || (source === "final" && reads < 2)) return [];
      const event = denial(worker);
      if (source.startsWith("pending") && reads < 2)
        return [{ ...event, data: { interactionId: event.id, status: "pending" } }];
      if (source === "pending then allowed") event.data.resolution.decision = "allow";
      return [event];
    };
    const reported = source === "worker";
    await phaseCall(f, thread, { action: "result", handoff: id, attempt, phase: "Apply",
      ...(reported ? { result: { destination: "escalate", reason: "Permission required" },
        decision: { kind: "permission", question: "Approve?", evidence: "BB permission denied",
          consequence: "Blocked", planRevision: false } } : { result: accepted }) });
    h.calls[0].status = "succeeded";
    delete f.hooks.snapshot;
    delete f.hooks.events;
    const peer = f.reload();
    const status = (await peer.status("parent", h.run.id))!;
    const blocker = status.execution.acceptance?.blocker;
    assert.ok(blocker?.kind === "permission");
    const [drift] = status.decisions;
    assert.equal(drift.origin, "drift");
    const answer = () => peer.answer("parent", id, attempt, drift.id, "Reconcile", "human");
    const revise = () => peer.resume("parent", h.run.id, false, { attempt, decisions: [drift.id], operation: "revise" });
    if (reported || source === "pending then allowed") {
      await answer();
      await revise();
      await runPhase(f, id, accepted);
      assert.equal(current(f, id).writerEvidence.grants.length, 3);
      assert.equal(f.dispatches.length, 3);
    } else {
      await assert.rejects(answer, /Stale|denied/);
      await assert.rejects(revise(), /Answer|denied/);
      assert.equal(current(f, id).writerEvidence.grants.length, 2);
      assert.equal(f.dispatches.length, 2);
    }
    assert.equal(blocker.denied, reported ? undefined : source !== "pending then allowed");
  });
}

test("a denial seen on a completed escalation prevents opening a substitute question", async t => {
  const f = harness(t);
  const { handoff, runId, attempt } = (await f.api.start("parent", request))!;
  const { thread } = await runPhase(f, handoff, { destination: "escalate", reason: "Missing case" });
  f.hooks.events = worker => worker === thread ? [denial(worker)] : [];
  assert.equal((await f.reload().status("parent", runId))?.stopReason?.kind, "permission");
  delete f.hooks.events;
  assert.throws(() => f.api.question("parent", runId, attempt, {
    kind: "routine", question: "Revise?", evidence: "Missing case", consequence: "Add case", planRevision: true,
  }));
  assert.equal(current(f, handoff).decision, undefined);
  assert.equal(f.dispatches.length, 1);
});

test("settlement retains a denial even when another interaction is pending", async t => {
  const { f, id, run, thread, resume } = await answeredApply(t);
  // Only the full settlement read sees these interactions.
  f.hooks.queue = () => {
    f.hooks.events = worker => worker === thread ? [
      { ...denial(worker), id: "fixture-pending", data: { interactionId: "fixture-pending", status: "pending" } },
      { ...denial(worker), seq: 2 },
    ] : [];
    return [];
  };
  await f.reload().status("parent", run);
  delete f.hooks.events;
  delete f.hooks.queue;
  assert.equal(currentExecution(current(f, id))?.latePermission?.interactionId, "fixture-denial");
  await assert.rejects(resume(), /BB permission denied/);
  assert.equal(f.dispatches.length, 2);
});

function holdPeerArchive(f: ReturnType<typeof harness>) {
  const { record } = f.store.create({ ...target, owner: "other",
    workspace: { ...workspace, checkout: "/other", changeDir: workspace.changeDir + "-other" } },
    { change: "feature-other" });
  f.db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)")
    .run(record.hostId, record.workspace.planningRoot, record.id, "peer-intent");
  return record.id;
}

for (const delegated of [true, false]) for (const held of [true, false]) {
  test((delegated ? "Delegated" : "Explicit") + " dispatch checks the shared archive root at commit (hold: " + held + ")", async t => {
    const f = harness(t);
    const { handoff, runId } = (await f.api.start("parent", { ...request, continuePhases: delegated }))!;
    let peer: string | undefined;
    f.hooks.providers = () => {
      if (held && !peer && current(f, handoff).predecessor === runId) peer = holdPeerArchive(f);
    };
    await runPhase(f, handoff, accepted);
    if (!delegated) await f.api.advance("parent", runId);
    const saved = current(f, handoff);
    const successor = currentExecution(saved)!;
    assert.equal(successor.predecessor, runId);
    assert.equal(successor.trigger, delegated ? "delegated" : "advance");
    assert.equal(f.dispatches.length, held ? 1 : 2);
    assert.equal(f.store.held("parent").handoffs[0].id, handoff);
    if (held) {
      assert.ok(peer);
      assert.equal(f.store.archiveHold(saved.hostId, saved.workspace.planningRoot)?.handoff, peer);
      assert.equal(saved.submission?.state, "reserved");
      assert.equal(successor.dispatchedAt, undefined);
      assert.match(successor.diagnostic!, /Archive intent/);
      assert.equal(successor.holdNotice?.state, delegated ? "sent" : undefined);
      f.expireLease(handoff);
      assert.equal(f.db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=?").run(peer).changes, 1);
      const reloaded = f.reload();
      await reloaded.advance("parent", runId);
      assert.equal(f.dispatches.length, 1);
      await reloaded.resume("parent", successor.id);
      assert.equal(current(f, handoff).boundRunId, successor.id);
      assert.equal(f.dispatches.length, 2);
    } else {
      assert.equal(saved.submission?.state, "bound");
      assert.equal(saved.executions![0].notice?.state, delegated ? "delegated" : "sent");
    }
  });
}

for (const [timing, held] of [["before", false], ["during", false], ["during", true]] as const) {
  const when = timing + " the resume snapshot" + (held ? " with a peer Archive hold" : "");
  test("Stop " + when + " preserves observed drift after restoration", async t => {
    const { f, id, scope, run } = await answeredApply(t);
    const peer = f.reload();
    const before = current(f, id);
    const resume = (afterStop: boolean) => f.reload().resume("parent", run, false,
      { ...scope, operation: "continue", afterStop });
    let hold: string | undefined;
    if (timing === "before") await peer.stop("parent", run);
    f.hooks.snapshot = async () => {
      delete f.hooks.snapshot;
      if (timing === "during") await peer.stop("parent", run);
      if (held) hold = holdPeerArchive(f);
      return { ...f.snapshots.value, full: "unapproved", meaning: "changed plan" };
    };
    await assert.rejects(resume(timing === "before"), /Owner decision required/);
    if (hold) assert.equal(f.db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=?").run(hold).changes, 1);
    await assert.rejects(resume(true), /observed drift/);
    const saved = current(f, id);
    assert.equal(saved.ownerStopped, true);
    assert.deepEqual(saved.decisions?.map(d => d.origin), ["worker", "drift"]);
    assert.deepEqual(saved.decisions![0], before.decisions![0]);
    const drift = saved.decisions![1];
    assert.equal(drift.fingerprint, "unapproved");
    assert.equal(drift.required, "human");
    assert.equal(drift.call, currentExecution(before)!.call);
    assert.equal(saved.boundRunId, run);
    assert.deepEqual(saved.writerEvidence.grants, before.writerEvidence.grants);
    assert.equal(f.dispatches.length, 2);
  });
}

for (const race of ["answer", "another observation", "successor"] as const) {
  test("resume snapshot sees drift while racing with " + race, async t => {
    const { f, id, run, resume, answer } = await routineApply(t);
    if (race !== "answer") await answer();
    const changed = { ...f.snapshots.value, full: "unapproved", meaning: "changed plan" };
    f.hooks.snapshot = async () => {
      delete f.hooks.snapshot;
      if (race === "answer") await answer();
      if (race === "successor") await resume();
      if (race === "another observation") {
        f.hooks.snapshot = () => ({ ...changed, full: "first" });
        await assert.rejects(resume(), /decision/);
        delete f.hooks.snapshot;
      }
      return changed;
    };
    await assert.rejects(resume(), /decision|changed concurrently/);
    const saved = current(f, id);
    assert.equal(saved.decisions![0].answer, "Add the case.");
    assert.equal(saved.writerEvidence.grants.length, 2);
    if (race === "successor") {
      assert.equal(saved.predecessor, run);
      assert.equal(saved.decisions!.length, 1);
      assert.equal(f.dispatches.length, 3);
    } else {
      assert.deepEqual(saved.decisions!.map(d => d.origin), ["worker", "drift"]);
      assert.equal(saved.decisions![1].fingerprint, race === "answer" ? "unapproved" : "first");
      assert.equal(f.dispatches.length, 2);
    }
  });
}

for (const race of ["stop", "inspection", "conflict", "denied", "peer denial", "unsettled"] as const) {
  test("scoped resume competes with " + race, async t => {
    const { f, id, scope, run, thread, resume } = await answeredApply(t);
    const peer = f.reload();
    f.hooks.execution = async () => {
      delete f.hooks.execution;
      if (race === "stop") await peer.stop("parent", run);
      if (race === "denied" || race === "peer denial")
        f.hooks.events = worker => worker === thread ? [denial(worker)] : [];
      if (race === "unsettled") f.hooks.queue = worker => worker === thread ? [{ id: "additional" }] : [];
      if (race === "conflict") f.hooks.events = worker => worker === thread ? lifecycleEvents(worker, "another") : [];
      const status = await peer.status("parent", run);
      if (race === "peer denial") assert.equal(status?.stopReason?.kind, "permission");
      if (race === "conflict" || race === "peer denial") delete f.hooks.events;
      return { model: "fixture", reasoningLevel: "medium", permissionMode: "accept-edits" };
    };
    if (race === "peer denial") await assert.rejects(resume(), /changed concurrently|BB permission denied/);
    else if (race === "conflict") await assert.rejects(resume(), /changed concurrently|conflict/);
    else if (race === "denied") await assert.rejects(resume(), /BB permission denied/);
    else if (race === "unsettled") await assert.rejects(resume(), /queued work/);
    else await resume();
    const saved = current(f, id);
    assert.equal(f.dispatches.length, race === "inspection" ? 3 : 2);
    assert.equal(saved.writerEvidence.grants.length, 2);
    assert.equal(saved.answers?.length, 1);
    assert.equal(!!saved.decisions![0].reserved, race === "inspection");
    if (race === "stop") {
      assert.equal(saved.ownerStopped, true);
      await assert.rejects(resume(), /after-stop/);
      await peer.resume("parent", run, false, { ...scope, afterStop: true });
      assert.equal(f.dispatches.length, 3);
    }
    if (race === "conflict") assert.equal(currentExecution(saved)?.dispatchObservation?.kind, "conflict");
    if (race === "denied" || race === "peer denial") {
      assert.equal(currentExecution(saved)?.latePermission?.interactionId, "fixture-denial");
      await assert.rejects(resume(), /BB permission denied/);
      assert.equal(f.dispatches.length, 2);
    }
  });
}

for (const exact of [true, false]) {
  const turn = exact ? "original" : "other";
  test("initial inspection merges " + turn + " turn denial against racing settlement", async t => {
    const f = harness(t);
    const { handoff, runId, attempt } = (await f.api.start("parent", request))!;
    const { h, thread } = await runPhase(f, handoff);
    const decision = { kind: "routine", question: "Revise?", evidence: "Missing test", consequence: "Add case", planRevision: true };
    await phaseCall(f, thread, { action: "result", phase: "Review", handoff, attempt,
      result: { destination: "escalate", reason: "Missing case" }, decision });
    h.calls[0].status = "succeeded";
    f.hooks.events = async worker => {
      delete f.hooks.events;
      const clean = await f.reload().status("parent", runId);
      assert.equal(clean?.stopReason?.kind, "revision");
      return [denial(worker, exact ? "spawn" : "another")];
    };
    const seen = (await f.api.status("parent", runId))!;
    const saved = current(f, handoff);
    assert.equal(seen.stopReason?.kind, exact ? "permission" : "revision");
    assert.equal(currentExecution(saved)?.latePermission?.interactionId, exact ? "fixture-denial" : undefined);
    const answer = () => f.api.answer("parent", handoff, attempt, saved.decision!.id, "Add test", "parent");
    if (exact) await assert.rejects(answer, /Stale/);
    else await answer();
    assert.equal(f.dispatches.length, 1);
  });

  test("inspection of the " + turn + " turn during decision clearance", async t => {
    const { f, id, run, thread, resume } = await answeredApply(t);
    await resume();
    f.hooks.writable = async () => {
      delete f.hooks.writable;
      f.hooks.events = worker => worker === thread ? [denial(worker, exact ? "spawn" : "another")] : [];
      await f.reload().status("parent", run);
      delete f.hooks.events;
      return true;
    };
    if (exact) {
      await assert.rejects(runPhase(f, id), /changed concurrently|BB permission denied/);
      await assert.rejects(runPhase(f, id), /BB permission denied/);
    } else await runPhase(f, id);
    const saved = current(f, id);
    assert.equal(saved.executions![1].latePermission?.worker, exact ? thread : undefined);
    assert.equal(saved.writerEvidence.grants.length, exact ? 2 : 3);
    assert.equal(!!saved.decisions![0].delivered, !exact);
    assert.equal(f.dispatches.length, 3);
  });
}

for (const failure of ["expired", "rejected", "cancelled", "lost", "interrupted"] as const) {
  test("scoped reservation retains its answers after " + failure, async t => {
    const { f, id, run, scope, resume } = await answeredApply(t);
    if (failure === "rejected") f.hooks.providers = () => current(f, id).predecessor === run ? [] : undefined;
    if (failure === "expired" || failure === "cancelled")
      f.hooks.environment = () => current(f, id).predecessor === run ? { status: "provisioning" } : {};
    if (failure === "lost") f.hooks.afterSpawn = () => { throw Error("Lost reply"); };
    const queued = await resume();
    delete f.hooks.environment;
    delete f.hooks.providers;
    const peer = f.reload();
    if (failure === "cancelled") await peer.stop("parent", queued.runId);
    if (failure === "interrupted") f.publish(id, "Revise").calls[0].status = "failed";
    f.expireLease(id);
    const retry = { ...scope, attempt: queued.attempt, afterStop: failure === "cancelled" };
    const recover = () => peer.resume("parent", queued.runId, false, retry);
    const dispatches = f.dispatches.length;
    if (failure === "lost") {
      assert.equal((await recover()).runId, queued.runId);
      assert.equal(f.dispatches.length, dispatches);
      assert.equal(current(f, id).decisions![0].delivered, undefined);
      return;
    }
    await assert.rejects(peer.resume("parent", queued.runId), /governing decision/);
    await assert.rejects(peer.resume("parent", queued.runId, false, { ...retry, operation: "continue" }), /operation/);
    assert.equal(f.dispatches.length, dispatches);
    const recovered = await recover();
    assert.equal(recovered.runId === queued.runId, failure === "expired");
    assert.equal(recovered.execution.predecessor, failure === "expired" ? run : queued.runId);
    assert.equal(f.dispatches.length, dispatches + 1);
    const saved = current(f, id);
    assert.equal(saved.decisions![0].reserved?.run, queued.runId);
    assert.equal(saved.answers?.length, 1);
    if (failure === "rejected") assert.equal((await peer.status("parent", queued.runId))?.submissionDiagnostic, queued.submissionDiagnostic);
    const before = f.snapshots.value;
    f.snapshots.value = { ...before, full: "changed" };
    await assert.rejects(runPhase(f, id), /changed since reservation/);
    assert.equal(current(f, id).writerEvidence.grants.length, 2);
    f.snapshots.value = before;
    await runPhase(f, id, accepted);
    assert.equal(current(f, id).decisions![0].delivered?.run, recovered.runId);
    assert.equal(current(f, id).writerEvidence.grants.length, 3);
  });
}

for (const timing of ["launch", "expired", "recovery", "begin", "final clearance", "fingerprint only"] as const) {
  test("reserved decision preserves input evidence at " + timing, async t => {
    const { f, id, run, scope, resume } = await answeredApply(t);
    const before = f.snapshots.value;
    const changed = { ...before, full: "changed", ...(timing === "fingerprint only" ? {} :
      timing === "final clearance" ? { meaning: "new plan" } : { mainSpecs: "new criteria" }) };
    const unsent = timing === "launch" || timing === "expired" || timing === "fingerprint only";
    if (timing === "launch") {
      f.hooks.snapshot = () => current(f, id).predecessor === run ? changed : before;
      await assert.rejects(resume(), /changed|Owner decision/);
      delete f.hooks.snapshot;
    } else {
      if (unsent) f.hooks.environment = () => current(f, id).predecessor === run ? { status: "provisioning" } : {};
      await resume();
      delete f.hooks.environment;
    }
    const reserved = current(f, id);
    const e = currentExecution(reserved)!;
    const retry = () => f.reload().resume("parent", e.id, false, { ...scope, attempt: e.attempt });
    if (unsent) f.expireLease(id);
    if (timing === "final clearance") f.hooks.writable = () => { f.snapshots.value = changed; return true; };
    else f.snapshots.value = changed;
    if (timing === "begin" || timing === "final clearance")
      await assert.rejects(runPhase(f, id), /changed|Owner decision/);
    if (!unsent) f.publish(id, "Revise").calls[0].status = "failed";
    if (timing !== "launch" && timing !== "begin" && timing !== "final clearance")
      await assert.rejects(retry(), /changed|Owner decision|baseline decision/);
    delete f.hooks.writable;
    f.snapshots.value = before;
    if (timing === "fingerprint only") {
      await retry();
      await runPhase(f, id, accepted);
      assert.equal(current(f, id).decisions?.length, 1);
      assert.equal(current(f, id).writerEvidence.grants.length, 3);
      assert.equal(f.dispatches.length, 3);
      return;
    }
    await assert.rejects(retry(), /governing decision|observed drift/);
    const saved = current(f, id);
    const [original, drift] = saved.decisions!;
    assert.deepEqual(original, reserved.decisions![0]);
    assert.deepEqual(saved.answers, reserved.answers);
    assert.deepEqual(saved.decisionSources?.[original.id], reserved.decisionSources?.[original.id]);
    assert.equal(drift.origin, "drift");
    assert.equal(drift.required, "human");
    assert.equal(drift.fingerprint, changed.full);
    assert.equal(drift.run, e.id);
    assert.equal(drift.reserved, undefined);
    if (timing === "final clearance") {
      f.snapshots.value = changed;
      await f.api.answer("parent", id, e.attempt, drift.id, "Reconcile", "human");
      await assert.rejects(f.reload().resume("parent", e.id, false, {
        ...scope, attempt: e.attempt, decisions: [...scope.decisions, drift.id],
      }), /changed since reservation/);
    }
    const held = current(f, id);
    assert.equal(held.args.binding, reserved.args.binding);
    assert.equal(held.clearance, undefined);
    assert.equal(held.writerEvidence.grants.length, 2);
    assert.equal(f.dispatches.length, unsent ? 2 : 3);
  });
}

test("an interrupted authorized plan edit returns to Revise while further canonical drift requires direction", async t => {
  const { f, id, resume } = await answeredApply(t);
  const started = await resume();
  const writer = await runPhase(f, id);
  f.snapshots.value = { ...f.snapshots.value, meaning: "partial correction", full: "partial" };
  writer.h.calls[0].status = "failed";
  const revised = await f.reload().resume("parent", started.runId);
  assert.equal(revised.phase, "Revise");
  assert.equal(current(f, id).interrupted?.grant?.call, writer.h.calls[0].id);
  assert.equal(current(f, id).decisions?.length, 1);
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "review");
  f.snapshots.value = { ...f.snapshots.value, mainSpecs: "unexpected criteria", full: "unexpected" };
  await assert.rejects(runPhase(f, id), /Owner decision required/);
  const held = current(f, id);
  assert.equal(held.decisions?.at(-1)?.origin, "drift");
  assert.equal(held.reviewed, undefined);
  assert.equal(held.applied, undefined);
  assert.equal(held.clearance, undefined);
  assert.equal(held.writerEvidence.grants.length, 4);
});

for (const stage of ["advance", "verify-only", "clearance", "result", "final result"] as const) {
  test("restoration retains observed scope drift at " + stage, async t => {
    const { f, id } = await reviewed(t);
    await advanceTo(f, id, "apply");
    const apply = await runPhase(f, id, accepted);
    const original = f.snapshots.value;
    const changed = { ...original, full: "unapproved", meaning: "unapproved requirement" };
    let act: () => Promise<unknown>;
    if (stage === "advance") {
      act = () => f.reload().advance("parent", apply.h.run.id);
    } else {
      await advanceTo(f, id, "verify");
      if (stage === "clearance") act = () => runPhase(f, id);
      else {
        const { h, thread, r } = await runPhase(f, id);
        if (stage === "verify-only") {
          h.calls[0].status = "failed";
          f.snapshots.value = changed;
          const status = (await f.api.status("parent", h.run.id))!;
          assert.equal(status.recovery?.kind, "blocked");
          assert.deepEqual(status.governingDecisions, [], "inspection must not open a decision");
          f.snapshots.value = original;
          act = () => f.reload().resume("parent", h.run.id, true);
        } else {
          act = () => phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt,
            phase: "Verify", result: accepted });
        }
      }
    }
    const before = current(f, id);
    const count = f.dispatches.length;
    const read = stage === "clearance" || stage === "final result" ? 2 : 1;
    let reads = 0;
    f.hooks.snapshot = () => ++reads === read ? changed : original;
    await assert.rejects(act());
    delete f.hooks.snapshot;
    const [drift] = current(f, id).decisions ?? [];
    assert.equal(drift?.origin, "drift");
    assert.equal(drift.required, "human");
    assert.equal(drift.fingerprint, changed.full);
    assert.equal(drift.call, currentExecution(before)!.call);
    if (stage === "advance") await act();
    else await assert.rejects(act(), /pending|decision|drift/);
    const saved = current(f, id);
    assert.deepEqual(saved.decisions, [drift]);
    assert.deepEqual(saved.writerEvidence.grants, before.writerEvidence.grants);
    assert.deepEqual(saved.acceptances, before.acceptances);
    assert.equal(f.dispatches.length, count);
  });
}

for (const mode of ["advance", "verify-only"] as const) {
  test("expired " + mode + " observes drift before checking reserved inputs", async t => {
    const { f, id } = await reviewed(t);
    await advanceTo(f, id, "apply");
    const apply = await runPhase(f, id, accepted);
    const verifyOnly = mode === "verify-only";
    if (verifyOnly) {
      await advanceTo(f, id, "verify");
      const verify = await runPhase(f, id);
      verify.h.calls[0].status = "failed";
      await f.api.status("parent", id);
    }
    const count = f.dispatches.length;
    f.hooks.environment = () => ({ status: "provisioning" });
    const reserved = verifyOnly ? await f.api.resume("parent", id, true) : await f.api.advance("parent", apply.h.run.id);
    assert.equal(reserved.state, "reserved");
    delete f.hooks.environment;
    f.expireLease(id);
    const resume = () => f.reload().resume("parent", reserved.runId, verifyOnly);
    const before = f.snapshots.value;
    f.snapshots.value = { ...before, full: "changed", mainSpecs: "new criteria" };
    await assert.rejects(resume(), /Owner decision/);
    f.snapshots.value = before;
    await assert.rejects(resume(), /governing decision/);
    const saved = current(f, id);
    assert.equal(saved.decisions?.at(-1)?.origin, "drift");
    assert.equal(currentExecution(saved)?.dispatchedAt, undefined);
    assert.equal(f.dispatches.length, count);
  });
}

for (const held of [true, false]) {
  test("Apply drift " + (held ? "with" : "without") + " a peer Archive hold", async t => {
    const { f, id } = await reviewed(t);
    const { args: { attempt } } = await advanceTo(f, id, "apply");
    const { thread } = await runPhase(f, id);
    let reads = 0;
    f.hooks.snapshot = () => {
      if (++reads === 1 && held) holdPeerArchive(f);
      return { ...f.snapshots.value, full: "unapproved", meaning: "changed plan" };
    };
    const submit = phaseCall(f, thread, { action: "result", handoff: id, attempt, phase: "Apply", result: accepted });
    if (held) await assert.rejects(submit, /Owner decision required/);
    else assert.deepEqual(await submit, { accepted: true });
    const saved = current(f, id);
    assert.equal(saved.decisions?.[0].fingerprint, "unapproved");
    assert.equal(reads, held ? 1 : 2);
    assert.equal(saved.acceptances?.length, held ? 1 : 2);
    assert.equal(saved.applied, undefined);
    assert.equal(f.dispatches.length, 2);
  });
}

test("Stop during an Apply result preserves drift without accepting the result", async t => {
  const { f, id } = await reviewed(t);
  const { args: { attempt } } = await advanceTo(f, id, "apply");
  const { thread, h } = await runPhase(f, id);
  f.hooks.snapshot = async () => {
    delete f.hooks.snapshot;
    await f.reload().stop("parent", h.run.id);
    return { ...f.snapshots.value, full: "unapproved", mainSpecs: "changed" };
  };
  await assert.rejects(phaseCall(f, thread, {
    action: "result", handoff: id, attempt, phase: "Apply", result: accepted,
  }), /changed concurrently|decision/);
  const saved = current(f, id);
  assert.equal(saved.ownerStopped, true);
  assert.equal(saved.decisions?.[0].fingerprint, "unapproved");
  assert.equal(saved.acceptances?.length, 1);
  assert.equal(saved.applied, undefined);
  assert.equal(f.dispatches.length, 2);
});

for (const changedRead of [1, 2]) {
  test("Apply result retains a transient canonical change on read " + changedRead, async t => {
    const { f, id } = await reviewed(t);
    const { args: { attempt } } = await advanceTo(f, id, "apply");
    const { thread, h } = await runPhase(f, id);
    const submit = () => phaseCall(f, thread, {
      action: "result", handoff: id, attempt, phase: "Apply",
      result: { destination: "escalate", reason: "Missing case" },
      decision: { kind: "routine", question: "Revise?", evidence: "Missing case", consequence: "Add case", planRevision: true },
    });
    let reads = 0;
    const changed = { ...f.snapshots.value, full: "changed", mainSpecs: "new criteria" };
    f.hooks.snapshot = () => ++reads === changedRead ? changed : f.snapshots.value;
    await assert.rejects(submit());
    delete f.hooks.snapshot;
    const observed = current(f, id).decisions?.[0];
    assert.equal(observed?.origin, "drift");
    assert.equal(observed.fingerprint, changed.full);
    await submit();
    h.calls[0].status = "succeeded";
    const peer = f.reload();
    const status = (await peer.status("parent", h.run.id))!;
    assert.equal(status.decisions.length, 2);
    const routine = status.decisions.find(d => d.origin === "worker")!;
    await peer.answer("parent", id, attempt, routine.id, "Add case", "parent");
    await assert.rejects(peer.resume("parent", h.run.id, false, {
      attempt, decisions: [routine.id], operation: "revise",
    }), /observed drift|governing decision/);
    const saved = current(f, id);
    assert.deepEqual(saved.decisions?.find(d => d.origin === "drift"), observed);
    assert.equal(saved.applied, undefined);
    assert.equal(f.dispatches.length, 2);
    f.snapshots.value = changed;
    await peer.answer("parent", id, attempt, observed.id, "Reconcile", "human");
    const revised = await peer.resume("parent", h.run.id, false, {
      attempt, decisions: [routine.id, observed.id], operation: "revise",
    });
    assert.equal(revised.phase, "Revise");
    await runPhase(f, id, accepted);
    assert.ok(current(f, id).decisions?.every(d => d.delivered?.run === revised.runId));
  });
}

for (const stage of ["opened", "result", "authorized edit"] as const) {
  test("Revise scope at " + stage, async t => {
    const { f, id, resume } = await answeredApply(t);
    const { attempt, execution } = await resume();
    const submit = (action: string) => phaseCall(f, execution.workerId!, {
      handoff: id, attempt, phase: "Revise", action, ...(action === "result" && { result: accepted }),
    });
    await submit("begin");
    if (stage !== "opened") await submit("opened");
    const original = f.snapshots.value;
    if (stage === "authorized edit") {
      f.snapshots.value = { ...original, full: "new plan", meaning: "authorized revision" };
      await submit("result");
      assert.equal(current(f, id).decisions?.length, 1);
      assert.equal(current(f, id).revisionBaseline?.full, "new plan");
    } else {
      f.snapshots.value = { ...original, full: "new criteria", mainSpecs: "changed" };
      await assert.rejects(submit(stage));
      f.snapshots.value = original;
      f.api = f.reload();
      assert.equal(current(f, id).decisions?.at(-1)?.origin, "drift");
      await assert.rejects(submit(stage), /decision|drift/);
      assert.equal(current(f, id).revisedDecision, undefined);
    }
    assert.equal(f.dispatches.length, 3);
  });
}

for (const interrupted of [false, true]) for (const rollback of [false, true]) {
  const operation = interrupted ? "interruption" : "result";
  const change = rollback ? "rejects a rollback" : "preserves the Apply patch";
  test("a later Revise " + operation + " " + change + " after an interrupted correction", async t => {
    const { f, id, resume } = await answeredApply(t);
    const started = await resume();
    const first = await runPhase(f, id);
    const trusted = f.snapshots.value;
    f.snapshots.value = { ...trusted, meaning: "partial correction", full: "partial" };
    first.h.calls[0].status = "failed";
    await f.reload().resume("parent", started.runId);
    await runPhase(f, id, accepted);
    await advanceTo(f, id, "review");
    await runPhase(f, id, accepted);
    await advanceTo(f, id, "apply");
    const apply = await runPhase(f, id);
    const prior = f.snapshots.value;
    const patch = { ...prior, implementation: "new code", full: "with patch" };
    f.snapshots.value = patch;
    const attempt = apply.r.args.attempt;
    await phaseCall(f, apply.thread, { action: "result", handoff: id, attempt, phase: "Apply",
      result: { destination: "escalate", reason: "Second missing case" },
      decision: { kind: "routine", question: "Cover retry?", evidence: "Missing test", consequence: "Add case", planRevision: true } });
    apply.h.calls[0].status = "succeeded";
    const decision = current(f, id).decision!.id;
    await f.api.answer("parent", id, attempt, decision, "Add retry coverage.", "parent");
    await f.reload().resume("parent", apply.h.run.id, false, { attempt, decisions: [decision], operation: "revise" });
    const later = await runPhase(f, id);
    const grants = current(f, id).writerEvidence.grants;
    assert.equal(current(f, id).clearance?.before.full, patch.full);
    if (rollback) f.snapshots.value = prior;
    if (interrupted) {
      later.h.calls[0].status = "failed";
      const recover = () => f.reload().resume("parent", later.h.run.id);
      if (rollback) {
        await assert.rejects(recover(), /pending baseline/);
        await assert.rejects(recover(), /Adopt/);
        assert.equal(current(f, id).boundRunId, later.h.run.id);
        assert.deepEqual(current(f, id).writerEvidence.grants, grants);
        f.snapshots.value = patch;
      }
      assert.equal((await recover()).phase, "Revise");
      assert.equal(current(f, id).interrupted?.grant?.call, later.h.calls[0].id);
      assert.equal(current(f, id).interrupted?.before?.full, patch.full);
      await runPhase(f, id, accepted);
    } else {
      const result = () => phaseCall(f, later.thread, { action: "result", handoff: id,
        attempt: later.r.args.attempt, phase: "Revise", result: accepted });
      if (rollback) {
        await assert.rejects(result(), /Planning changed/);
        assert.equal(current(f, id).latest?.call, apply.h.calls[0].id);
        f.snapshots.value = patch;
      }
      await result();
      later.h.calls[0].status = "succeeded";
    }
    const review = await advanceTo(f, id, "review");
    assert.equal(review.args.interrupted?.trusted?.full, trusted.full);
    assert.deepEqual(review.writerEvidence.grants.slice(0, grants.length), grants);
    assert.equal(review.revisionBaseline?.full, patch.full);
    await runPhase(f, id, accepted);
    assert.equal(current(f, id).reviewedDecision, decision);
    assert.equal(current(f, id).reviewed?.full, patch.full);
  });
}

test("an interrupted correction still protects the implementation after recovery and before clearance", async t => {
  const { f, id, resume } = await answeredApply(t);
  const started = await resume();
  const writer = await runPhase(f, id);
  writer.h.calls[0].status = "failed";
  const recovered = await f.reload().resume("parent", started.runId);
  const before = f.snapshots.value;
  f.snapshots.value = { ...before, implementation: "unaccounted code", full: "unaccounted" };
  await assert.rejects(runPhase(f, id), /changed after Revise recovery/);
  const saved = current(f, id);
  assert.equal(saved.boundRunId, recovered.runId);
  assert.equal(saved.interrupted?.before?.implementation, before.implementation);
  assert.equal(saved.revisedDecision, undefined);
  assert.equal(saved.clearance, undefined);
  assert.equal(saved.writerEvidence.grants.length, 3);
  f.snapshots.value = before;
  await runPhase(f, id, accepted);
  assert.equal(current(f, id).writerEvidence.grants.length, 4);
});
