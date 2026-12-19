# Proposal

## Why

Two observers can check the same archive intent and disagree about the files. If one saves success while the other sees a discrepancy, the second can currently release both holds despite its failed write and conflicting evidence.

## What Changes

- Restrict reuse of a concurrent result to an identical inspection for the same intent on an otherwise unchanged open handoff. Decide this atomically when saving the observation.
- Surface conflicting writes and persistence failures to the stale observer. Preserve the winning evidence and prevent that observer from releasing the checkout or physical spec root.
- Retain the normal settled success path and the existing content check in the packaged stock tests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` clarifies how Interrupted native archive handles concurrent observations and failed writes.

## Impact

The change affects archive reconciliation in `src/loop.ts`, persistence in `src/handoffs.ts`, workflow regressions and the status reference. It keeps existing records, receipt and recovery protocols, settlement checks and native archive authority intact. It requires no migration, dependencies or new commands.
