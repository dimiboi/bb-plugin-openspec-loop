# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. Launch gate

- [x] 1.1 Regression, one test per variant: `acceptedRevision(t)`, `completedRun(run)`. Then set `f.hooks.thread = x => x === "parent" ? { archivedAt: 123 } : {}`, the same with `{ deletedAt: 456 }`, or `f.hooks.environment = () => ({ hostId: "other-host" })`. `await f.api.advance("parent", run.history.run.id).catch(() => {})` leaves `f.dispatches.length` at 1 and the reservation held with a diagnostic naming the cause. A healthy control dispatches once. Implement design.md Decision 1. Verify: these tests pass, together with the existing start, resume and advance tests (`--test-name-pattern "advance|resume|start"`).
- [x] 1.2 Gate coverage on other paths:
  - The moved-host variant through `f.api.reconcile()` dispatches nothing.
  - A due deferred recovery (`deferredApply`) with `f.hooks.environment = () => ({ hostId: "other-host" })` dispatches nothing, charges no slot and restores the predecessor. Thread-level variants are only controls, because the pre-reservation reads already refuse them.
  - An expired non-recovery reservation completed by plain `resume` after `f.expireLease(id)`, with `f.hooks.environment = () => ({ hostId: "other-host" })` (or a not-ready or inactive-host environment), dispatches nothing and keeps the reservation with a diagnostic. This variant reaches `launch(r, true)` unchecked today, so it fails first. An archived, deleted or moved-environment parent is only a control, because `completeUnbound` already refuses it.
  - An environment lookup that throws once (`f.hooks.environment` throws on its first call, which is the gate's own read, since nothing reads the environment before launch) on an `advance` reservation keeps it `reserved`. After `f.expireLease(id)` and a healthy lookup, plain `resume` dispatches exactly once, and a repeated `advance` dispatches nothing.
  - The same one-off environment lookup failure on a due recovery restores the predecessor with no slot charged, and a later healthy `f.api.reconcile()` dispatches it exactly once.
  - A stop after a dispatch still cancels, and a late acknowledgement still reconciles.

  Verify: these tests pass, together with the existing recovery, journal and stop tests.

## 2. Coordinator scheduling

- [x] 2.1 Regression: with the fake `Date`, create 12 open policy handoffs with disjoint planning roots (`f.store.create({ ...target, owner: "owner-" + i, workspace }, request).record`, `f.publish(id, "Review")`, `f.bindFixture(id)`). Count unique `stock.history` IDs over two `reconcile()` passes 60 seconds apart: all 12. A handoff whose `reconciliation.nextCheckAt` is in the future is not read. Implement design.md Decision 2. Verify: these tests pass with the existing coordinator tests (`--test-name-pattern "reconcil|coordinator"`).
- [x] 2.2 Regression: `acceptedRevision(t)`, `completedRun(run)`. Gate the first `stock.history(oldId)` inside `f.api.reconcile()`. While it is held, `await f.reload().advance("parent", oldId)` launches the successor. Release the held read by throwing `Error("only about old run")` and await the pass. The successor attempt has no `reconciliation` record. A control, where the same failure happens while the attempt is unchanged, records it. Implement design.md Decision 3. Verify: these tests pass.

## 3. Docs

- [x] 3.1 Document the launch gate and its diagnostic in `docs/reference/status.md`, and rotation and attempt-keyed reasons in the background reconciliation section of `docs/concepts.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate guard-background-dispatch --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
