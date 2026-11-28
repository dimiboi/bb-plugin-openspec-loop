# Proposal

## Why

An owner who prepares a change with OpenSpec can decide later to delegate implementation and archive to Loop. Today a fresh Loop run always starts at Propose and rejects an existing change directory, even when that plan is ready for independent review.

## What Changes

- Accept an explicit handoff from the parent thread through `bb openspec-loop start <change> --from-existing-plan --brief <brief>`. The bundled skill passes the owner's exact instruction, such as “Run the existing add-export plan through archive”, including any constraints. Workers read the scope and acceptance criteria from the named plan.
- Admit planning-complete active plans in the supported schema when Loop can capture their files, strictly validate the captured plan against the captured main specs, and account for every tracked task. Require at least one described task and all tasks unchecked. Explain an ineligible handoff before assigning a worker.
- Start with independent Review of the existing artifacts. Review findings follow the usual Revise path. Apply requires a clean review of the current inputs.
- Treat repeated identical handoffs as one open run, using the existing parent, checkout and change claims.

## Capabilities

### New Capabilities

- `openspec-change-loop` gains explicit intake of an existing plan. This capability already appears in active change deltas and has no published main spec in this checkout. This delta adds distinct requirements at the same path.

### Modified Capabilities

## Impact

Touches the bundled parent skill, README, start CLI and request identity, host readiness checks, and the coordinator's initial Review. Uses the existing OpenSpec CLI, BB runtime and run store. An existing-plan handoff requires the workflows from Revise through Archive. Ordinary start also requires Propose. The existing `adopt-proposal` command remains a recovery operation for an interrupted run.
