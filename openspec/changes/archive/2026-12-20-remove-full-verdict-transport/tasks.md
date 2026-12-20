# Tasks

## 1. Test baseline

- [x] 1.1 Set the coordinator harness to the receipt protocol (remove the `receipts` argument from `harness` in `tests/fixtures/workflow-harness.ts`). Run `tests/workflow.test.ts` with a per-test timeout and save the complete list of failing and hung tests. Verify the list covers every test, including those after any hang.

## 2. Remove the full-verdict path

- [x] 2.1 In the workflow script in `src/workflow.ts`, remove the full-verdict schema branch, the full-verdict `valid` checks, the invalid-checker correction loop for copies, and the prose progress key in `assess`. Pick the transport from `args.step`. Verify that `grep -nE 'evidence\.split|resultTransport' src/workflow.ts` returns nothing, and that the receipt and acknowledgement workflow tests pass.
- [x] 2.2 In `src/loop.ts`, remove `canonicalMismatch`, `stripFingerprint`, the `strictLegacy` path and the `receipts` parameter of `loop()`. Remove the coordinator's checker-correction branch in the predecessor check (the `checkVerdict(verdict.parse(previousResult))` fallback that clears a copied stock result). Make `acceptanceMismatch` the only clearance check and accept only the issued receipt or acknowledgement for non-Archive phases. Derive transport from the run shape everywhere `resultTransport` was read. Remove `resultTransport` from `Submission` in `src/handoffs.ts` and from the submission schema. Verify `npm run typecheck` passes, and that a copied verdict, even one identical to the record, is refused with the existing evidence-mismatch error, and that a corrected or invalid copied checker verdict is refused the same way under the acknowledgement path.
- [x] 2.3 Add a regression test: under the receipt harness, a stock result equal to Loop's saved verdict (not its receipt) refuses successor clearance and leaves the handoff held. Verify it fails when the receipt check in `acceptanceMismatch` is bypassed.

## 3. Convert coordinator tests

- [x] 3.1 Delete tests whose only subject is copy comparison: benign forwarding drift, invented annotations, abbreviated checks or `scopeReason`, changed evidence, checks or scope on a copy, and the legacy correction routes for copied checker verdicts. Verify each deleted case maps to a removed requirement or to an existing receipt mismatch test.
- [x] 3.2 Convert the remaining failing tests from 1.1 to assert the same behaviour through issued receipts or acknowledgements. Verify each converted test asserts a specific route, refusal or record, and that `tests/workflow.test.ts` passes with no hang.
- [x] 3.3 Run the whole unit suite (`npm test`) and the harness tests (`npm run test:harness`). Verify both pass.

## 4. Docs

- [x] 4.1 Update `CONTRIBUTING.md` (drop the note that coordinator tests start without the receipt protocol), `docs/reference/phases.md` Result transport (drop "Earlier submissions"; state that a copied verdict is refused), `docs/reference/status.md` (drop the "Earlier submissions keep full verdicts in those fields" sentence) and `docs/guides/start.md` (rewrite "Recover a handoff blocked by verdict drift" around receipt refusals, and remove the links to the three removed requirements). Verify the docs tests pass: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 5. Integration

- [x] 5.1 Run the packaged stock cases, including `fresh` and recovery (`npm run test:stock`), and strict validation (`openspec validate --all --strict`). Verify all pass on the final candidate.

## Workflow follow-up

- Install the result and watch the first real delivery, which is the receipt path's first live run.
