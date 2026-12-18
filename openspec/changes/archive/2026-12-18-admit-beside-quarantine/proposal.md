# Proposal

## Why

Quarantine protects a handoff whose delivery evidence is missing, possibly for good. Admission still allows only one open handoff per parent, so a parent with a quarantined handoff cannot prepare or start any other change, even in an unrelated worktree. Owner lookup also assumes one record per parent: status without an ID picks the most recent row, and the advance error path can quarantine a record it never identified.

## What Changes

- **Admission beside a quarantine.** A parent whose blocking open records are all quarantined can prepare or start one unrelated delivery. The new workspace's canonical checkout, change directory and physical planning root must each be proven independent of every quarantined record's paths. Symlink aliases, nesting, shared paths or missing or partial identity deny admission. An exact replay of the quarantined handoff's request still returns that handoff. The limit of one active, non-quarantined delivery or preparation per parent stays.
- **Multiple open records.** Owner status without an ID lists each open record, and an active preparation marked as one, with its ID, change, state and quarantine summary, without rechecking or selecting one. Status with an ID rechecks only that record. The advance error path quarantines nothing unless it can name the record exactly.
- **Reactivation guard.** Explicit resume of a quarantined handoff with restored proof is refused while the same parent has another active delivery or preparation. The refusal names that competitor.
- **Closeout guide.** Document inspection, quarantine and rollback limits.

This is a standalone increment of the broader interrupted-delivery plan. The open `recover-interrupted-delivery` change also has a MODIFIED block for "Worktree ownership boundary". A MODIFIED block replaces the whole requirement on archive, so archiving that change after this one would silently revert this requirement.

## Workflow follow-up

After this change archives, run Revise on `recover-interrupted-delivery`. Reconcile its MODIFIED "Worktree ownership boundary" block with the archived requirement, including the restored-proof lines, the same-parent admission lines and the multiple-open-records scenario. Trim or mark its overlapping tasks 5.3 and 5.4. This is not a task of this change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Worktree ownership boundary. "A handoff is quarantined" gains the same-parent admission lines, and a new scenario "The parent has multiple open records" is added.

## Impact

- `src/handoffs.ts`: `existing`, `prepare`, `create` and promotion admission; an owner listing of open records.
- `src/loop.ts`: untargeted `status`, untargeted `preparationStatus` (yields to the list when an open handoff exists beside the preparation), the `advance` error path and the quarantined `resume` guard.
- `src/cli.ts` status composition (`preparationStatus ?? status`) is exercised by the tests and changes only if the fall-through needs it.
- `tests/workflow.test.ts` and its harness.
- `docs/guides/close-out.md`, `docs/reference/status.md` and `docs/reference/cli.md`.
