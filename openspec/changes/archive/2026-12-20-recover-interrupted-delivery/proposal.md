# Proposal

## Why

Loop can now recover interrupted deliveries even when a parent misses a completion notice. Owners still have to reconstruct the checkpoint, deadline and next action from several status fields, and the composer shows only the reason for the hold.

## What Changes

- Add a read-only recovery summary to status, retaining every existing field and using current recovery advice when it differs from saved evidence.
- Show saved recovery details under the owner's existing closeout reason, including when the host is offline.
- Align operator guidance and parent instructions with the recovery actions. Exercise restart and stop against a disposable BB instance with a missed parent response.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` gains recovery details in Automatic recovery steps in status and Owner closeout card.

## Impact

The summary is shared by the coordinator and composer card. The status reference, guides, parent skill, test fixtures and stock integration cases change with them. The archived recovery increments already cover settlement, dispatch, retry policy, reconciliation, archive protection and quarantine. Preserve their behavior and the verified receipt protocol. No new dependency or persistent state is needed.
