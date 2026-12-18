# Design

## Context

A submission moves from `reserved` to `dispatching` in `records.dispatch` and to `acknowledged` in `records.acknowledge`. `launch` then verifies the acknowledged run (`verifyAcknowledged`) and binds it, or records `submissionDiagnostic` when the identity differs. While a dispatched submission has no trusted acknowledgement, `report` exposes `submissionHold`. `status`, an exact `advance` of the completed run, and the background pass (which reads status for an unbound handoff) can reconcile it later from exact evidence. `releaseStale` in `src/loop.ts` releases a blocker whose chain has a definitive unknown run or whose owner was deleted, after the history-free proof. Its only exclusion is an archive intent or hold.

## Decision 1: the quarantine record

Add `quarantine?: { at, reason: "ambiguous-dispatch" | "conflicting-identity", missing: string[], recheck: { command, instruction }, restored?: { at, evidence } }` to the handoff. A narrow `records.quarantine(id, change)` transaction writes only this field. Like `reconciliation`, it is ignored by whole-record comparisons, so live phase calls never conflict with it.

Recording rules:
- **Ambiguous dispatch.** When `status`, `advance` or a background pass reads a handoff whose submission is `dispatching` (no trusted acknowledgement), whose `leaseUntil` has passed, and whose reconciliation in that read found no exact evidence, record `ambiguous-dispatch` once. `missing` is the acknowledged run ID and the exact terminal completion notice. A record already present is left unchanged.
- **Conflicting identity.** When `verifyAcknowledged` finds that the acknowledged run differs from the reserved identity, record `conflicting-identity`, with the observed and expected environment in `missing`.

`recheck.command` is the owner status command. Its instruction names the evidence that would restore proof and the explicit resume.

## Decision 2: enforcement

- **Clearance.** Phase begin refuses a quarantined handoff.
- **Dispatch.** `records.dispatch` refuses a quarantined row explicitly.
- **Automatic paths.** `recoveryEligibility` returns ineligible, `advance` does not reserve a continuation successor, and the background pass submits nothing. It may still read status, so exact evidence can restore proof.
- **Status.** Status reports `quarantine`. The closeout disposition stays `pending`, and the existing submission hold stays visible.

## Decision 3: stale release exclusion

For a live owner, the unknown-run trigger of `releaseStale` returns "not released" before any proof runs for a quarantined blocker, and for one whose submission is `dispatching` or `acknowledged` but not yet bound. The guard reads the persisted record and does not depend on the lease having expired or on an earlier read having recorded the quarantine. The deleted-owner trigger is deliberately left alone. The canonical history-free settlement requirement already covers every run of a deleted owner, because deleting the owner ends every non-terminal run and deletes its workers, and the dispatch guard refuses new sends once the parent is deleted. Protecting such a handoff would also strand it: status, resume and close are owner-only, so no reachable route could release it.

What current code already does and what changes. While a resume or submission is unbound, `workflowId` is cleared, and `releaseStale` checks the unknown-run trigger only when `workflowId` is set. So an unbound `dispatching` or `acknowledged` handoff with a live owner is already refused on that trigger, and those cases only guard against regression. The behavior that changes is a quarantined handoff whose run was later bound for inspection through restored proof (Decision 4): its `workflowId` is set, so today an unknown run in its chain releases it. That case must fail on current code first. For a quarantined handoff the refusal names the quarantine reason and directs the caller to the owner status command or the explicit resume of that handoff, as the archive-intent exclusion does. An unbound `dispatching` or `acknowledged` handoff that is not quarantined keeps the ordinary claim conflict, which names the owner status command, so no new message is promised for it. A quarantine is recorded only by the reads in Decision 1, never by `releaseStale`.

## Decision 4: restored proof and reactivation

When exact evidence later binds the acknowledged run through the existing reconciliation (or definitively restores the predecessor), Loop records `quarantine.restored` with the evidence and keeps the quarantine. A bound run is kept for inspection, with no clearance. An explicit owner `resume` of a quarantined handoff refuses with the quarantine reason while `restored` is absent. Once it is present, resume removes the quarantine and proceeds under its existing guards, including settlement proof.

## Risks

- A quarantine whose evidence never returns keeps the workspace protected until the owner closes the handoff with the existing proof rules. Protection is preferred to release when execution may still be running.
- If the owner of a quarantined handoff is deleted, the existing deleted-owner release applies. That is safe because deleting the owner ends its runs, and it avoids a handoff that no reachable route could close.
