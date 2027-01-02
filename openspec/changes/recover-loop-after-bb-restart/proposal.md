# Proposal

## Why

A BB restart during Review left an interrupted worker in an error state that prevented the owning parent from resuming. In a separate experiment, restarting the server after BB saved a successful turn but before Loop recorded completion left the delivery waiting silently until the parent inspected it.

## What Changes

- On plugin load, inspect unfinished attached attempts once. Recover exact completions and notify the owning parent through the existing notice path. Leave advancement, recovery and final archive reconciliation to the parent.
- Allow explicit recovery of a proven infrastructure interruption once Loop has accounted for the original turn, every possible retry or restart continuation and all remaining work. Preserve the interruption and any partial edits for independent review.
- Suspend an existing full-delivery grant through a proven infrastructure interruption. Carry it forward only on safe, explicit recovery by the owning parent. Stop, cancellation, manual or ambiguous interruptions and closure still revoke it. A limited delivery stays limited.
- Exercise both restart boundaries in disposable BB with scripted workers. Distinguish what recovered on its own from what required a parent command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` — recover missed completions on load and govern settlement and delegated authority after an interrupted turn.
- `bb-test-trials` — prove restart behavior from passive observations, then verify explicit recovery and compare it with uninterrupted delivery and manual Stop.

## Impact

The change affects Loop's server entry, execution evidence, worker cleanup and settlement, continuation reporting, parent instructions, operator guides and existing test harnesses. It uses the existing handoff, BB events and CLI controls. It adds no automatic retry, polling service, setting or new user command.
