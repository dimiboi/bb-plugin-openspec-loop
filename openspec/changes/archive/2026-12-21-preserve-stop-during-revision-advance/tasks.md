# Tasks

Apply and Repair reproduce and fix, then run focused regressions, the relevant success path and cheap checks. Independent Verify checks the final diff against this brief and runs the full CONTRIBUTING.md checklist once on the final candidate, including deterministic stock. Use pinned Node for commands and children, a scratch build for read-only Verify, attached foreground commands with sufficient time and teardown. No live model trials.

## 1. Preserve the stop during revision advance

- [x] 1.1 Keep the existing advancement race test in tests/workflow.test.ts. Add a failing variant that pauses the snapshot hook during advance, completes owner stop and releases the snapshot. Prove the stop persists without a Revise reservation or dispatch through replay and explicit eligible owner resume still works.
- [x] 1.2 Bind automatic advance to the original completed predecessor at the existing atomic reservation in src/loop.ts. Test a delayed callback when another successor wins. Verify one settled successor on normal advance and overlap, unchanged checker progress and revision allowance. Clarify stop during advance in operator guidance and run the docs test.
