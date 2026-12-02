# Proposal

## Why

Workers have appended test observations to reviewed task lists and documented repairs in an approved design. Loop then requires an owner decision and another plan review even when the implementation already satisfies the approved criteria.

## What Changes

- Tell every Apply and Repair worker to preserve reviewed planning artifacts. The sole permitted plan edit is marking an existing task complete in `tasks.md`.
- Direct workers to put implementation notes, repair details and test evidence in their phase result. A necessary plan revision goes to the owner before the worker edits the plan.
- Verify the instructions delivered on initial Apply, repair after Verify findings, and repair resumed with outstanding findings.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` — make the reviewed-plan editing and reporting rules explicit in each implementation assignment.

## Impact

The change affects the packaged worker prompt in `src/workflow.ts` and its workflow tests. The existing plan comparison and owner decision path enforce the reviewed baseline.
