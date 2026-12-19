# Proposal

## Why

A worker can fail before returning a refusal from Loop. Its replacement can then obtain clearance despite the same invalid predecessor receipt or a failed direct Verify checkpoint, giving an unproven result authority to advance delivery.

## What Changes

- Authenticate the actual predecessor on failed-call retries in full receipt runs. A failed worker cannot erase a refused or missing check.
- Require the complete entry checkpoint until direct Verify first receives clearance, including a replacement after a failed refusal.
- Retain valid first calls, settled retries, accepted results with lost returns, later verification rounds and the existing refusal, input and recovery boundaries.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` clarifies Canonical verdict equivalence on retry and Direct Verify from accepted Apply evidence before the first clearance.

## Impact

The change is local to clearance in `src/loop.ts`, coordinator tests and phase guidance. It keeps existing saved handoffs, protocol versions and run history. Legacy full verdicts, single-phase acknowledgements, retry budgets, settlement and archive authority remain unchanged.
