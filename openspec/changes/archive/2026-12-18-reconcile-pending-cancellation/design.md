# Design

## Context

`cancelRun` in `src/loop.ts` writes `cancellation = { runId, requestedAt }` through `records.cancel`, awaits `stock.stop(runId)` and records `error` only when the call throws. `reconcileCancellation` treats a record without `error` as finished: it re-requests only when `error` is set, and it clears the record once stock history shows the run terminal. A request interrupted by a crash or a hang leaves a record without `error` and without a stock answer, so nothing ever re-requests it.

## Decision 1: pending and acknowledged states with a claim

Extend the record to `{ runId, requestedAt, state: "pending" | "acknowledged", token, leaseUntil?, error? }`. `records.cancel` stays the only writer. It writes only the cancellation record of a stopped handoff.

- **Claim.** In one transaction, `cancelRun` reads the current record. If it holds a `pending` request for the same run whose `leaseUntil` is in the future, or an `acknowledged` request for the same run, it returns without sending. Otherwise it writes `state: "pending"`, a fresh `token`, `requestedAt` and `leaseUntil = now + reservationLease`, then sends.
- **Answer.** When stock answers, a transaction sets `state: "acknowledged"` and removes `leaseUntil` and `error`, but only if the record still has the same `token`. When the call throws, the same token check records `error` and removes `leaseUntil`, so the request is outstanding at once. A response for a superseded token changes nothing.
- A record without `state`, written by the earlier increment during development, reads as `pending` with an expired claim. No compatibility path beyond that is kept.

## Decision 2: reconciliation rechecks stock first

`reconcileCancellation` runs from `stop`, `status`, `advance` and `resume`, as now. For a stopped handoff with a cancellation record or a stopped run:

1. Read the run in stock. A cancelled or terminal run clears the record without sending.
2. If the read fails, keep the record unchanged.
3. If the run is still running, call `cancelRun` for that same run ID. The claim rules then decide: an unexpired pending claim or an acknowledged request sends nothing, while an expired or failed pending request is sent exactly once.

Only the run named by the record, or the handoff's stopped run when no record exists, is ever cancelled. A newer bound run or a run of another handoff is never targeted. Nothing here grants worker clearance or launches work.

## Decision 3: status and docs

Status reports `cancellation` with `state`. The `retry` command appears while the request is pending without an active claim. `docs/reference/status.md` describes pending, acknowledged, the claim lease and the restart behavior.

## Risks

- An acknowledged request for a run that keeps running is not resent. Stock has accepted the cancellation, and the run stays visible in status until it is terminal. Repeated sends would add load without new effect.
