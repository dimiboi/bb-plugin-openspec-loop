# Proposal

## Why

The Whisparr archive finished successfully, but Loop held the checkout and spec root because OpenSpec versions differed by one blank line in a newly generated canonical spec. The parent then read the worker's earlier waiting result as a current settlement blocker and kept polling after Loop had reported inspection.

## What Changes

- Confirm an otherwise proven archive when the sole content difference in an eligible new canonical spec is one optional blank line after its top-level `## Purpose` heading. Prove the variation against the recorded expected hash in memory.
- Apply the same proof to open recorded intents when the owner checks status after settlement, including intents recorded before the change. Preserve inspection for all other content, layout, mode, evidence, and settlement discrepancies.
- Make the current Loop disposition and settlement evidence determine the parent's closeout report and next action. Identify the stock worker's waiting result and recorded process IDs as historical evidence.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` recognizes the proven archive formatting variation and distinguishes a current closeout blocker from the stock worker's earlier result.

## Impact

- Affects host-side archive reconciliation, the parent skill, operator guides, and closeout regression tests.
- Uses the existing archive intent and status fields, with the same owner controls and release proof.
