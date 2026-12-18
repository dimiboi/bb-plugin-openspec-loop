# Design

## Context

`releaseStale` in `src/loop.ts` returns early for an archive intent. It then evaluates the deleted-owner trigger, and the unknown-run trigger only for a live owner. The quarantine and unbound-submission guard sits inside the live-owner branch, so a quarantined blocker with a deleted owner reaches the history-free proof and `records.staleRelease`. That transaction rechecks closure, intent and archive hold, but `current(expected, row)` ignores `quarantine`, so a quarantine recorded during the proof does not stop it.

`settle` binds a verified acknowledged run, or on a definitive rejection returns `{ ...predecessor, … }`, which replaces the row without its quarantine. Only `advance`'s exact-notice binding records `quarantine.restored`. `resume` removes a restored quarantine through `records.quarantine` before settlement, eligibility and input checks run.

## Decision 1: quarantine excludes both stale triggers

In `releaseStale`, right after the intent and archive-hold check, a quarantined blocker returns "not released" with the quarantine note, whatever the owner state. The existing live-owner guard for unbound `dispatching` and `acknowledged` submissions stays as it is. `records.staleRelease` also throws when the fresh row has a quarantine, so a quarantine recorded during the proof prevents the release. For a deleted owner, the refusal names the handoff, its quarantine reason and that the hold stays protected.

## Decision 2: restored proof on every exact restoration

In `settle`, when the row is quarantined:
- binding a verified run records `quarantine.restored = { at, evidence: "verified acknowledgement of run <id>" }` and keeps the quarantine;
- a definitive rejection carries the quarantine into the restored predecessor record, with `restored = { at, evidence: "definitive stock rejection: <diagnostic>" }`.

`advance`'s exact-notice binding keeps its current behavior. All three use one helper, so the evidence text is consistent. A restored quarantine still blocks clearance, dispatch and automatic submissions until an explicit resume commits.

## Decision 3: removal only when the eligible resume commits

`resume` no longer removes the quarantine up front. It refuses while `restored` is absent. With `restored` present, it runs its existing settlement, eligibility and input checks, and removes the quarantine inside the same `records.update` transaction that reserves the new attempt. Any failure before that leaves the quarantine unchanged. Each owner still has at most one open delivery, so no competing delivery check is needed yet. The same-parent admission increment adds it.

## Risks

- A deleted owner can never resume, so a quarantined handoff whose owner was deleted stays protected indefinitely. The reviewed plan accepts that when evidence or authority never returns.
