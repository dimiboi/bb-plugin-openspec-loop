# Tasks

## 1. Parent handoff and completion reporting

- [x] 1.1 Update the packaged parent skill and README for bound active start and resume. Verify that both use the observed ID, stock status and phase or “phase pending”, surface the stock preview where available, and return by default. Expose the stock run phase through the existing Loop report if needed and verify the call-phase fallback. Check that explicit continuous monitoring and on-demand status remain available.
- [x] 1.2 Update the skill and README for terminal results, pending submissions, and matching completion notices. Check that terminal and completion reports use Loop's recorded disposition, inspection reason and separate stock execution status, that binding blockers take the existing recovery path with no new submission, and that duplicates and unrelated or superseded notices initiate no mutating control.

## 2. Stock lifecycle verification

- [x] 2.1 Extend the stock integration fixture and its parent agent to exercise the receipt through the installed server-dispatch path. Hold a live stage, observe that the bound run is active while its originating parent is idle, then let it continue and assert that BB's real completion delivery wakes that parent to report the matching recorded outcome. Ensure the fixture controller does not reconcile the archive before that report. Check owner-authorized resume through the same receipt path and verify that a repeated notice does not add a stock run or native archive invocation.
- [x] 2.2 Run the focused stock lifecycle case and affected recovery and inspection cases, plus `npm run typecheck`, `npm test` and strict OpenSpec change validation. Record the observed results for independent Verify.

## Workflow follow-up

- Have Loop independently review the plan before implementation and verify the implemented change before native OpenSpec archive.
- Confirm the recorded native archive outcome and main-spec update through Loop's existing proof checks.
