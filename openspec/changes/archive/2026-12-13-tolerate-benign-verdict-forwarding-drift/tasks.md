# Tasks

## 1. Canonical comparison in `live()` and `retriedCall`

- [x] 1.1 Implement the shared canonical predecessor predicate in `src/loop.ts` (kind/findings/evidence exact with symmetric conditional fingerprint-prefix strip; scope exact; scopeReason/checks abbreviation rule with per-check nonblank stock guard; reroute compared only for Apply; reroute/retryable omittable but never inventable) and use it in both `live()` and `retriedCall` (the latter additionally requiring the recorded side to carry `retryable: true`); verify the harness tamper suite still refuses: stock-only Apply completion vs Loop block, changed checks, changed evidence, trailing-newline variants, scope mismatch, blank check, invented reroute on blocked Apply, invented retryable
- [x] 1.2 Add harness regressions for the benign shapes: invented `reroute` on a Review result clears, abbreviated check clears, worker returning its original submission (no fingerprint prefix, no Loop annotations) clears, trimmed `scopeReason` clears, omitted `reroute`/`retryable` clears, and retry recognition works with abbreviated checks under a recorded `retryable: true`; verify each new case passes and the full `tests/workflow.test.ts` suite stays green
- [x] 1.3 Name the differing field in the clearance refusal, keeping the existing sentence as prefix and appending `at <field-path> (call <id>)`; verify the three existing regex pins still match and a new pin asserts the field path appears

## 2. Worker hard-stop and operator docs

- [x] 2.1 Add the hard-stop line to worker prompts in `src/workflow.ts` (refused `begin` means stop, edit nothing, return blocked with the exact refusal); verify the packaged workflow source still validates and the stock harness cases that dispatch Archive still pass
- [x] 2.2 Link the new requirements from `docs/guides/start.md` so the docs coverage check passes for the pending delta, and state the recovery contract there (ordinary resume unsticks a mismatch-bricked handoff; `--verify-only` only where its exact Apply checkpoint qualifies); verify `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes

## 3. Verification

- [x] 3.1 Re-run the full `npm run typecheck && npm test` gate and `openspec validate` for the change, and spot-check both spec scenarios by inspection of the code paths: benign drift (invented `reroute` on Review, abbreviated check) clears at the next `begin`, while a changed kind/findings/evidence still refuses and names the field; verify zero test or type errors and both scenarios traced

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result, including the docs-link check on the archived spec.
