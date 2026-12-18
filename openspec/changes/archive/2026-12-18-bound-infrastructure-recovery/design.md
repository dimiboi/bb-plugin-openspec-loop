# Design

## Context

See [the proposal](proposal.md) and [the scenarios](specs/openspec-change-loop/spec.md). The pieces already in place:

- New admissions carry `args.recovery = { version: 1 }`.
- `src/workflow.ts` ends an attempt on a recognized transport failure.
- `syncDeferral` in `src/loop.ts` records a `deferral` automatic step once, with a cached `confirmed` flag.
- `classifyFailure` in `src/worker-settlement.ts` classifies the worker's terminal failure. It treats an unstructured message with one transport token as infrastructure, even if the message is an authentication refusal.
- The journaled submission record (`reserved`, `dispatching`, `acknowledged`, `bound`) and the shared reserve, dispatch, acknowledge and bind transition serve start, resume, `--verify-only` and `advance`.
- The strict Verify checkpoint (`verifyRetryCheckpoint`, `verifyRetryInputs`) validates direct Verify entry for owner resume.
- Settlement is proven by `releaseProof`.

## Goals / Non-Goals

**Goals:** two guards, then a bounded, parent-triggered recovery successor with persisted deadlines and budget, and Verify checkpoint reuse.

**Non-goals:** background scheduling, startup or worker-event checks (the next increment), quarantine, card changes, and new routing for handoffs without the policy.

## Decisions

### 1. Authentication overrides transport tokens

In `classifyFailure`, return `other` when the matched terminal provider error, its structured category, or its HTTP status shows an authentication or permission refusal. That means HTTP 401 or 403, an auth or permission category, or an unstructured message that starts with or contains an explicit authentication or permission refusal phrase such as "Authentication failed", "Unauthorized", "Forbidden" or "Permission denied". This applies whatever transport tokens appear. Conflicting structured facts, such as a transport code with a non-transport HTTP status, return `other`.

### 2. One eligibility decision, evaluated fresh

Add `recoveryEligibility(r, history, now)` in `src/loop.ts`. It returns one of `ineligible` (with a reason), `scheduled` (with `dueAt`), `exhausted` or `eligible`. It requires all of the following:

- The handoff has `args.recovery` and is open, unstopped and uncancelled, with no pending decision and no archive intent.
- The bound run is terminal and matches the reservation.
- Its last call is a failed live call. Classifying that exact worker's terminal failed turn (`stockWorkerIdentity`, `failedCallTurn`, `classifyFailure`) on fresh events gives `infrastructure`. The cached deferral flag is ignored.
- `releaseProof` passes.
- The budget has a free slot, and `now` is at or past the due time.

Evaluate it in `advance` before reserving, and again inside the dispatch step, just before the dispatch transaction. The recheck sits in the shared dispatch step, so every path that dispatches a `recovery` reservation runs it: `advance` and the completion of an expired reservation by resume (below). A change between reserve and dispatch refuses the dispatch with zero launches and a diagnostic. It uses the existing restore-the-retained-predecessor transaction that `settle` uses, and adds no journal state. For a refusal before the dispatch transaction, that transaction restores the predecessor's binding and its `recoveryBudget` without the claimed slot, because the reserving transaction took the predecessor snapshot before claiming the slot. Once the dispatch transaction has run, any later restore of the predecessor keeps the charged slot. That includes a proven stock resume rejection (`rejectedResume`) handled in `settle`: the restored record takes the predecessor binding and the rest of the snapshot, but carries the current `recoveryBudget` (`used` and the dispatched slot), not the pre-claim copy. The restore also resets `args.step` and `continuation.active` and `continuation.runs` to their pre-reservation values. Status then names the ordinary owner resume (or `--verify-only` where its strict checkpoint holds) as the next action. Owner resume of a bound handoff applies its own checks, never the recovery eligibility, so it neither needs the refused recovery nor spends a slot. A later `advance` of the same completed run finds no pending successor and evaluates fresh eligibility: the restored binding has no successor whose `predecessor` is that run.

**Placement and continuation.** An ordinary policy handoff that ended on a deferral has no `continuation`, and recovery never creates one. The recovery branch in `advance` runs before the `continuation.active` gate, the accepted-result requirement and the saved-acceptance conflict check, none of which apply to it. A recovery successor is deduplicated through the existing `supersedes` check (`predecessor === runId`) and the predecessor snapshot restore, not through `continuation.runs`. Where a `continuation` already exists, the recovery reservation follows `resume`: it pushes the completed run onto `continuation.runs`, clears `args.step` (the successor is a full-attempt run, not a revision step), and sets `continuation.active = false`. This covers the automatic plan-revision path, where an advance-reserved step run with `args.step` set and `continuation.active = true` ends on a deferral. A refusal before dispatch restores `args.step`, `continuation.active` and `continuation.runs` to their pre-reservation values together with the predecessor binding. A recovery successor never sets `continuation.active = true`. Its live calls therefore get ordinary clearance for every phase, because `live` refuses non-Apply clearance only under an active continuation.

