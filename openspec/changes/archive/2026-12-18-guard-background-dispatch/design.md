# Design

## Context

`launch` in `src/loop.ts` checks `ownerStopped`/`closed`, runs `recoveryRefusal` for a reserved recovery, and then calls `records.dispatch`, which moves the reservation to `dispatching` and charges a recovery slot. `completeUnbound` checks the parent's environment and archived and deleted state before calling `launch(r, true)`, but not the host. Ordinary `advance` and recovery reach `launch` with no parent or environment check at that point. `identifyStart` holds the complete readiness check for a new start: the parent's environment, `env.status === "ready"`, the project and an active host lifecycle.

The coordinator (`reconcilePass`) sorts open policy handoffs by `reconciliation.nextCheckAt` or a deferral's `dueAt` and takes the first ten. It neither skips future due times nor rotates, so with more than ten due handoffs the same ten repeat. `reconcileOne` writes `records.reconciliation(id, …)` after its operation finishes, keyed only by handoff ID.

## Decision 1: one launch gate before every dispatch

Add `launchGate(r)`. It reads `bb.sdk.threads.get({ threadId: r.owner })` and `bb.sdk.environments.get({ environmentId: r.environmentId })` fresh, and returns a refusal reason, or undefined when all of these hold:
- the thread is neither archived nor deleted;
- `thread.environmentId === r.environmentId` and `thread.projectId === r.projectId`;
- the environment has `status === "ready"`, `projectId === r.projectId`, `hostId === r.hostId` and `hostLifecycle === "active"`.

A lookup error is a refusal with the error text.

`launch` calls it after the existing recovery recheck and immediately before `records.dispatch`, on both the ordinary and the expired path, so `completeUnbound` and every trigger go through it. `completeUnbound` keeps its earlier checks.

On refusal:
- A `recovery` reservation is restored to its predecessor with the existing `refuseRecovery`, so no slot is charged. A later background pass, `advance` or owner resume can re-reserve it when due.
- Any other reservation (start, resume, advance or verify-only) stays `reserved`, with `submissionDiagnostic` naming the cause. It completes only through an eligible owner resume of the matching form after its lease expires: `completeUnbound` runs, then `launch(r, true)` re-runs the gate. A start replay, an `advance` or a background pass only inspects it and never completes it, as the canonical "A crash separates reservation from launch" scenario already requires.

The gate never runs for acknowledgement reconciliation, binding or cancellation, so those keep working for already dispatched runs.

## Decision 2: rotation and future due times

`reconcilePass` keeps an in-memory map from handoff ID to the time of its last check.
- Selection drops handoffs whose `reconciliation.nextCheckAt` is in the future, or whose current run's deferral `dueAt` is in the future while the run is terminal.
- It orders the rest by last check, oldest or never first, then by due time, and takes ten.
- Every handoff the pass attempts updates the map.

So twelve due handoffs are all observed within two passes. The map is lost on reload, which only means the next pass starts with a fresh rotation.

## Decision 3: attempt-keyed reasons

`reconcileOne` captures `args.attempt` and `workflowId` before its operation. `records.reconciliation(id, value, expected)` writes or removes the record only when the current row still has that attempt and run. Otherwise it changes nothing. The whole-record comparisons keep ignoring the field, as now.

## Risks

- A parent that moved permanently leaves the reservation held until the owner closes it or a later quarantine increment handles it. That is safer than dispatching outside the admitted environment.
