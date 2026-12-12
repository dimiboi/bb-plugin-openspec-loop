# Tasks

## 1. Shared comparison helper

- [x] 1.1 Move the phase-record equality helper into a testable module under `src/` that normalizes a missing speed tier to the provider default tier, and rewire `app.tsx` (unchanged `describe()`) to use it at all three comparison sites; verify `npm run typecheck` passes and no stored record format changes (tier-less records in `tests/phase-preferences.test.ts` fixture expectations remain tier-less)
- [x] 1.2 Add regression tests under `tests/` covering: tier-less vs `"default"` is the same choice (no warning, Pending dedupe, All phases sameness), saved `"fast"` receding to `"default"` is a different choice, and provider/model/reasoning differences still differ; verify `npm test` passes with the new cases green

## 2. Guide wording

- [x] 2.1 Clarify `docs/guides/start.md` so the "no longer available" warning paragraph states a saved selection with no speed tier reconciled to the default tier shows no warning, while a saved non-default tier receding to the default still warns, and link that paragraph to the new requirement (`../../openspec/specs/openspec-change-loop/spec.md#requirement-tier-less-saved-selection-comparison`); verify `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes

## 3. Verification

- [x] 3.1 Re-run the full `npm run typecheck && npm test` gate and spot-check both spec scenarios by inspection of the code paths: tier-less + reconciled `"default"` yields no Pending entry and `allSame` stays true, while `"fast"` → `"default"` still records a warning; verify zero test or type errors and both scenarios traced
