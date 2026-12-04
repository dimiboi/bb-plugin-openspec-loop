# Tasks

## 1. Report settled Verify recovery

- [x] 1.1 Share the read-only strict checkpoint and settlement checks in `src/loop.ts` between owner status and resume. Extend `tests/workflow.test.ts` to verify the command for matching Apply, a blocker on changed inputs or pending decisions, and the existing behavior for archive intent and closed handoffs. Update the durable row during asynchronous assessment while retaining the same run and attempt, and verify any stale recovery advice is suppressed.
- [x] 1.2 Update the owning-parent instructions and README status guidance. Extend the packaged `verify-only` and `verify-fallback` cases to assert that the owner sees the strict command only for matching inputs and that the actual resume follows the reported route.

## 2. Report the single missing-exit decision

- [x] 2.1 Reuse the exact command witness and settlement checks to assess a candidate before acceptance. Preserve known writer diagnostics when there is no unique witness. Extend the owner-exception unit regression to verify the evidence, residual risk and empty rationale, plus refusal with a second command, live task, queued retry or incomplete history. Add a combined case with an absent or ambiguous witness and a live terminal session on the archived `error/error` worker, asserting run, call, worker and terminal details with both commands withheld. Include an older handoff and an existing audit.
- [x] 2.2 Update the owning-parent instructions and README with the owner decision and active-writer outputs. Extend the fixture parent's status reporting as needed and check the packaged `missing-exit` case shows the known task while active, then the exact candidate once the task settles.
- [x] 2.3 In the packaged settled and missing-exit cases, compare repeated owner status reads, stored handoff and claims, audit and dispatch count. Run the displayed missing-exit command unchanged through the CLI and assert rejection with no audit or submission. Verify that only explicit resume starts an independent Verify, explicit acceptance retains the missing exit through archive and release, and exact replay submits nothing.

## 3. Verify the integrated change

- [x] 3.1 With the repo-pinned Node runtime, run typecheck and unit tests, then run the packaged `verify-settlement`, `verify-only`, `verify-fallback` and `missing-exit` cases serially. Confirm existing blocker details, stock failure reporting and teardown alongside the new status assertions.
