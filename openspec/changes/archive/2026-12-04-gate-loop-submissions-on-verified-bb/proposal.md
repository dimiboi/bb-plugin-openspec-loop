# Proposal

## Why

BB can load Loop on newer versions where the stock worker inventory contract has yet to be verified. Loop can currently reserve and submit work on those versions, leaving the owner with a claimed checkout that Loop cannot prove safe to release.

## What Changes

- Keep the package loading floor at BB 0.51.0 and Plugin SDK 0.6.216. Require the exact server version qualified for stock worker inventory, currently BB 0.51.0, before reserving or submitting fresh work. Check resume before it can record a scope decision.
- Keep exact replay and status-only resume available. A retry through a different explicit checkout path returns the original handoff when the owner, pinned host, complete canonical workspace and remaining request options match. Preserve the stored request.
- Report the detected server version or an unavailable lookup, the verified version, and any claims retained by the affected handoff. Preserve saved receipts and outcomes. Keep the existing worker inventory proof and the independent moved-environment rejection check.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` — qualify new stock submissions, recognize canonical checkout aliases on replay, and report version blockers during submission and settlement.

## Impact

The change affects Loop admission, handoff lookup, and owner diagnostics. Update the operator guidance and verify the behavior in the existing test harness and disposable stock fixture.
