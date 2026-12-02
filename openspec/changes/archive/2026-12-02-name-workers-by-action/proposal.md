# Proposal

## Why

After Verify cleared `return-after-workflow-handoff`, its Archive worker appeared as `Implementer · return-after-workflow-handoff`. With the phase heading collapsed, that reads like another implementation pass. Likewise, `Author` covers both writing a proposal and revising one.

## What Changes

- Title each new worker with one action verb, a colon, one space and the exact change name. Use the phase verb for Propose, Review, Revise, Apply, Verify and fresh Archive assignments.
- Use `Repair` for Apply assignments that receive verification findings and `Inspect` for an Archive assignment dispatched to observe an earlier attempt.
- Apply the format at worker creation. Cached history keeps its original titles, and the parent continues to report `Confirmed archive` and `Owner inspection` as outcomes.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` — update “Worker thread titles at creation” to identify the assigned action.

## Impact

The change affects the worker title passed to stock Workflows in `src/workflow.ts` and the title assertions in `tests/workflow.test.ts`. Existing phase identifiers continue to govern dispatch, permissions, verification and archive clearance.
