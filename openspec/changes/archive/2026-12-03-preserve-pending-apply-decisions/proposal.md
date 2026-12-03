# Proposal

## Why

Once Apply records an owner decision, restoring the reviewed files can let the same attempt report completion and cause stock Workflows to dispatch Verify. Repeating the drift can replace the decision ID and invalidate the question the owner was asked to answer.

## What Changes

- Keep the original Apply decision and its evidence through repeated clearance requests and results, including exact restoration and persistent drift. Preserve valid process reports from the blocked call.
- Keep Apply blocked until a fresh owner-authorized bound attempt receives the answer. Preserve the Revise and independent Review gates for material changes and allow retries of transient blocks without a decision.
- Stop the supported workflow at Apply or Repair when the worker forwards Loop's accepted blocked verdict. Reject conflicting stock evidence at the existing clearance check.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` — extend Decisions in the change thread to cover a recorded Apply decision through retries and recovery.

## Impact

The change affects Loop phase handling in `src/loop.ts` and the focused and packaged stock tests for Apply and Repair.
