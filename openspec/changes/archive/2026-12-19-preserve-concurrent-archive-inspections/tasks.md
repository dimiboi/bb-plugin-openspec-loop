# Tasks

## 1. Preserve concurrent archive inspections

- [x] 1.1 Before changing production code, add the deterministic status regression from Decision 3 in `tests/workflow.test.ts`. Run it first and record that the old path releases the checkout and loses the spec-root hold when the other observer saves success. Cover the reverse order, different inspection, unrelated storage error with evidence already present and identical concurrent inspection, including one where a background `reconciliation` note is written or cleared between the observer's read and write. Assert the exact saved evidence, both holds and conflict or error reporting, including no spurious blocker on identical inspections.
- [x] 1.2 In `src/handoffs.ts` make only the identical inspection reusable atomically in `finish` as specified in Decision 1. Test the persistence boundary directly with identical inspections, an identical inspection after only the `reconciliation` or `quarantine` record changed, an altered detail despite a matching digest, a changed handoff alongside the matching inspection, changed intent and closed or confirmed records. Check the original conflict remains visible outside that one exception.
- [x] 1.3 Remove the broad catch and read-back from `reconcileIntent` in `src/loop.ts`. Rerun the focused races and ordinary success and settlement controls. Confirm stale observers cannot release, a fresh settled success still can, and the original errors reach status. Document the two status outcomes in `docs/reference/status.md` and run the direct docs test. Run the packaged content case on a disposable instance with its assertions unchanged.

## 2. Verify integration

- [x] 2.1 On the final candidate with the pinned Node version, run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test and strict OpenSpec change validation. Check strict spec validation and docs on an isolated archived copy with dependencies available. Record results.
- [x] 2.2 Exercise the complete packaged stock matrix on disposable instances, one case at a time in the foreground as needed. Record each result, including content, fresh and recovery. Keep existing assertions and receipt and recovery behavior unchanged.

## Workflow follow-up

- Confirm native archive and checkout release. Record verification timing per CONTRIBUTING.md.
- Commit the archived change locally and independently rerun the original conflicting-observer test in a disposable copy of that commit.
