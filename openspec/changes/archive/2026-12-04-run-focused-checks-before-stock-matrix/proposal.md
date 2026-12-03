# Proposal

## Why

A verifier can reproduce a defect that a passing stock integration matrix misses, yet spend minutes waiting for the matrix to finish before repair can start. Review workers can also repeat strict validation and isolated archive already performed for their current clearance.

## What Changes

- Guide Apply, Repair, and Verify to check declared runtime and dependency prerequisites and run relevant low-cost checks before starting an expensive test matrix.
- Have Verify submit a reproduced defect that prevents acceptance promptly after commands settle, report unmet prerequisites that prevent verification as blocked, and run and record all agreed final checks before clearing the final candidate.
- Have Review use the current clearance assessment for strict validation and isolated archive, independently assess the plan, and retain Loop's fresh assessment when recording its verdict.
- Document the repository's Node pin, dependency smoke checks, targeted stock case selection, and separate milestones for the first actionable finding and final acceptance.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` updates **Independent plan review** and **Independent implementation verification**.

## Impact

Worker prompts in `src/workflow.ts`, development guidance in `README.md`, and focused assertions in the existing workflow harness and packaged stock fixture. The guidance uses the current verdicts, repair route, and stock case selector.
