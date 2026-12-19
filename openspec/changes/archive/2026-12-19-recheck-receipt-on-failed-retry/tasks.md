# Tasks

## 1. Retain the proof required for clearance

- [x] 1.1 Before editing production code, add and run the three regressions from Decision 4 in `tests/workflow.test.ts`. Show the original begin refuses and the failed call's replacement incorrectly clears for Apply, Verify and initial direct Verify. Also show a valid predecessor allows a settled replacement to complete Apply and Verify.
- [x] 1.2 Correct predecessor selection and authentication for full receipt retries in `src/loop.ts`. Run the focused tests and check the rejected handoff and grants are unchanged. Exercise routing or identity tampering, missing proof and reload. Cover a legitimate first-call replacement, accepted lost returns, blocked retries and worker settlement. Preserve existing legacy and single-phase checks.
- [x] 1.3 Revalidate the complete direct Verify checkpoint until the first grant in the bound receipt attempt. Run the direct entry regression and controls for changed inputs, valid initial replacement, later retry after clearance and repair followed by fresh Verify. Keep the existing recovery and archive tests intact.
- [x] 1.4 Update `docs/reference/phases.md` to explain proof after a failed clearance request and when the entry checkpoint applies. Verify the direct docs test passes.

## 2. Verify integration

- [x] 2.1 On the final candidate using the pinned Node version, run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test and strict change validation. Verify strict spec validation and docs on an isolated archived copy with dependencies available. Record results.
- [x] 2.2 Run all 17 default packaged stock cases on disposable instances, individually in the foreground as needed. Record each result, including fresh, recovery, content, direct Verify, fallback, missing exit and settlement. Do not relax any assertions.

## Workflow follow-up

- Confirm native archive and checkout release. Report verification timing per CONTRIBUTING.md.
- Commit the archived change locally, then independently rerun the three failed-return regressions and valid retry control on a disposable copy of the commit.
