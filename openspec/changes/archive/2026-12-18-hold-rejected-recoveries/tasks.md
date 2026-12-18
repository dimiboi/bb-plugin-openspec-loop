# Tasks

Work on one task at a time, in order. Start each task with its failing regression. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`. Use the harness's fake clock for every time-based test.

## 1. Hold a rejected recovery

- [x] 1.1 Add the failing regression next to the bounded infrastructure recovery tests in `tests/workflow.test.ts`. Use `deferredApply(t)` and `t.mock.timers.setTime(failedAt + 60_000)`. Replace `f.stock.launch` with a counter that returns `{ rejectedResume: "stock rejected the resume" }`. Run `await f.api.advance("parent", runId)`, then `await f.reload().advance("parent", runId)` with no clock change. Assert exactly one launch, `recoveryBudget.used` 1 and one slot. The second reply's `recovery` has kind `resume`, and its instruction contains the rejection diagnostic. Repeat the second advance at a much later fake-clock time and assert the same. Confirm the test fails on the current code (two launches), then implement design.md Decision 1 in `recoveryEligibility` in `src/loop.ts`. Verify: the new test passes, together with the existing "rejected stock resume after dispatch" test.
- [x] 1.2 Add tests for design.md Decision 2:
  - After the rejection, an explicit `resume` dispatches exactly once, with submission reason `resume` and `recoveryBudget.used` still 1.
  - After the rejection, the explicit-resume successor from the first bullet binds, then ends its own Apply attempt on a deferred outage. Assert that it is `scheduled` until its own failure time + 300_000 (the second delay, since `used` is 1), and that it then dispatches exactly one recovery successor with `recoveryBudget.used` 2. This proves the hold is keyed on the dispatched slot naming the bound run, not on the `rejectedResume` marker that later records still carry. A replay of the earlier, already-recovered run launches nothing.
  - Control without a rejection: a recovery successor that binds, then ends its own Apply attempt on a deferred outage, is `scheduled` until one five-minute delay after its own failure time and then dispatches one more successor, with `used` 2.

  Verify: these tests pass, together with the existing exhaustion, ambiguous-dispatch and pre-dispatch refusal tests (`--test-name-pattern` on "recovery").
- [x] 1.3 Update `docs/reference/status.md` (the `rejectedResume` row) and `docs/guides/review-repair-resume.md` per design.md Decision 3. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 2. Check

- [x] 2.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate hold-rejected-recoveries --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
