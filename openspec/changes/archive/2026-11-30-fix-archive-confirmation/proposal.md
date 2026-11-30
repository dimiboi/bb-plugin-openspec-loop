# Proposal

## Why

At revision `9b03b76`, handoff thread `thr_mxpa6nz66r` reported missing archive proof after host RPC reordered object keys in a populated, 19-entry baseline. That false inspection kept the physical spec root claimed and left the owner to interpret a stock workflow result to determine whether Loop had confirmed delivery.

## What Changes

- Give the same main-spec inventory the same Verify digest across capture, intent persistence and observation, including intents recorded before the fix.
- Identify missing proof, a recorded baseline digest mismatch, and a real on-disk spec difference separately. Give both digests for a baseline mismatch and the affected file for a content or mode difference.
- Lead owner status and completion reports with the Loop disposition and any inspection reason. Show stock execution status separately and identify explicit owner resolution as a distinct outcome.
- Exercise fresh confirmation and recovery after a lost native response through real host RPC against a populated spec tree. Check the invocation count and physical-root claim in successful and conflicting cases.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains transport-stable archive evidence and explicit owner-facing closeout dispositions.

## Impact

The change touches host evidence capture and reconciliation, Loop status, parent reporting guidance and closeout tests. It uses the existing intent format and native archive protocol. The separate stock CLI runtime and other worker-handoff changes are outside scope.
