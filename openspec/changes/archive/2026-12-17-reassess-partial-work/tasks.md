# Tasks

Work on one task at a time, in order. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`.

## 1. Record and route

- [x] 1.1 Implement design.md Decision 1, the routing in Decision 2 and its owner-decision gate in `src/loop.ts` (Review result handling, running Apply or Repair before Verify after a clean Review). Add tests in `tests/workflow.test.ts` using the shared harness:
  - Apply interrupted after checking some tasks: the resume enters Review with `interrupted` naming the phase, call, worker and grant, and the checked tasks and prior findings are preserved but not trusted.
  - A Revise interrupted after a partial plan edit: the resume routes through the existing plan-revision path, Revise and then Review.
  - An uninterrupted resume keeps its current routing.
  - An interrupted Apply with checked but unimplemented tasks: Review is clean with the tasks listed in its evidence, the attempt reaches Apply with no Review and Revise stall, and `interrupted` clears once Apply's result is accepted.
  - After an interrupted Apply with an unchanged plan, a Review with `scope: beyond-scope`, or no scope, stops on an owner decision quoting its reason, with no Revise and no Apply. A `within-scope` Review continues.

  Verify: these tests pass, together with the existing resume, verify-only and plan-revision tests.

## 2. Assignments

- [x] 2.1 Implement the prompt parts of design.md Decisions 2 and 3 in the Review and Apply or Repair prompts in `src/workflow.ts`. Add tests that inspect the prompts the harness records: the Review prompt names the interrupted writer, asks for the live-versus-trusted comparison, asks for `scope` and `scopeReason` on every result and says to list unverified checked tasks in evidence, not findings. The writer prompt contains the inspect-first instruction only when `interrupted` is set. Verify: these tests pass.

## 3. Lost return and success path

- [x] 3.1 Implement design.md Decision 4. Add a test for a verdict saved before its stock return was lost: it is reused only when the exact accepted-result protocol accepts it, and otherwise Review assesses fresh. Add an end-to-end harness test where Apply is interrupted, the owner resumes, and the attempt reaches a clean Verify and Archive with no duplicate accepted Apply. Verify: these tests pass.

## 4. Docs and check

- [x] 4.1 Document resume after an interrupted writer in "Resume ordinary work" in `docs/guides/review-repair-resume.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.
- [x] 4.2 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate reassess-partial-work --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
