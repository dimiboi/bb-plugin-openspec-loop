# Proposal

## Why

A resumed OpenSpec Loop handoff can release its checkout after the latest attempt settles while an earlier worker still has a queued retry or active background work. The workflow harness reproduced that release and a subsequent start in the same checkout.

## What Changes

- Require `bb openspec-loop close` to verify settlement across the bound run and every predecessor in stock Workflows history, including for handoffs resumed before this change.
- Account for attributed workers across those runs, including replaced, hidden, and archived workers. Keep the checkout claimed when required history or worker evidence is unavailable or shows pending work.
- Identify the blocking run, call, and worker when known. Allow the owner to close and start a different change in the checkout once all settlement gates pass.
- Keep the existing resume behavior and archive-intent inspection route. Defer a separate owner recovery path for unavailable evidence.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` extends the owner closure requirement to cover all attempts in the bound handoff's stock resume chain.

## Impact

The close-time checks in `src/loop.ts` will use complete stock history by ID and existing BB worker inventory and detail APIs. Regression coverage will extend the workflow harness in `tests/workflow.test.ts`. Existing handoffs use the same persisted records.
