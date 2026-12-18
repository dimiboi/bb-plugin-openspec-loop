# Design

## Context

`launch` in `src/loop.ts` sends a reserved recovery successor. When stock definitively rejects the resume, `settle` restores the retained predecessor record, sets `rejectedResume`, and keeps the current `recoveryBudget`, whose slot for that transition names the completed run (`slots[].run`) and carries `dispatchedAt`. The restored record is bound again to the completed run, and its confirmed deferral step still has the original `dueAt`. `recoveryEligibility` therefore returns `eligible` on the next `advance` of the same run, and `recover` reserves and dispatches a second successor from it.

A successful dispatch rebinds the handoff to the successor run, and a lost acknowledgement leaves the record held in `dispatching`. So a dispatched slot naming the currently bound run arises only from a definitive post-dispatch rejection.

## Decision 1: one automatic dispatch per completed run

`recoveryEligibility` returns `ineligible` when `recoveryBudget.slots` holds a dispatched slot (`dispatchedAt` set) whose `run` is the bound completed run. The reason names the rejection, including the retained `rejectedResume.diagnostic` when present, and tells the owner to resume explicitly.

The check sits in the one shared eligibility decision, so `recover`, the dispatch-time recheck (`recoveryRefusal`) and the status advice all use it. It runs before any worker-event read or settlement proof, so a replay reads nothing and charges nothing.

Alternatives considered:
- Clearing or moving the deferral step's `dueAt` would make the run schedulable again later and still spend slots on a transition stock already refused.
- Checking only `rejectedResume` would miss a rejection recorded before the field existed on the restored record and is broader than needed. The slot is the exact record of the spent transition.

## Decision 2: explicit resume and successors are unchanged

Explicit owner resume is not a recovery submission. It reserves with reason `resume`, adds no slot and follows ordinary routing. When a successor run later ends on its own deferred infrastructure failure, its deferral step and due time come from that run's failed call. Eligibility keys on the bound run, so the earlier rejected slot does not block it, and the remaining budget applies.

## Decision 3: owner guidance

The status advice for the rejected run becomes `recovery.kind: "resume"` with the rejection reason, through the existing ineligible branch. `docs/reference/status.md` (the `rejectedResume` row) and `docs/guides/review-repair-resume.md` say that a rejected automatic recovery waits for an explicit resume and that replays do not spend the budget.

## Risks

- A legitimate second automatic attempt from the same run is no longer possible after a rejection. This is intended: stock's definitive rejection makes the owner the next actor, and explicit resume remains.
