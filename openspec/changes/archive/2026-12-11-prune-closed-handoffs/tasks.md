# Tasks

## 1. Monotonic closeout generation

- [x] 1.1 Add the `workflow_root_generations` table to `openHandoffs` in `src/handoffs.ts`, increment its counter in the `release` and `resolve` transactions, and make `rootGeneration()` read the counter with zero for a root that has none. Verify that the existing peer-closeout test in `tests/workflow.test.ts` ("Peer closeout changed") and the resolve test that asserts an unchanged generation still pass.
- [x] 1.2 Add a test in `tests/workflow.test.ts` where a peer completes a closeout during an archive gate and an older closed archive handoff on the same root is deleted before `reserve`. Verify that the gate still fails with "Peer closeout changed" and no archive hold is written.

## 2. Closure time and retention

- [x] 2.1 Set `closedAt` beside `closed = true` in the `abandon`, `close`, `release` and `resolve` transactions in `src/handoffs.ts`. Verify with a test that each of the four paths records a `closedAt` within the test's time window. In `close`, make the idempotent-repeat comparison of a handoff that already has an `ownerClosure` take the stored `closedAt`, for example `current({ ...expected, closed: true, closedAt: row.closedAt, ownerClosure: closure }, row)`, and update the whole-record assertion near `tests/workflow.test.ts:2697` to include `closedAt`. Verify that the simultaneous-close test ("old IDs retain the owner's disposition...") still returns identical dispositions with zero submissions.
- [x] 2.2 Add one prune helper in `src/handoffs.ts` that deletes rows where `closed` is 1 and `closedAt` is more than 30 days old, excluding handoffs referenced by `workflow_archive_holds`. Call it when `openHandoffs` opens the database and inside the `create` transaction. Verify with tests that a handoff closed 31 days ago is deleted on reopen and on create, one closed 29 days ago is kept, an open handoff reserved 31 days ago is kept with its claim, and a closed handoff referenced by a hold is kept.
- [x] 2.3 Verify with a test in `tests/workflow.test.ts` that after deletion, `status`, `close` and `resume` for the deleted handoff ID and its run ID report an unknown handoff and make zero submissions.

## 3. Open and latest handoff queries

- [x] 3.1 Replace `rows()` in `src/handoffs.ts` with `open()`, which selects only rows whose `closed` is not 1, and use it in `existing()`. Because `rows()` is removed, move every existing assertion that reads all rows through `store.rows()` in `tests/workflow.test.ts` and `tests/phase-preferences.test.ts` to a small test-only helper in `tests/fixtures/workflow-harness.ts` that runs `SELECT` on `workflow_handoffs` directly, so assertions that count or compare closed rows keep their meaning. Verify that those tests and the existing start, replay and claim-conflict tests in `tests/workflow.test.ts` and `tests/native-closeout.test.ts` pass, and add a test that a closed handoff for the same checkout does not block a new start.
- [x] 3.2 Add `latest(owner)` in `src/handoffs.ts`, selecting the owner's newest row by `rowid` with `LIMIT 1`, and use it for status without a handoff ID in `src/loop.ts`. Verify with a test that status without an ID returns the owner's newest handoff when it is closed and when it is open.

## 4. Spec and operator docs

- [x] 4.1 State the 30-day retention of closed handoffs in `docs/reference/cli.md` under `status` and `close`, and in the `owner-closed` reporting line of `skills/openspec-loop/SKILL.md`. Verify with `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 5. Integration checks

- [x] 5.1 Run `npm run typecheck` and `npm test` on the final candidate and verify both pass.
- [x] 5.2 Run `openspec validate prune-closed-handoffs --strict` and verify it passes.

## Workflow follow-up

- Archive the change after Verify clears it, which merges the spec delta into `openspec/specs/openspec-change-loop/spec.md`.
