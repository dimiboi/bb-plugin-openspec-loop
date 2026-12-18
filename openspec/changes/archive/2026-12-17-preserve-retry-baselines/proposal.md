# Proposal

## Why

An automatic same-run retry of a failed Apply, Repair or Revise writer gets a fresh clearance whose input snapshot already contains the first worker's partial edits. Loop overwrites the earlier snapshot. Two failures follow, both reproduced on current code:

- **Apply:** both Apply calls fail in one stock attempt, before any owner resume. The interruption recorded at resume then treats the unfinished edits as trusted inputs.
- **Revise:** the first Revise drifts the implementation and fails. The second Revise compares against its own polluted snapshot, so its `done` result is accepted, and the planning guard never sees the drift.

Automatic recovery will rely on these baselines, so they must be correct first.

## What Changes

- When clearance passes to an authenticated same-run retry of a failed or blocked writer of the same step, keep the snapshot from before the first writer's first write as `original` on the new clearance, in the same transaction. The retry's own `before` stays fresh for its input checks.
- At resume, record the preserved original as the interruption's trusted inputs.
- The Revise planning guard compares against the preserved original, even before any resume. An already open trusted chain and the Revise-only baseline keep precedence as today.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Automatic retry of a failed worker call keeps the first writer's pre-write baseline.

## Impact

Code: `src/handoffs.ts` (clearance record) and `src/loop.ts` (retry clearance, resume interruption and Revise guard). Tests: `tests/workflow.test.ts`. No dependency, CLI or docs page changes.
