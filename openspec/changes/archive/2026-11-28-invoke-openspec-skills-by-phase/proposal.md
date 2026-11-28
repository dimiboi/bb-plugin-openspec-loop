# Proposal

## Why

OpenSpec Loop describes workflows in child prompts even though bb can invoke installed skills directly. In one real project run, a verifier found four defects after every task was checked. The implementer reported fixing them and added repair notes to the reviewed task file, which triggered a scope decision before the verifier could check the fixes.

## What Changes

- Invoke the named OpenSpec skill for Propose, Revise, Apply, Verify, Sync, and Archive. Give Review its own independent, read-only plan assessment.
- Give each child the change name and the context it needs for this attempt. Keep the coordinator responsible for dispatch, write clearance, and accepting results.
- Carry the verifier’s findings through repair and back to the original verifier, including when all tracked tasks are complete. Record repair evidence in the worker result. Changes to the approved plan follow the existing revision process.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains explicit phase-to-skill dispatch and a testable handoff for rechecking implementation findings.

## Impact

Affects worker assignments, bb skill resolution, coordinator retries and recovery, and the corresponding tests and usage guide. The existing CLI and worker roles remain the entry points for owners and agents.
