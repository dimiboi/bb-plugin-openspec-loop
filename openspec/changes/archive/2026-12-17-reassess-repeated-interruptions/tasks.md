# Tasks

Work on one task at a time, in order, starting with the failing regression. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`.

## 1. Reproduce

- [x] 1.1 In `tests/workflow.test.ts`, next to "an interrupted Review keeps an open Apply interruption", add regressions:
  - Apply checks a box and partially edits the implementation, then fails without a verdict. The owner resumes. The Apply retry is interrupted before a result. The store reloads and the owner resumes again. Assert that `interrupted` still names the original Apply chain, that its trusted inputs equal the snapshot from before the first Apply write rather than live inputs, that the checked box is listed for Apply to revisit but `applied` and `reviewed` are unchanged, that the Review assignment and prompt name `trusted` as the last trusted inputs, that outstanding findings and rechecks are unchanged, that the writer prompt has the inspect-first instruction, and that the checked box is not counted as accepted progress.
  - The same, with the fresh Review interrupted instead of the Apply retry.
  - An Apply that fails before begin clearance, or whose `v.clearance` belongs to an earlier call: `trusted` is `applied ?? reviewed`, never live inputs; with neither, the interruption is held as an owner decision. After the owner answers, the next resume records the live snapshot as `trusted`, the Review assignment names it, and no second hold is raised. Reloads carry it unchanged.
  - A Revise interruption retried with no Apply interruption: the write-scope guard compares against the interrupted Revise's `before`, not the retry's `before`. Implementation or main-spec edits left by the interrupted Revise are held as an owner decision at resume, not a repeated throw. After the owner answers, the next resume sets `before` to the live snapshot, the retried Revise records its result with no guard throw and no repeated hold, and `applied` and `reviewed` are unchanged. The same holds for a Revise interruption with no `before` after an Apply interruption.
  - Apply interrupted, resume, Review findings, a Revise interrupted, resume, Review, then the retried Revise: it records its result with no owner decision and no guard throw, because the guard compares against the interrupted Revise's `before`, which holds the Apply's edits, while `trusted` is unchanged.
  - A Revise run while an Apply interruption is open records its result, with the guard comparing against its own `clearance.before`.
  - A Revise interrupted while an Apply interruption is open keeps the original `trusted`. A within-scope Review over an open Apply or Revise interruption leaves it open with `trusted` unchanged.

  Verify: against the current code, the trusted-inputs assertions fail. Record that output before changing `src/`.

## 2. Fix

- [x] 2.1 Apply design.md Decisions 1, 1a, 2 and 3 in `src/handoffs.ts`, `src/loop.ts` and `src/workflow.ts`. Verify: the 1.1 tests pass, together with the existing interruption, plan-revision, verify-only and resume tests.
- [x] 2.2 Add an all-boxes-checked control: every task is checked but the implementation is unfinished after the double interruption. Assert that the attempt still reaches Apply or Repair, and an independent Verify that reports the unfinished work, with no archive. Verify: the test passes.

## 3. Check the increment

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and `openspec validate reassess-repeated-interruptions --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
