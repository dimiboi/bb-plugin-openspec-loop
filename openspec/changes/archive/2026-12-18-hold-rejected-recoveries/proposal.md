# Proposal

## Why

After a dispatched recovery successor is definitively rejected by stock, Loop restores the predecessor binding and keeps the budget slot charged. But the restored record still satisfies recovery eligibility at the same due time. Replaying the same completion notice, or a repeated `advance` after a reload, dispatches the rejected transition again and spends another slot. Two replays of one notice burn two slots for one completed run. This must be closed before scheduled and startup triggers start replaying notices unattended.

## What Changes

- A completed run whose dispatched recovery successor stock definitively rejected never gets another automatic recovery dispatch. Replaying its notice, a repeated `advance`, a reload or a status read launches nothing and charges no slot.
- The reply and status for that run report an owner action: the retained rejection diagnostic and the explicit `resume` command, not a scheduled or due recovery.
- Explicit owner resume stays available. It follows ordinary routing and does not charge the recovery budget.
- A new deferred failure on an actual successor run gets its own deadline, measured from that successor's failure, and may still use the remaining budget.

Out of scope: background scheduling, startup and worker-event reconciliation (the next increment), quarantine and card work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Automatic retry of a failed worker call gains a scenario for a stock rejection of a dispatched recovery.

## Impact

- `src/loop.ts`: `recoveryEligibility` (and through it `recover`, the dispatch-time recheck and status advice).
- `tests/workflow.test.ts`: the bounded infrastructure recovery tests.
- `docs/reference/status.md` and `docs/guides/review-repair-resume.md`: owner guidance after a rejected recovery.
