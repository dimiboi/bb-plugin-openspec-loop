# Proposal

## Why

An owner stop records `cancellation: { runId, requestedAt }` before it sends the stock request, and a record without `error` counts as done. If the process crashes, hangs or reloads while the request is in flight, the request may never reach stock. The record still looks complete, and no later `status`, `stop`, `advance` or `resume` sends it again, so the stopped run keeps running indefinitely. The background coordinator in the next increment would inherit this orphan, so it must be closed first.

## What Changes

- A cancellation is persisted as `pending` under a bounded claim before it is sent, and becomes `acknowledged` only when stock answers.
- An unexpired claim is reused: concurrent checks send nothing more.
- After the claim expires, or after a reload, a reconciling path rechecks the run in stock. A cancelled or terminal run clears the record. The same still-running run of the still-stopped handoff gets exactly one new request. An acknowledged request is never resent.
- A late response from a superseded request cannot change the newer record.
- Status shows whether the cancellation is pending or acknowledged.

Out of scope: background scheduling, startup and worker-event reconciliation (the next increment), quarantine and card work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Run control and recovery, scenario "A stop competes with recovery", covers a cancellation interrupted before stock answers.

## Impact

- `src/handoffs.ts`: the cancellation record and its claim transaction.
- `src/loop.ts`: `cancelRun` and `reconcileCancellation`.
- `tests/workflow.test.ts`: crash, concurrency and late-response regressions.
- `docs/reference/status.md`: the `cancellation` field.
