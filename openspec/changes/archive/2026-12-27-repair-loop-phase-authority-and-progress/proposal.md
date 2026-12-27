# Proposal

## Why

Replaying a checker result can bypass a required stop, conflicting live turn evidence can grant authority, and an answer about interrupted work can adopt edits that appeared after inspection. Late completion evidence and bookkeeping receipts can also leave otherwise eligible work held, while status and progress sometimes describe the same attempt differently.

## What Changes

- Accept a worker judgment once per exact call. Preserve its checker round and any stop on replay, and require uniquely attributable live turn evidence for clearance, result intake, and native Archive authorization.
- Require explicit adoption of the inspected interrupted baseline. Resume from a restored trusted baseline or a matching accepted Review finding when Revise never received a grant.
- Record thread archival independently of exact terminal evidence. Let an exact late terminal event settle the original attempt once the existing writer checks pass.
- Use one transactional evidence comparison that tolerates independent notice and cleanup bookkeeping while preserving claims and rejecting changes that invalidate a proof.
- Let owner Stop reach an individually verified live or queued child during an inventory outage. Keep cancellation uncertain when the exact queue witness is unavailable.
- Report typed permission, failure, and decision facts consistently. Show queued versus running work, the assignment label, and the saved outcome in progress. Keep the passive closeout card to typed reasons and direct the owner to exact CLI inspection for details.
- Remove the Archive worker's redundant observation acknowledgement. Keep the one-shot native helper, attributable helper failure, and settled owner-side disk proof.
- Require structured attribution for trial interventions and access failures, with unknown evidence surfaced explicitly in the sanitized report.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers phase authority, acceptance, recovery, cancellation, closeout, and operator status.
- `bb-test-trials` covers evidence attribution and privacy in contributor trial assessments.

## Impact

The changes touch Loop's native executor, coordinator, handoff store, CLI, worker instructions, progress projections, and offline verification fixtures. **BREAKING** An interrupted-baseline hold requires an explicit action bound to the inspected fingerprint. The worker-only Archive `observe` action and free-text passive card detail are removed. Cooperating parent authority, native disk proof, and full writer settlement for release remain the governing contracts.
