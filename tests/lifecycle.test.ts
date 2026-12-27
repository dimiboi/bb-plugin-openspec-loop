import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { UnknownRun } from "../src/stock.ts";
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

test("advance requires the current saved acceptance and its exact terminal live call", async t => {
  const { f, id, review } = await reviewed(t);
  const { run, calls: [call] } = review.h;
  const latest = current(f, id).latest!;
  const args = run.args;
  run.args = { ...current(f, id).args, attempt: "fixture-substitute-attempt" };
  await assert.rejects(f.api.advance("parent", run.id), /does not match the current Loop reservation/);
  run.args = args;
  for (const change of [
    { id: "fixture-substitute-call" },
    { phase: "Apply" },
    { childThreadId: "thr_fixture_substitute" },
    { status: "running" as const },
  ]) {
    review.h.calls[0] = { ...call, ...change };
    await assert.rejects(f.api.advance("parent", run.id), /Saved phase acceptance conflicts/);
  }
  review.h.calls[0] = call;
  f.store.update(current(f, id), row => { row.latest = { ...latest, acceptanceId: "fixture-mismatched-acceptance" }; });
  await assert.rejects(f.reload().advance("parent", run.id), /Saved phase acceptance is not current/);
  f.store.update(current(f, id), row => {
    row.latest = latest;
    row.acceptances = row.acceptances!.map(entry => ({ ...entry, superseded: true }));
  });
  const held = await f.reload().advance("parent", run.id);
  assert.match(held.submissionDiagnostic!, /No saved phase outcome/);
  assert.equal(f.dispatches.length, 1);
  assert.equal(held.checkoutReleased, false);
  assert.equal(current(f, id).workflowId, run.id);
});

test("advance refuses an acceptance from a different latest attempt", async t => {
  const { f, id, review } = await reviewed(t);
  f.store.update(current(f, id), row => {
    row.latest!.attempt = "fixture-conflicting-latest-attempt";
  });

  await Promise.allSettled([f.api.advance("parent", review.h.run.id)]);
  assert.equal(f.dispatches.length, 1, "Conflicting acceptance must prevent successor dispatch");
  assert.equal(current(f, id).workflowId, review.h.run.id);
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
  assert.equal(current(f, id).workflowId, review.h.run.id);
});

