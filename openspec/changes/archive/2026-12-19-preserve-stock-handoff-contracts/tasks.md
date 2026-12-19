# Tasks

## 1. Prove the handoff before granting clearance

- [x] 1.1 Before changing clearance code, reproduce both Apply and Verify failures in `tests/workflow.test.ts` per Decision 4. Check missing result and missing call after a failed refusal. Also replace the calls array during the snapshot so only the final live read lacks the accepted prefix. Assert the hook ran, clearance refuses and the entire saved handoff is unchanged. Record the failing controls.
- [x] 1.2 Implement Decisions 1 and 2 in `src/loop.ts`. Run the focused cases, including first calls, issued clearances, reload, retries, direct Verify, growing active history and settlement. Retain and run both accepted Apply and accepted Verify lost-return tests, checking a settled replacement succeeds and Apply still leads to Verify. Document the refusal guarantee in the phase reference and run the docs test.

## 2. Return the dispatched stock stop result

- [x] 2.1 Before the stop fix, run `npm run test:stock -- --case node-free-path` on a disposable instance and record the missing `stopped` failure. Keep `tests/stock-integration.py` unchanged. Add a failing coordinator test with a stock response containing `stopped: true` and the run ID. Check the owner receives the fields, the durable stop and claim remain, and repeating the stop sends no duplicate.
- [x] 2.2 Trace the owner and internal cancellation callers and CLI output. Carry the actual reply per Decision 3. Check false and absent values, failed dispatch and its successful owner retry, pending and acknowledged repeats, stale and late responses, concurrent claims and ordinary status. Re-run the unchanged node-free-path case and verify the single stop, actual cancellation and complete paginated history. Document the owner response in the status reference and run the docs test.

## 3. Verify the final candidate

- [x] 3.1 With the pinned Node version run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test and strict change validation. Check strict spec validation and docs in an isolated archived copy with dependencies available. Record results.
- [x] 3.2 Run the 17 default packaged stock cases plus the original opt-in node-free-path case on disposable instances on the final candidate. Run individually in the foreground as needed. Record all 18 results and confirm the packaged test source is unchanged.

## Workflow follow-up

- Confirm native archive and checkout release. Report verification timing per CONTRIBUTING.md.
- Commit the archived change locally, then rerun the independent acceptance checks on a disposable copy of that commit.
