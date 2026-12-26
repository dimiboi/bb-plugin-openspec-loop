# Tasks

## 1. Detect blockers in the focused Archive waits

- [x] 1.1 Add offline regressions through the stock wait paths using a controlled clock, trace records and stock history. Replay Verify with a held checkout while expecting failed Archive dispatch and post-resume Revise with a held checkout while expecting successful Archive. Reproduce the full deadline on the old logic and verify both cases now fail as settlement blockers before the next poll.
- [x] 1.2 Bind the two waits to the acknowledged submission or resume and its exact predecessor. Verify fresh per-phase attempts and matching Loop binding and stock predecessor. Cover wrong parent, handoff, attempt, notice, injected report, a stock-only fork, a stale blocker with a proven successor in both record orders, and unavailable history.
- [x] 1.3 Replay a transient gate error followed by clearance, ordinary `settling`, and an idle wait with sleeps and history calls bounded by the original deadline. Preserve `failedDispatch` with zero calls and a held checkout. Replay held Archive `settling` followed by release on the same run and attempt with one native invocation. Assert no additional corrective or archive commands.
- [x] 1.4 Reproduce a conflicting binding beyond the trace limit in both Archive waits. Require a complete read to pass, allow a partial append to finish and preserve an earlier blocker.

## 2. Report failure from passive evidence

- [x] 2.1 Resolve the saved Archive escalation through the exact current acceptance before the fixture move and report failure from the explicit close's exit. Replay the persisted acceptance shape, legacy and structured scan denials, and an unrelated close error. Preserve owner close and idempotent close controls on success, and assert no follow-up close after refusal.
- [x] 2.2 Capture the first failure before teardown and emit a bounded allowlisted summary afterward. Exercise a complete blocker followed by a partial trace, a failed optional history read, a late successor, and a secondary cleanup failure. Test diagnostic allowlisting for both Linux forms, including unknown codes and private suffixes. Check both CLI output streams after failed history and setup subprocesses for sentinel credentials, paths, PIDs, private identifiers and raw diagnostics. Assert nonzero exit, separate cleanup, unavailable coverage, passive reads and preserved signal exit behavior.
- [x] 2.3 Document the focused cases' evidence fields and outcome distinctions in the contributor guide. Check the examples against offline replay output and run the pinned documentation test.
- [x] 2.4 Verify that an unreadable poll preserves prior progress. Distinguish submission and Apply timeouts, answer and resume failures, and a failed fixture move after the saved Archive escalation.

## 3. Verify the integrated harness

- [x] 3.1 Run the offline Python harness suite and strict OpenSpec validation with the pinned Node on PATH. Check the candidate diff for test-only behavior changes and verify that the stock harness still lists all cases.
- [x] 3.2 Use the ordinary hosted stock checks for the three affected cases and existing controls, including `fresh`. Record whether any failure exposed the blocking run before the wait expired. Leave the historical trigger open if ordinary runs provide no evidence for it.

## Verification notes

- Both incident replays exhausted the old wait at 120.3 simulated seconds. The new waits identified the exact Verify and resumed Revise blockers before their first polling sleep.
- The persisted Archive acceptance and failing fixture setup reproduced both issues found in review before the fixes. The close replays now check the saved acceptance, fixture move and follow-up command order. Both CLI streams pass the setup and history privacy checks.
- Pinned Node checks passed for all 132 offline Python tests, including 12 focused stock tests, five documentation tests, strict OpenSpec validation and the stock case listing. Service-dependent tests belong to hosted verification.
- Hosted verification passed all 15 stock cases, including the three focused cases and the fresh delivery control. The full Python harness passed all 137 tests. No hosted failure exercised the early blocker report in this run. The offline replays cover that path, and the historical trigger remains unknown.