for (const { state, initiallyArchived, switchTo } of [
  { state: "stays live", initiallyArchived: false },
  { state: "stays archived", initiallyArchived: true },
  { state: "switches from archived to live", initiallyArchived: true, switchTo: false },
  { state: "switches from live to archived", initiallyArchived: false, switchTo: true },
]) {
  test("close holds the checkout for an earlier worker's unresolved retry when it " + state, async t => {
    const { f, id, review } = await reviewed(t);
    const { run, calls: [call] } = review.h;
    const earlier = "thr_fixture_prior_worker";
    const worker = { callId: call.id, runId: run.id, archived: initiallyArchived, hidden: true };
    const before = current(f, id);
    assert.equal(call.providerRetryAttempts, 0);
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
      close: "rejected", state: "succeeded", checkoutReleased: false, conflictingStart: "rejected",
    });
    assert.equal(conflictingStart.status, "rejected");
    assert.match(conflictingStart.reason.message, new RegExp("Checkout .* is claimed by " + id));
    assert.deepEqual(current(f, id), before);
    assert.equal(close.status, "rejected");
    assert.match(close.reason.message, new RegExp(
      "run " + run.id + ".*worker " + earlier + ".*call " + call.id + ".*Unresolved automatic retry for failed request spawn"));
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
    { fault: "missing recorded worker", diagnostic: /Missing or conflicting worker .* for recorded call/ },
    { fault: "unsettled history-free worker", diagnostic: /thr_fixture_history_free.*has queue state/ },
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
        case "unsettled history-free worker":
          addWorker("thr_fixture_history_free");
          f.stock.history = async run => { throw new UnknownRun(run, "Unknown fixture run"); };
          f.hooks.listed = worker => worker === "thr_fixture_history_free" ? { queuedWork: "queued" } : {};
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
  const launch = f.stock.launch;
  let launched!: () => void, release!: () => void;
  const entered = new Promise<void>(resolve => { launched = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  let launches = 0;
  f.stock.launch = async (...args) => {
    launches++;
    if (launches === 1) {
      launched();
      await gate;
    }
    return launch(...args);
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

test("stock provider retry without the earlier worker refuses writer clearance", async t => {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  call.providerRetryAttempts = 1;
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Stock.*retr/i);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);

  call.providerRetryAttempts = 0;
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

test("stock replacement with an earlier worker on an unlisted call refuses writer clearance", async t => {
  const { f, id } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { run, calls: [call] } = f.publish(id, "Apply");
  const earlier = "thr_fixture_prior_worker";
  f.workers.set(earlier, { callId: "fixture-earlier-call", runId: run.id });
  f.hooks.listed = worker => worker === earlier ? { status: "running" } : {};
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };

  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Stock attributed another worker.*fixture-earlier-call/);
  assert.equal(current(f, id).clearance, undefined);
  assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);

  f.workers.delete(earlier);
  assert.ok("clearance" in await phaseCall(f, call.childThreadId!, input));
});

for (const omission of ["the replacement gate", "every metadata batch"]) {
  test("stock replacement refuses Apply when the earlier worker's metadata is omitted from " + omission, async t => {
    const { f, id } = await reviewed(t);
    const apply = await advanceTo(f, id, "apply");
    const { run, calls: [call] } = f.publish(id, "Apply");
    const earlier = "thr_fixture_prior_worker";
    const child = call.childThreadId!;
    assert.equal(call.providerRetryAttempts, 0);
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

test("stock replacement refuses conflicting attribution and requires the live caller in the inventory", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const child = call.childThreadId!;
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  const cases: { rewrite: NonNullable<typeof f.hooks.metadataRows>; diagnostic: RegExp }[] = [
    { rewrite: rows => [...rows, rows[0]], diagnostic: /Conflicting stock worker metadata/ },
    { rewrite: rows => [...rows, { ...rows[0], threadId: "thr_fixture_unrequested" }],
      diagnostic: /Conflicting stock worker metadata for thr_fixture_unrequested/ },
    { rewrite: rows => rows.map(row => row.threadId === review.thread
      ? { ...row, metadata: { ...row.metadata, callId: call.id } } : row),
      diagnostic: /Stock attributed another worker/ },
    { rewrite: rows => rows.map(row => row.threadId === review.thread
      ? { ...row, metadata: { ...row.metadata, originThreadId: "thr_fixture_other_owner" } } : row),
      diagnostic: /Missing or conflicting stock identity for worker/ },
    { rewrite: rows => rows.map(row => row.threadId === child
      ? { ...row, metadata: { ...row.metadata, callId: "fixture-other-call" } } : row),
      diagnostic: /Conflicting stock identity for caller/ },
  ];
  for (const { rewrite, diagnostic } of cases) {
    let batches = 0;
    f.hooks.metadataRows = rows => {
      batches++;
      return rewrite(rows);
    };
    await assert.rejects(phaseCall(f, child, input), diagnostic);
    assert.equal(batches, 1, "The replacement gate must refuse before predecessor settlement");
    const saved = current(f, id);
    assert.equal(saved.clearance, undefined);
    assert.deepEqual(saved.writerEvidence.grants, apply.writerEvidence.grants);
  }
  delete f.hooks.metadataRows;
  f.workers.delete(child);
  await assert.rejects(phaseCall(f, child, input), /Worker inventory does not include caller/);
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
  // The exact live call still identifies the caller if its metadata is omitted on a repeat.
  f.hooks.workerMetadata = () => [unrelated, child];
  assert.ok("clearance" in await phaseCall(f, child, input));
  assert.deepEqual(current(f, id).writerEvidence.grants, [...apply.writerEvidence.grants, {
    run: run.id, attempt: apply.args.attempt, call: call.id, child, phase: "Apply",
  }]);
});

test("a dispatched successor requires its exact settled stock predecessor before clearance", async t => {
  const { f, id, review } = await reviewed(t);
  const apply = await advanceTo(f, id, "apply");
  const { calls: [call] } = f.publish(id, "Apply");
  const input = { action: "begin", handoff: id, attempt: apply.args.attempt, phase: "Apply" };
  const [acceptedCall] = review.h.calls;
  const otherWorker = "thr_fixture_other_worker";
  f.workers.set(otherWorker, { callId: acceptedCall.id, runId: review.h.run.id });

  for (const { calls, error } of [
    { calls: [], error: /Missing or conflicting stock evidence for recorded call/ },
    { calls: [{ ...acceptedCall, childThreadId: otherWorker }], error: /Stock predecessor call conflicts/ },
  ]) {
    review.h.calls = calls;
    await assert.rejects(phaseCall(f, call.childThreadId!, input), error);
    assert.equal(current(f, id).clearance, undefined);
    assert.deepEqual(current(f, id).writerEvidence.grants, apply.writerEvidence.grants);
  }

  f.workers.delete(otherWorker);
  review.h.calls = [acceptedCall];
  f.hooks.listed = worker => worker === acceptedCall.childThreadId
    ? { status: "running", runtime: { displayStatus: "running" } } : {};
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
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing or conflicting stock identity for worker/);
  f.store.update(current(f, id), row => {
    row.acceptances = saved.acceptances?.filter(entry => entry.phase !== "Apply");
  });
  await assert.rejects(phaseCall(f, call.childThreadId!, input), /Missing saved predecessor acceptance/);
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
    const { run, calls: [call] } = f.publish(id, stage);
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
      run.status = call.status = "succeeded";
    }
  }
});