**Input gate for an Apply-entry recovery.** The reserving transaction records what `resume` records for an interrupted writer: the interrupted-writer baseline (the failed writer's `clearance.original`, or its `before` snapshot) as `r.interrupted`, plus the current input snapshot at reservation. Advance's accepted-fingerprint check ("Inputs changed after the accepted phase") does not apply to the recovery branch, because a failed Apply or Revise that edited the workspace legitimately differs from the last accepted fingerprint. Instead the shared dispatch step, in both `advance` and `completeUnbound`, compares the current snapshot with the one recorded at reservation. If the inputs changed after reservation it refuses with zero launches and no slot charged, using the same predecessor restore. The successor then sees the interrupted-writer reassessment as it would after `resume`. A Verify-entry recovery uses the strict Verify checkpoint instead (Decision 5).

An expired, undispatched `recovery` reservation (the reserver crashed after the reserve transaction and before dispatch) is not superseded. Once the 60 s lease expires, plain `resume` completes it through `completeUnbound` and the shared dispatch step: eligibility is rechecked first, then it dispatches once and charges the slot. If the recheck refuses, the predecessor is restored as above and resume continues with its ordinary routing against the bound handoff in the same call, still launching at most once. `resume --verify-only` completes a Verify-entry `recovery` reservation through the same step. For an Apply-entry `recovery` reservation it refuses with a diagnostic and launches nothing, and status names plain `resume` as the next action. Re-sending `advance` for the completed run returns the pending reservation and changes nothing. An unconfirmed deferral blocks recovery only until a fresh check confirms it from the exact worker, call and failed turn. Update the existing deferral step in place, at most once, to record the fresh confirmation outcome. Never append a second audit entry for the same run.

### 3. Persisted budget and deadlines

Add `recoveryBudget: { used: number, slots: { attempt, run, reservedAt, dispatchedAt? }[] }` to the handoff body. The reserving transaction claims a slot for the successor attempt. The dispatch transaction sets `dispatchedAt` and counts the slot as used, even if the launch outcome is ambiguous. Only a dispatched slot counts toward the budget: a reserved slot that was never dispatched (a dispatch-time refusal, which restores the predecessor's budget) is not charged, and a reservation that is completed later is charged only when its dispatch transaction runs. A dispatched slot is never refunded: a later restore of the predecessor, including a stock resume rejection after dispatch, keeps it charged. Nothing resets `used`: not reload, a repeated notice, explicit resume or progress. Due time is the failure's `finishedAt` plus 1, 5 or 30 minutes for the first, second or third successor, or a longer structured provider retry delay if the failure carries one. It is stored as an absolute timestamp on the deferral step. Observation and eligibility checks spend nothing. After three dispatched slots, eligibility returns `exhausted`.

### 4. Launch through advance

When `advance` receives a completed run of a policy handoff that ended on a deferral:

| Eligibility | Effect |
| --- | --- |
| `eligible` | Reserve a successor through the shared transition with reason `recovery`, then dispatch once. Entry is `verify` when the last failed call was Verify and the strict checkpoint matches the accepted Apply. Otherwise use the ordinary routing, including the interrupted-writer reassessment. |
| `scheduled` | Return status with `recovery: { kind: "scheduled", dueAt, command }`, where `command` is the exact `bb openspec-loop advance <completed-run> --json`. |
| `exhausted` | Return status with the existing owner-action recovery advice and the original failures. |
| `ineligible` | Return status unchanged. |

Exact replay of the same completed run returns the existing successor (one successor per completed transition is already enforced). A recovery successor that fails ends its stock attempt like any run. A later successor needs a fresh eligibility decision.

### 5. Verify checkpoint at first clearance

A recovery successor that enters Verify carries `verifyCheckpoint`, and its first Verify clearance runs the existing strict checks. Changed inputs, permissions, answers or identity refuse direct entry. The successor then holds, and the owner can use ordinary resume. Findings from the fresh Verify go to repair and re-verification as today.

### 6. Docs

Document `recovery.kind: "scheduled"`, the budget, the authentication override, the deferral step's stored due time, its one-time in-place confirmation update, the revised `deferral` row and the owner guidance (an unconfirmed deferral can later be confirmed by a fresh check and then recover, while explicit resume stays available) in `docs/reference/status.md` and the resume guide.

## Risks / Trade-offs

- [The parent must call `advance` again once the recovery is due] → Status gives the exact command and due time. The next increment adds scheduled checks.
- [A slot is spent on an ambiguous launch] → This is intentional. It caps extra submissions.

## Migration Plan

New optional fields only. Handoffs without the policy are unaffected. Rollback: older readers ignore the budget, and a successor left `dispatching` stays held, as in the journal increment.
