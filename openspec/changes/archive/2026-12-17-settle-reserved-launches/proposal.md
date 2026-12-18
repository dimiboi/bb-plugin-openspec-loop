# Proposal

## Why

An owner resume can complete an expired, never-dispatched reservation. Today that path checks the predecessor run's identity and terminal status, the inputs and any Verify checkpoint, but skips the shared worker and process settlement proof. In a reproduction, a reservation interrupted before dispatch launched a new run while the predecessor's worker still had a queued retry. An ordinary resume with the same queue refuses and launches nothing. Revalidating the predecessor has to include proving that its work has settled, before automatic recovery builds on this path.

## What Changes

- Before completing an expired `reserved` submission of any reason (ordinary resume, `--verify-only` resume or advance), run the same shared settlement proof that ordinary resume uses against the retained predecessor, including any recorded missing-exit evidence.
- On refusal, keep the reservation unchanged with zero dispatches and report the blocker. Once the blocker clears, the same reservation dispatches exactly once.
- `dispatching` and `acknowledged` reservations stay observation-only.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: in Stock workflow execution, completing a never-dispatched reservation requires full predecessor settlement.

## Impact

Code: `completeUnbound` in `src/loop.ts`. Tests: `tests/workflow.test.ts`. No schema, CLI, docs page or dependency changes.
