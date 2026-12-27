# Proposal

## Why

During a live Review, an overlapping status read can observe a competing turn or input after a worker action or Stop has read clean BB events. The original dispatch identity can still match, allowing the stale action to proceed. Matching observations of the original dispatch can also make an eligible action fail.

## What Changes

- Require fresh action-specific proof and recheck the latest saved facts before granting clearance, accepting a new phase result, authorizing native Archive or claiming a cancellation.
- Preserve competing activity observed for the attempt. Allow compatible observations of the original dispatch to coexist with fresh proof, and require sufficient evidence for each action.
- Preserve the distinction between an exact queued target and an active turn. Save owner Stop even when cancellation is ineligible, and document the thread-wide BB cancellation boundary.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers concurrent live phase authority and the exact Stop target.

## Impact

The change is limited to the Loop paths that observe BB dispatch and commit the affected decisions, their focused controls and the associated documentation. Use the existing SQLite store, one phase per run, fixed parent advancement, independent settlement and Archive disk proof. Scope excludes a global mutex, new retry machinery, event-specific bypasses and a broader workflow redesign.
