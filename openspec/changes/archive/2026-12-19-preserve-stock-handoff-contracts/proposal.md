# Proposal

## Why

A retry can gain durable clearance when the live stock history loses a required predecessor, even if the request later reports an error. A successful owner stop also loses the response that stock returned, breaking clients that read the cancellation result.

## What Changes

- Prove required predecessor history at both live checks and prepare the clearance response before recording authority. Reject missing proof without changing the handoff.
- Return the actual stock response fields for an owner stop that dispatches successfully, alongside the existing Loop report. Preserve cancellation safeguards and keep ordinary status unchanged.
- Verify both contracts with focused regressions, the default stock matrix and the existing opt-in test for a server without Node or the BB CLI on its search path.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` clarifies Canonical verdict equivalence for incomplete live history and Stock CLI invocation context and errors for the owner stop response.

## Impact

The affected code is the phase and cancellation handling in `src/loop.ts`. Check the stock adapter and CLI consumers, add coordinator regressions and update phase and status guidance. Keep the existing storage format, receipt protocols, settlement, retry policy and archive gates. Leave the packaged integration tests unchanged.
