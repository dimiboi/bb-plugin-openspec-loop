# Proposal

## Why

Background reconciliation now starts successors without a parent turn, so every launch must re-establish that the delivery still belongs where it was admitted. On the current code, a launch still dispatches when the owning parent thread is archived or deleted, or when the pinned environment now reports another host. This happens through the parent's `advance` and through the coordinator, whose owner check reads the thread once, before a long operation, and ignores the host.

The coordinator also has two scheduling defects:
- With more than ten open handoffs, the same ten are selected on every pass. The rest are never observed, and a recorded `nextCheckAt` in the future is not skipped.
- A pass records or clears its reason on whatever attempt is current when the operation ends. A delayed failure about an old run therefore lands on the successor the parent launched in the meantime.

## What Changes

- **Launch gate.** One shared check runs immediately before every dispatch transaction: start, resume, advance, infrastructure recovery, a background pass, and the completion of an expired reservation. The owning parent thread must be live and still in the pinned project and environment. The pinned environment must be ready, in the pinned project and on the pinned host with an active host lifecycle.
- **Gate failure.** A failure, or a transient lookup error, dispatches nothing and charges no slot. The reservation and claims stay, with a diagnostic naming the cause. A recovery reservation restores its predecessor without the slot. Late acknowledgement reconciliation and cancellation stay available.
- **Pass selection.** A pass skips handoffs whose next check is in the future and rotates the remaining due handoffs, least recently checked first.
- **Attempt-keyed reasons.** A pass records or clears a reason only when the handoff still has the attempt and run it observed.

Out of scope: quarantine, the closeout card and the parent skill.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Stock workflow execution gains "The owning parent or pinned environment changes before dispatch". Run control and recovery, scenario "Recovery continues after sleep or restart", covers rotation and attempt-keyed reasons.

## Impact

- `src/loop.ts`: `launch`, `completeUnbound`, the coordinator selection and `reconcileOne`.
- `src/handoffs.ts`: the reconciliation writer gains an expected attempt and run.
- `tests/workflow.test.ts`.
- `docs/reference/status.md` and `docs/concepts.md`.
