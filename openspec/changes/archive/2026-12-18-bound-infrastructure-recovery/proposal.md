# Proposal

## Why

Deliveries with a pinned recovery policy now end an attempt on a classified infrastructure failure instead of spending the immediate retry, but nothing continues them. The owner still has to resume by hand. The reviewed interrupted-delivery plan allows a bounded number of automatic successors within the approved scope, with backoff, a hard budget and fresh independent verification. Two guards must be in place first. An unstructured message such as "Authentication failed (401 Unauthorized): ENOTFOUND" currently classifies as infrastructure. And the deferral record caches a confirmation flag that a later read never re-evaluates.

## What Changes

- **Guards:** an explicit authentication or permission refusal overrides incidental transport tokens and conflicting structured facts. Recovery eligibility is re-evaluated from the exact worker, call and failed turn at eligibility and again at dispatch, never from the cached deferral flag alone.
- **Bounded successors:** when the owning parent runs `advance` for a completed run that ended on a deferred infrastructure failure, Loop reserves at most one recovery successor through the shared journaled transition once it is due and settlement is proven. The rules:
  - At most three per handoff.
  - At least one, five and thirty minutes after the respective failures, extended by a longer structured provider delay.
  - Persisted absolute deadlines.
  - A budget slot reserved in the reserving transaction and consumed on entering dispatch, never refunded and never replenished.
  - No charge for observation.
- **Checkpoints:** after a failed Verify with a matching accepted Apply checkpoint, the successor enters a fresh independent Verify under the strict checkpoint checks before dispatch and at first clearance. Otherwise it uses ordinary routing with the partial-work reassessment.
- **Status:** before a recovery is due, status reports it as scheduled, with its due time and the exact `advance` command, distinct from a required owner action. Exhaustion requests owner action and keeps explicit resume.
- A failed recovery successor ends its stock attempt. A later successor needs fresh checks.

Out of scope: background scheduling, startup and worker-event reconciliation (the next increment), quarantine and card work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Automatic retry of a failed worker call gains bounded infrastructure successors and the authentication override. Direct Verify from accepted Apply evidence covers eligible automatic recovery. Owner-visible recovery action after a failed Verify distinguishes scheduled recovery.

## Impact

Code: `src/worker-settlement.ts` (classifier), `src/loop.ts` (eligibility, `advance`, status) and `src/handoffs.ts` (budget and deadlines in the journaled record). Tests: `tests/workflow.test.ts` and its harness. Docs: `docs/reference/status.md` and `docs/guides/review-repair-resume.md`. No dependency changes.
