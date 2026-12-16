# Tasks

## 1. Worker prompt rule

- [x] 1.1 In the worker instruction block in `src/workflow.ts`, add a separate line, pushed for every stage except Archive, with the rule from the "Workers report only after their own commands exit" requirement. Never end a turn before submitting the workflow result. Split a command that cannot finish within the foreground limit into smaller foreground commands, or wait for it inside the same call. Stop a command you cannot wait for, then report blocked and name it. If the phase `result` returns a correction, follow it and submit again in the same call. Leave the existing "Run commands in the foreground" line unchanged. Verify with a `tests/workflow.test.ts` assertion that the Review, Revise, Apply, Repair and Verify prompts all contain the rule, and that the Archive prompt, including its reconcile Inspect action, does not contain it and keeps its foreground helper line

## 2. Phase-result guard

- [x] 2.1 Move the background-task list validation out of `checkBackgroundTasks` in `src/loop.ts` into a helper that returns the validated task list or throws, and have `checkBackgroundTasks` use it with its diagnostics unchanged. Verify the existing settlement tests in `tests/workflow.test.ts` pass unchanged
- [x] 2.2 In the phase handler's `result` path, after the clearance check and before `checkVerdict`, list the calling worker thread's background tasks with the helper. If any are live, return `{ accepted: false, correction: { action: "result", tasks, instruction } }` without updating the handoff. If listing fails, continue as before. Verify with workflow tests that (a) an Apply worker that submits a blocked result while a `local_bash` task is live gets the correction naming the task, Loop records no verdict and the workflow starts no automatic retry; (b) after the task is gone, a done result in the same call is accepted and recorded; (c) a blocked result submitted after the worker's tasks are gone gets the existing one fresh retry; (d) a live background agent task also refuses a Review clean result; (e) a listing failure accepts the result and settlement still reports the worker's tasks before release
- [x] 2.3 Check every existing workflow test that sets `hooks.backgroundTasks` for a worker before that worker submits a result. Where the test is about settlement, set the hook after the result is accepted so the test keeps its intent. Verify the full `tests/workflow.test.ts` passes
- [x] 2.4 Document the refusal in `docs/reference/phases.md` next to the First block and Settlement notes, and link the "Workers report only after their own commands exit" and "Phase results wait for the worker's background work" requirements in its requirement list. Verify `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes, including on an archived copy of the checkout

## 3. Contributor verification note

- [x] 3.1 In `CONTRIBUTING.md` Verification, add that when the full stock matrix runs longer than an agent's foreground command limit, each case can run in the foreground with `npm run test:stock -- --case <name>`, with the case list from `npm run test:stock -- --help`. Verify the docs test passes

## 4. Final checks

- [x] 4.1 On the final candidate, run `npm test`, `npm run typecheck`, `bb plugin types --check` and `bb plugin build`, then `npm run test:stock -- --case fresh`, then each remaining stock case listed by `npm run test:stock -- --help`, one at a time in the foreground. Record that all pass
