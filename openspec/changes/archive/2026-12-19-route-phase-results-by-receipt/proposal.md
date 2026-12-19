# Proposal

## Why

A full-run worker can save a valid verdict in Loop, then shorten its evidence or checks while copying the result to stock Workflows. That discrepancy can block independent verification, and a checker can make an unchanged repair look like progress by rephrasing a finding.

## What Changes

- **BREAKING for consumers of new stock phase results.** For newly submitted full runs, Review, Revise, Apply (including Repair) and Verify submit each structured verdict once to Loop. Stock receives a compact receipt and only the typed fields needed to route the run.
- Verify the exact receipt and routing fields against the durable acceptance and call identity before granting successor clearance. Deliver original findings, checks, repairs, decisions and scope from Loop across calls, reloads, retries, recovery and revision continuations. Preserve the independent Verify checks through native Archive.
- Stop a checker that still reports findings after repair on the same workspace fingerprint, regardless of wording. Keep the existing round limits. No new routing or progress decision relies on evidence prose.
- Keep existing submissions on their pinned protocol, preserve single-phase receipts and retain all settlement, recovery, authorization and archive safeguards.
- Test long verdicts, changed wording, rejected receipts, independent verification and archive, including normal and recovery paths. Update the operator guidance and recording of trial evidence for the new result shape.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers the phase result contract, successor clearance, accepted evidence, decisions and repair progress, direct Verify and revision continuations.

## Impact

- The bundled workflow, Loop coordinator and persisted handoffs in `src/workflow.ts`, `src/loop.ts` and `src/handoffs.ts`, with related phase schemas and adapters where they consume results.
- Workflow and recovery tests, harnesses, packaged stock fixtures, trial readers and their tests, phase and status references and affected operator or contributor instructions.
- Raw stock call results change for new runs. Loop remains the source of accepted evidence. Existing records need no offline migration. The Archive observation protocol, unrelated plans, installed plugins and deployment settings stay unchanged.
