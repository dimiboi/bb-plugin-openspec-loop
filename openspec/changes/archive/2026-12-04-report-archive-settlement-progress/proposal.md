# Proposal

## Why

A routine Archive settlement wait currently looks like a blocked result. In a recorded successful closeout, the worker needed a second submission to satisfy the stock result schema. The owner also needs to know when the checkout is available for reuse after archive confirmation.

## What Changes

- Give new Archive calls a dedicated stock schema. Have the worker opt in to a Loop-issued `awaiting-writer-settlement` result and forward it verbatim. Keep the existing observation response for older live assignments.
- Preserve exact helper failure diagnostics. Use fresh disk evidence after settlement to confirm an archive or report discrepancies with the claims held.
- Report archive confirmation, checkout release, and stock execution status as distinct facts. Retain the settlement check before disk proof and the recheck before release. Recover a lost archive response with one native invocation across the original call and recovery.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` updates **Archive worker's next action** and **Owner-visible closeout disposition**.

## Impact

The inline stock workflow, Archive observation tool response, Loop status JSON, packaged skill, and README change together. Focused workflow and native tests and disposable packaged BB 0.51.0 cases exercise the update. Validation uses the repository-pinned Node runtime and isolated BB fixtures.
