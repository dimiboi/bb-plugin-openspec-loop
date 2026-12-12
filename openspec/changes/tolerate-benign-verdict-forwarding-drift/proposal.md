# Proposal

## Why

Workers return each phase verdict to stock Workflows by copying Loop's accepted verdict, and models paraphrase long values when copying: in two real Loop runs the stock copy differed from Loop's record by a single invented `reroute` field and a single trimmed check string. Because phase clearance requires byte-equality between the stock result and Loop's record, one benign paraphrase bricks the handoff permanently — every later clearance refuses, and ordinary resume replays the same check. The guard should refuse verdict changes, not forwarding drift.

## What Changes

- Replace byte-equality in phase clearance (`live()` in `src/loop.ts`) with a canonical predecessor comparison: `kind`, `findings`, and `evidence` are compared exactly (evidence after stripping Loop's fingerprint prefix from either side, only where that exact prefix is present); `scope` is exact; `scopeReason` and `checks` use an abbreviation rule (same presence/length, each stock string nonblank and a substring of the recorded string); `reroute` is compared only when the previous phase is Apply and may never be invented by a worker; `retryable` may be omitted but never invented. A stock result that differs only in these benign ways clears; a changed verdict still refuses.
- Share the canonical predicate with `retriedCall` so retry recognition does not silently miss on abbreviated checks or prefixed evidence; retry recognition additionally requires the recorded side to carry `retryable: true`.
- Name the differing field in the clearance refusal (`... at <field-path> (call <id>)`), keeping the existing sentence prefix.
- Add a hard-stop line to worker prompts: a refused `begin` means stop, edit nothing, and return blocked with the exact error.
- Keep `verifyRetryCheckpoint` byte-exact by design; document that `--verify-only` can therefore still refuse where ordinary clearance passes, and that ordinary resume is the documented escape.

No **BREAKING** change: previously refused benign drift now clears; every pinned tamper refusal (changed kind, findings, evidence, or wholesale-rewritten checks) still refuses.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: replaces the verbatim/exact-result forwarding requirement with canonical equivalence, and adds worker behavior on refused clearance plus the recovery contract for bricked handoffs.

## Impact

- Affected code: `src/loop.ts` (clearance comparison, shared predicate, error), `src/workflow.ts` (worker prompt), `tests/workflow.test.ts` (regressions; existing tamper pins unchanged).
- Affected spec: `openspec/specs/openspec-change-loop/spec.md` (forwarding requirement, direct-Verify exact-result requirement clarification, recovery scenario).
- No data migration: handoffs bricked by benign drift recover through ordinary resume, which starts a fresh attempt whose first clearance has no predecessor to compare.
