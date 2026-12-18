# Design

## Context

See [the proposal](proposal.md) and [the scenarios](specs/openspec-change-loop/spec.md).

Handoffs are JSON bodies in the `workflow_handoffs` table of `src/handoffs.ts`. `create` reserves a fresh start. Ordinary resume, `--verify-only` resume and advance build a successor record in `src/loop.ts` and then call `launch(next, r)`. `launch` holds the previous record `r` only in memory, calls `client.launch` and reads history. Only then does it save `workflowId` or `submissionDiagnostic` through `records.submission`. A crash anywhere in that window loses the predecessor and any acknowledged run ID. Stock Workflows has no caller idempotency key, so a lost reply cannot be told apart from a launch that never arrived.

## Goals / Non-Goals

**Goals:** one transition for every launch, a durable record of each step across the remote call, at most one dispatch per reservation, and no change to existing handoffs on reopen.

**Non-goals:** new reconciliation from late stock evidence other than the saved acknowledgement (the existing exact completion-notice binding in `advance` is kept unchanged), retry dispatch records, automatic recovery and its policy, quarantine, and status or card fields. A `dispatching` reservation with no trusted acknowledgement stays held, under the existing owner status, stop and close controls, until a later increment adds reconciliation.

## Decisions

### 1. A versioned submission record inside the handoff body

Add a `submission` object to the handoff body with `version: 1`, `state` (`reserved`, `dispatching`, `acknowledged`, `bound` or `rejected`), the reservation's attempt and source hash, the retained predecessor record and checkpoint, the reason (start, resume, verify-only or advance), the reserving invocation's token and lease expiry, and the acknowledged run ID once received. Keep sensitive content out of diagnostics. A record without `submission` is a legacy record. It is read, reported and controlled exactly as today, and is never rewritten just because it was read.

*Alternative considered:* a separate journal table. Rejected for this increment because the handoff row is already the unit of the existing immediate-transaction comparisons, and one row keeps reservation and journal atomic. An append-only table can come later if the scheduler needs it.

### 2. One reservation and dispatch transition

Extract a shared `reserve`, `dispatch`, `acknowledge`, `bind` path used by start, both resume forms and advance:

| Step | Transaction | Effect |
| --- | --- | --- |
| reserve | the existing create or successor update, now writing `submission.state = reserved` and the retained predecessor | no remote effect |
| dispatch | immediate transaction comparing the exact reserved record, then setting `dispatching` | only this transaction may lead to `client.launch` |
| acknowledge | immediate transaction saving the trusted run ID from the launch reply before any history read | no remote effect |
| bind or reject | the existing `records.submission` comparison, now also setting `bound` or `rejected` | binding as today. A proven pre-creation rejection restores the retained predecessor. |

### 3. Recovery after a crash

When an operation meets an open, non-legacy reservation:

- `reserved`: the reserve transaction records the reserving invocation's token and a short lease expiry. While the lease is unexpired the reserver is live: it alone dispatches, comparing its token, and every other operation, including a duplicate start, an exact start replay through an alias, advance and resume, inspects the pending handoff with zero submissions and no revalidation gate. Only an owner-authorized resume may complete a reservation whose lease has expired, and only after revalidating the owner, source, environment and predecessor. It then runs dispatch once. A failed revalidation leaves the reservation held. Either resume form can complete it, but only for a reservation of its own reason: `--verify-only` resume completes an expired verify-only reservation and never any other, and ordinary resume never completes a verify-only one. This changes the `src/loop.ts` resume gate for an unbound handoff only when the record is an expired `reserved` one of the matching reason. Every other unbound handoff keeps returning status, and `--verify-only` keeps throwing for it. A start replay or advance never completes an expired reservation. The dispatch comparison, which covers the exact reserved record and token, remains the single arbiter: a stalled reserver that returns after expiry and a recovering resume race on it and only one wins. A clock correction can only delay recovery, never permit a second dispatch.
- `dispatching` without an acknowledgement: never resend and never restore the predecessor. Report the held reservation and the missing acknowledgement with the existing `submissionDiagnostic` and `heldClaims`. The existing exact completion-notice binding in `advance` stays as it is: it binds the unbound reservation through the shared bind step, which moves the submission record to `bound`, without resubmitting. A notice that does not match exactly leaves the reservation held.
- `acknowledged`: read the exact run's history and bind under the original identity checks. A mismatch saves a diagnostic and confers no clearance.
- `bound` or `rejected`: replay the saved result.

Exact start or resume replay with the same request keeps returning the same handoff.

### 4. Crash injection in tests

Add a harness hook that throws at named points: before the dispatch transaction, after it but before `client.launch`, after `client.launch` returns but before acknowledge, after acknowledge and after bind. Reopen the store from the same database and repeat the operation. Count stock launches per reservation.

## Risks / Trade-offs

- [A crash right after `dispatching` may leave a launch that never reached BB] → This is deliberately indistinguishable from a lost reply. The reservation stays held, and it is never resent. A later increment adds reconciliation from exact terminal evidence.
- [Record size grows with the retained predecessor] → The predecessor is a single prior record, and closed handoffs are pruned as today.

## Migration Plan

No schema change: the new field lives in the JSON body. Legacy rows stay as they are. Rollback: an older reader ignores the unknown `submission` field, but a reservation left `dispatching` must be inspected by the owner before downgrade.
