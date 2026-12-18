# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. Stale-read guard

- [x] 1.1 Regression: `startedRun(t, true)`, record `stock.stop` calls, and stop run A. Inside `f.reload().status("parent", id)`, hold the first `stock.history(A)` reply on a gate and return a cloned snapshot. Meanwhile cancel A in stock (`run.cancel()`), resume explicitly, stop the new run B and let its cancellation be acknowledged. Release the read. Run it once with the stale snapshot `running` and once `cancelled`. Both times, B's cancellation is unchanged and the stop calls are exactly `[A, B]`. Implement design.md Decision 1. Verify: both cases pass, together with the existing stop and cancellation tests (`--test-name-pattern "stop|cancel"`).

## 2. Coordinator pass

- [x] 2.1 Implement `reconcile()` per design.md Decision 2 and Decision 4. Add tests on the fake clock:
  - A due deferred outage (`deferredApply`) launches exactly one successor with no parent `advance`.
  - An accepted revision's completed run advances once, and a later parent `advance` of that run starts nothing.
  - A running run gets nothing.
  - An archived, deleted and unknown owner, and a stopped, closed, pending-decision and no-policy handoff, each get no submission.
  - A stopped handoff with an outstanding cancellation gets exactly one re-request.
  - A bound terminal Archive run with an archive intent is reconciled by `reconcile()` through the existing intent path, with zero stock submissions and zero native archive invocations.
  - A stock-cancelled run without an owner stop, an incompatible frozen selection, changed scope and a non-transient failure each get no background submission, and `status` still names the applicable owner action.

  Verify: these tests pass.
- [x] 2.2 Race tests, each asserting at most one dispatch per transition and no change to a newer run:
  - Two overlapping `reconcile()` calls.
  - `reconcile()` overlapping a parent `advance` of the same run, gated inside the eligibility read.
  - `reconcile()` overlapping a manual `resume`.
  - A delayed `advance` notice for the older run after the coordinator launched the successor.

  Verify: these tests pass, together with the existing journal and advance tests (`--test-name-pattern "advance|recovery|journal"`).
- [x] 2.3 Failure tests:
  - A throwing stock history read records `reconciliation` with a reason and `nextCheckAt`, keeps the reservation and claims, appears in status, and a later pass retries and removes it.
  - A never-resolving read is bounded by the 120-second timer on the fake clock. After the timeout, a second pass on the fake clock starts no new operation for that handoff while the first is unsettled and keeps its `reconciliation` record and claims. Once the read settles, the next pass retries the handoff and removes the record. Other handoffs are still reconciled meanwhile, including when 10 or more unsettled handoffs exist: they are excluded before the 10-per-pass limit, so a due handoff is still selected.
  - A pass on a completed accepted-revision run whose writer is still unsettled submits nothing, keeps the claims, leaves an existing `reconciliation` record in place and shows the blocker in status with no parent call. A pass after settlement advances once.
  - A two-hour clock jump followed by one pass gives the same single outcome as an on-time pass.

  Verify: these tests pass.

## 3. Triggers and docs

- [x] 3.1 Register the startup service, the minute schedule and the `experimental_thread.settled` listener in `server.ts` per design.md Decision 3. Add a test with a fake plugin API that records the registrations, fires each trigger, and asserts they reach one single-flight `reconcile()` and are disposed. Verify: the new test and `tests/agent-configuration.test.ts` pass.
- [x] 3.2 Document the `reconciliation` field in `docs/reference/status.md`, and background reconciliation, its triggers, authority and limits in `docs/concepts.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate reconcile-in-background --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
