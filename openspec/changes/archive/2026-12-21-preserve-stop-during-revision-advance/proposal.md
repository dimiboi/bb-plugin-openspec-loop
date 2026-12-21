# Proposal

## Why

A deterministic test stopped delivery while automatic revision advance waited for a workspace snapshot. The delayed completion cleared the stop and dispatched Revise without authorization.

## What Changes

- Preserve a stop recorded before successor reservation, including on replay.
- Bind automatic advance to the completed predecessor so a delayed callback cannot resume a later run.
- Keep explicit owner resume, settled exactly-once completion and existing budgets.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` clarifies the stop and overlap scenarios in completion-driven revision recovery.

## Impact

The coordinator's revision reservation, focused workflow tests and the operator explanation of stop during advance. No new recovery policy or settings.
