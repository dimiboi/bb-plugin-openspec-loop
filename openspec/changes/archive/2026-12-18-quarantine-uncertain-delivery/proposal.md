# Proposal

## Why

Some deliveries end with evidence Loop cannot resolve. A dispatched submission may have lost its acknowledgement and never produced an exact completion notice, or an acknowledged run may belong to another identity. Today such a handoff is only reported as a submission hold. Nothing marks it as uncertain across restart. And the stale-claim release at start can close it as `stale-released` when a run in its chain expired from Workflows. For a quarantined handoff whose run was later bound for inspection, that releases the checkout while the run may still be working in it. (A deleted owner is different: deleting the owner ends its runs and deletes its workers, so the existing history-free proof stays authoritative there.) Background reconciliation now runs unattended, so the uncertain state must be explicit and must block every automatic path.

## What Changes

- **Recording.** Loop records a quarantine on a handoff when a dispatched submission still has no trusted acknowledgement or exact completion evidence after its lease expired and a reconciliation recheck found none. It also records one when an acknowledged run's verification finds a conflicting identity. The quarantine names the reason, the missing evidence and the recheck route, and survives reload.
- **Enforcement.** A quarantined handoff gets no phase clearance and no automatic submission from `advance`, infrastructure recovery, revision continuation or a background pass. Its checkout, change and archive hold stay protected, and status reports it.
- **Stale release.** For a live owner, the unknown-run trigger of stale-claim release at start never releases a quarantined handoff, or one whose submission is `dispatching` or `acknowledged` but not bound, and never runs the history-free proof for it, even before the lease expires or any read recorded a quarantine. The caller is directed to inspection or the explicit resume of that handoff. The deleted-owner trigger is unchanged: it stays under the existing history-free proof, because no run of a deleted owner can keep working.
- **Restored proof.** Exact evidence arriving later binds or restores through existing reconciliation and is recorded as restored proof, without reactivating delivery. Explicit owner resume reactivates only with restored proof.

Out of scope: a second delivery for the same parent on a disjoint workspace, multiple-record status, archive evidence and the card (later increments).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Worktree ownership boundary gains "A handoff is quarantined". Release of stale claims at start excludes quarantined handoffs and gains "A blocker is quarantined".

## Impact

- `src/handoffs.ts`: the quarantine record and its writer, and the dispatch guard.
- `src/loop.ts`: recording in reconciliation paths, the guards in clearance, `advance`, recovery and the coordinator, `releaseStale`, `resume` and status.
- `tests/workflow.test.ts`.
- `docs/reference/status.md` and `docs/guides/close-out.md`.
