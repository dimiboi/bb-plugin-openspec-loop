# Proposal

## Why

BB Workflows runs independently once Loop verifies the binding and already delivers completion to the originating thread. The owner wants the parent to return control after a short launch receipt and wake when there is a recorded outcome to report.

## What Changes

- After start or owner-authorized resume returns a bound active run, the parent reports the run ID, stock status and observed phase, or says that the phase is pending. It surfaces the stock preview when available and ends the turn by default.
- Keep owner-requested continuous monitoring and on-demand status. Use the existing outcome report when the run is already terminal, and preserve the pending-submission blocker and recovery behavior when binding is unproven.
- When BB delivers completion, the origin looks up the matching handoff and reports Loop's disposition, any inspection reason and the separate stock execution status. Duplicate deliveries can repeat the recorded report.
- Extend the stock integration fixture to verify that the server-dispatched run continues after the launching parent becomes idle and that stock completion wakes the origin to report the outcome.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` covers the parent launch receipt, turn return and completion report.

## Impact

The packaged `openspec-loop` parent skill, README, existing OpenSpec capability and stock integration fixture change. Reuse the existing server-side dispatch, owner controls, completion delivery and proof for native archive.
