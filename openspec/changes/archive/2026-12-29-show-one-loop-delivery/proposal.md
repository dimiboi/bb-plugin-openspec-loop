# Proposal

## Why

One delivery can generate a separate chat preview for every review, revision, repair and retry. Following it requires piecing together old messages, the active worker and a separate list of holds, and earlier results can disappear while their attempts remain available.

## What Changes

- **BREAKING** Replace per-attempt preview directives with one handoff directive on the winning start receipt. Preserve immutable run IDs and exact execution evidence on subsequent receipts and inspections.
- Show a live delivery summary, expandable ordered history and exact attempt details. Keep open work easy to find above the composer after a reload, a long conversation or a lost launch reply.
- Retain earlier outcomes and clearance refusals through normal handoff retention. Show safe facts in the app and make full diagnostics available through the owning parent.
- Keep routine transitions quiet while preserving explicit parent advance, requested updates, actionable holds, decisions and the final closeout report.
- Verify the actual packaged UI alongside BB worker evidence, including stale controls and coexistence with Workflows.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` defines a delivery preview, exact historical selection, receipt semantics and parent reporting.
- `bb-test-trials` distinguishes transcript, rendering, execution and closeout evidence across attempts.

## Impact

Changes touch Loop admission and reporting, saved handoff evidence, app RPC, progress views, the parent skill, operator guides and contributor trials. They use the existing BB and OpenSpec prerequisites. This work preserves phase assignments, settlement, permissions, cancellation, archive authority and the owner decision path.
