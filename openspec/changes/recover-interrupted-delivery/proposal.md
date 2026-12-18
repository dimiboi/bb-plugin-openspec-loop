# Proposal

## Why

After a network failure, two archived Verify workers could keep a checkout locked even though BB had recorded both terminal failures, every command exit and a decision against further provider retries. Sleep, restart or a missed completion can also leave the parent responsible for reconstructing what happened, sometimes after the evidence it needs has expired.

## What Changes

- Separate proof that a worker finished from permission to reuse a verdict. Recover eligible existing handoffs without sending messages to failed workers or changing their state.
- **BREAKING** For newly authorized deliveries, allow bounded automatic continuation within the approved scope after a proven infrastructure interruption, even if the parent misses completion. A failed retry still ends its stock attempt. A later successor requires fresh checks. Existing handoffs keep their current authorization.
- Persist submission progress and predecessor evidence across crashes. Account for dispatches that fail before clearance. Coordinate retries with BB, back off during outages and preserve explicit stops.
- Reuse an unchanged accepted Apply checkpoint for fresh independent Verify. Reassess partial work before granting another writer access. Keep owner decisions, model choices, scope limits and independent verification in force.
- Reconcile interrupted archive from saved evidence and disk, including a controlled inspection path when history expires. Never repeat a possibly started native archive.
- Quarantine ambiguous work while retaining its resource claims. Allow the same parent to work on an independent checkout and planning root. Show the cause, checkpoint and next action in status and the read-only closeout card.
- Exercise interruptions and races with deterministic tests and isolated BB trials.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers recovery authority, worker settlement, submission and retry accounting, checkpoint selection, interrupted archive, ownership and reporting.

## Impact

The plugin server, Loop coordinator, SQLite handoff store, Workflows adapter, phase assignments, settlement checks, host evidence, CLI, composer card, parent skill and operator guides change together. Test coverage extends the existing workflow harness and disposable stock cases. No external service, provider change, BB fork or new runtime dependency is planned. Delivery still ends at verified native archive and checkout release.
