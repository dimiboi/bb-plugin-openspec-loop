# Proposal

## Why

OpenSpec Loop records open checkout claims in its handoffs, but competing starts can fail in mutable plan preflight or on SQLite contention without identifying the owner. Closure also reconstructs historical workflow decisions while archive confirmation and inspected resolution can release the checkout without the predecessor and worker checks used by ordinary close.

## What Changes

- Serialize admission on the canonical Git worktree root within one BB plugin database and host. Report the claimed resource, handoff and owning parent to a competing caller, and preserve independent starts in distinct linked worktrees.
- Return an exact same-parent replay before checking mutable plan contents or launching another run. Dispatch start and resume payloads through BB's loopback JSON transport and bind an acknowledged run only after stock evidence verifies its pinned identity. If the parent moves, keep a wrong-environment start unbound and restore the predecessor after a proven pre-creation resume rejection. Recover a lost response only from uniquely matching stock history with independently proven retention and listing coverage.
- Give the owning parent an explicit exact-attempt abandonment command for a never-bound initial reservation. Record the unknown submission outcome and fence late binding and worker activity.
- Use writer quiescence for checkout release through settled close, confirmed archive and exact inspected resolution. Record archive confirmation as soon as writer settlement and a fresh observation prove the result. Route owner resume with an existing bound archive intent through status with zero new stock runs or native archive invocations. An active reporting operation can overlap confirmation only with positive proof that it is read-only and the sole unsettled operation. BB 0.50.1 requires the Archive worker to settle before the owning parent's status check can confirm and report. Retain the claim when a pre-upgrade resume or clearance replacement left gaps in writer evidence.
- Preserve the shared physical main-spec hold, peer generation checks and one native invocation. Remove the preliminary archive peer read and the closure-only reconstruction of historical verdict routing.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` defines worktree ownership, admission conflicts, uncertain submission handling and the evidence required to release a claim.

## Impact

Handoff storage and control in `src/handoffs.ts` and `src/loop.ts`, host preflight in `src/host-workspace.ts`, stock evidence in `src/stock.ts`, CLI registration, the README, the parent skill and the workflow, preflight and native closeout tests.
