# Proposal

## Why

Automatic retry clearance checks only the earlier call's currently recorded worker. When a stock restart replaced that call's worker, an earlier archived worker of the same call can still hold a queued retry, and the retry worker is cleared to write anyway. In an in-memory reproduction, clearance was granted both with the queued retry and with an empty queue. This breaks the reviewed interrupted-delivery plan's rule that every earlier worker of a retried or replaced call is checked before new write clearance.

## What Changes

- Retry clearance for a failed or refused Review, Revise, Apply, Repair or Verify call checks every worker stock attributes to the earlier call. This covers archived or hidden replacements and calls with no provider retry attempts, not only the recorded child.
- While any of those workers is unsettled, clearance stays pending inside the existing 10-minute window and is denied after it, with a diagnostic naming the run, call and worker.
- A regression test and a queue-empty success control lock this in.

This is a standalone increment of the broader interrupted-delivery plan. Submission durability and the later increments build on it, but they do not follow it unchanged. The open `recover-interrupted-delivery` change also has a MODIFIED block for "Automatic retry of a failed worker call". A MODIFIED block replaces the whole requirement on archive, so that block must carry this change's scenario "A replaced earlier worker still has queued work" (see Workflow follow-up).

## Workflow follow-up

Outside the tracked tasks, and before `recover-interrupted-delivery` archives: reconcile its MODIFIED "Automatic retry of a failed worker call" block so it keeps the scenario "A replaced earlier worker still has queued work". This is planning work on that change, done in its own Revise phase after this change archives. It is not an Apply task here, because this change's tasks must not touch that change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Automatic retry of a failed worker call requires every earlier worker of the call to be settled before retry clearance.

## Impact

Code: `src/loop.ts`, in retry clearance (`retryGate`), reusing the existing worker inventory and settlement proof. Tests: `tests/workflow.test.ts` with its shared harness. No schema, CLI, status, docs page or dependency changes.