test("owner-authorized Revise can begin after plan edits", async t => {
  const f = harness(t);
  const id = (await f.api.start("parent", request))!.handoff;
  const review = current(f, id);
  const { run, calls: [call] } = f.publish(id, "Review");
  const input = { handoff: id, attempt: review.args.attempt, phase: "Review" };
  await phaseCall(f, call.childThreadId!, { ...input, action: "begin" });
  await phaseCall(f, call.childThreadId!, {
    ...input, action: "result", result: { ...accepted, destination: "escalate" },
    decision: { kind: "scope", planRevision: true, question: "Revise the plan?",
      evidence: "Acceptance criteria changed", consequence: "Review the revised plan independently" },
  });
  run.status = call.status = "succeeded";
  f.api.answer("parent", id, review.args.attempt, current(f, id).decision!.id, "Revise.");
  f.snapshots.value = { ...f.snapshots.value, full: "changed-plan", plan: "revised", meaning: "revised" };
  await f.api.resume("parent", id);

  const revise = current(f, id);
  assert.equal(revise.args.entry, "revise");
  const worker = f.publish(id, "Revise").calls[0].childThreadId!;
  const begin = { handoff: id, attempt: revise.args.attempt, phase: "Revise", action: "begin" };
  assert.ok("clearance" in await phaseCall(f, worker, begin));
  assert.ok("clearance" in await phaseCall(f, worker, begin));
  f.snapshots.value = { ...f.snapshots.value, full: "worker-edited-plan", plan: "worker-edited", meaning: "worker-edited" };
  await assert.rejects(phaseCall(f, worker, begin), /Inputs changed after clearance/);
});

test("an interrupted writer with a recorded grant remains untrusted through reload and Review", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  const apply = await runPhase(f, id);
  apply.h.run.status = "failed";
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

test("Verify-only resume refuses drift from the saved Apply checkpoint before dispatch", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "verify");
  const verify = await runPhase(f, id);
  verify.h.run.status = "failed";
  verify.h.calls[0].status = "failed";
  const before = current(f, id);
  f.snapshots.value = { ...f.snapshots.value, full: "drift-from-apply", implementation: "changed-code" };

  await assert.rejects(f.reload().resume("parent", id, true), /Checkout differs from the accepted Apply checkpoint/);
  assert.deepEqual(current(f, id), before);
  assert.equal(f.dispatches.length, 3);
});

test("Verify-only retry requires the current Apply acceptance before dispatch and clearance", async t => {
  const { f, id } = await reviewed(t);
  await advanceTo(f, id, "apply");
  await runPhase(f, id, accepted);
  await advanceTo(f, id, "verify");
  const verify = await runPhase(f, id);
  verify.h.run.status = "failed";
  verify.h.calls[0].status = "failed";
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
      id: "fixture-permission-event", seq: 99, threadId: worker, createdAt: 1,
      type: "system/permissionGrant/lifecycle",
      scope: lifecycleEvents(worker)[1].scope,
      data: { interactionId: "fixture-permission", status: "resolved", resolution: { decision } },
    }] : [];

    await phaseCall(f, worker, { ...input, action: "result", result: accepted });
    h.run.status = call.status = "succeeded";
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
      id: "fixture-late-denial", seq: 99, threadId: worker, createdAt: 1,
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
