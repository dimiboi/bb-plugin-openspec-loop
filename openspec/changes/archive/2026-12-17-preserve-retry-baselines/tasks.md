# Tasks

Work on one task at a time, in order, starting with the failing regressions. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`.

## 1. Reproduce

- [x] 1.1 In `tests/workflow.test.ts`, add two regressions next to "a retried Revise is guarded against the interrupted Revise's inputs":
  - **Same-run Apply retry.** `const { f, id, run } = await startedRun(t)`, then `await (await run.begin("Review"))(scoped)` and `const first = await run.open("Apply")`. Capture `f.store.get(id).clearance!.before`. Set `f.snapshots.value = { ...domainEvidence, implementation: "unfinished", completedTasks: ["- [x] feature"], full: "changed" }` and `run.fail(first.call, "interrupted")`. Then `const second = await run.open("Apply")`, `run.fail(second.call, "interrupted again")`, `Object.assign(run.history.run, { status: "failed", error: "interrupted" })` and `await f.reload().resume("parent", id)`. Assert `f.store.get(id).interrupted!.trusted!.full === "input-hash"`.
  - **Same-run Revise retry.** `await (await run.begin("Review"))(scopedFinding)` and `const first = await run.open("Revise")`. Set `f.snapshots.value = { ...domainEvidence, implementation: "unexpected", plan: "updated", full: "changed" }` and `run.fail(first.call, "interrupted")`. Then `const second = await run.open("Revise")`. Assert that `second.phase({ action: "result", result: done })` rejects with /Planning changed the implementation or canonical specs/.

  Verify: against the current code, the Apply assertion sees `"changed"` and the Revise result is accepted. Record that output before changing `src/`.

## 2. Fix

- [x] 2.1 Apply design.md Decisions 1 to 3 in `src/handoffs.ts` and `src/loop.ts`. Verify: the 1.1 regressions pass, together with the existing interruption, Revise guard and retry clearance tests.
- [x] 2.2 Add controls:
  - The same Revise flow with only `plan: "updated"` changed is accepted.
  - A legacy clearance record without `original` behaves as before.
  - A retry after a blocked writer verdict carries the original.
  - After an accepted Apply result, a later unrelated Repair's clearance has no `original`, and its guard uses its own `before`.
  - An open interruption's trusted inputs and Revise-only baseline still take precedence.

  Verify: these tests pass.

## 3. Check the increment

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and `openspec validate preserve-retry-baselines --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
