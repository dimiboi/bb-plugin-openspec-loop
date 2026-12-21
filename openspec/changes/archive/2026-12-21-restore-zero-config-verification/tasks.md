# Tasks

Run every Node command with the pinned runtime, for example `sh tests/pinned-node.sh npm test`. Don't edit `openspec/specs/` or any archived change: native archive applies the delta spec.

## 1. Start without a declaration

- [x] 1.1 Turn the declaration refusal case at the end of `tests/preflight.test.ts` into an admission case first, and see it fail: `admitPlan` succeeds in a checkout with no `openspec-loop.json`, and also with a leftover file that is invalid JSON and with a leftover valid declaration, and the admitted handoff has no `checks`. Then remove the declaration schema, the `declarationFile` constant and the reader from `src/host-contract.ts` and `src/native-closeout.ts`, `checks` from the admitted handoff in `src/handoffs.ts`, and the `writeDeclaration` helper and its other uses in `tests/preflight.test.ts`. Delete this repository's `openspec-loop.json`. Verify `sh tests/pinned-node.sh node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/preflight.test.ts` passes.
- [x] 1.2 Remove the "Declare the final checks" section from `docs/guides/start.md` and every link to it. Verify the docs test (`tests/docs.test.ts`) passes.

## 2. Remove host check execution

- [x] 2.1 Delete `src/host-checks.ts` and `tests/host-checks.test.ts`. Remove the `runChecks` and `stopChecks` RPCs from `src/host-contract.ts` and `host.ts`, the `stopChecks` calls on owner stop and before checkout release in `src/loop.ts`, and their stubs and filters in `tests/fixtures/workflow-harness.ts`, `tests/fixtures/checkout-contender.ts`, `tests/workflow.test.ts` and `tests/native-closeout.test.ts`. Keep the existing writer-settlement and detached-process release tests passing unchanged in what they assert. The Verify begin call to `runChecks` in `src/loop.ts` goes in task 3.1, so the typecheck and grep for this removal are verified at the end of 3.1.

## 3. Remove the recorded-run gates through archive

- [x] 3.1 In `src/loop.ts` and `src/handoffs.ts`, remove the Verify begin check runs and pending state, failed-run findings at the Verify result, the passing-run requirement for a clean Verify and at the Archive begin gate, `checkRuns` on the handoff and on `verified`, and `checkRuns` in status. Keep `checkVerdict` as the pure findings-shape rule, the freshness checks and the archive settlement lock unchanged. Delete the coordinator tests that only covered check runs. Keep or add coordinator tests in `tests/workflow.test.ts` that drive a scripted run and assert Loop's saved record, not the verdict: a clean Verify with zero findings and an empty checks list is accepted and reaches Archive; a Verify finding takes the repair route, Archive begin is refused until a fresh independent Verify on the repaired candidate is clean, and then Archive proceeds; a result on changed inputs is refused. Verify `sh tests/pinned-node.sh npm test` and `sh tests/pinned-node.sh npm run typecheck` pass and `grep -rn "runChecks\|stopChecks\|host-checks\|admitted.checks" src host.ts tests` finds nothing.
- [x] 3.2 In `src/host-contract.ts` and `src/native-closeout.ts`, remove `declared` and `checkRuns` from the archive intent and the confirmed outcome, and the missing-run checks and `differences` entries from `prepareIntent`, the gate check and reconcile. Keep `checks` as optional notes with no nonblank requirement. Update `tests/native-closeout.test.ts` so it still proves that an intent missing verification evidence, baseline inventory or expected inventory is withheld with zero archive writes, that a baseline mismatch is reported, and that a confirmed outcome carries no check-run field. Verify `sh tests/pinned-node.sh npm test` passes.
- [x] 3.3 Update `docs/reference/phases.md`: the Verify row runs all agreed final checks on the final candidate, the accepted-evidence paragraph says Verify reruns them, the "Final checks" section is removed, the sentence saying Apply, Repair and Verify also run a check that reads the canonical specs on a scratch copy where the change is archived is removed, and the `clean` row needs zero findings with `checks` as notes Loop doesn't read. Update `docs/reference/status.md`: remove the `checkRuns` row and the recorded runs from the `outcome` row. Remove every docs link to the four removed requirements. Verify the docs test passes, and `sh tests/pinned-node.sh npm run test:docs:archived` passes with this change archived in the scratch copy.

## 4. Worker assignments and contributor docs

- [x] 4.1 In `src/workflow.ts`, restore the Verify direction to run all agreed final checks on the final candidate, even if an earlier worker ran them, and to report them in its checks before returning clean. Delete the archived-scratch-copy sentence (`archivedCheck`) so no assignment carries it. Update the workflow prompt tests in `tests/workflow.test.ts` to assert the Verify direction and that no Apply, Repair or Verify assignment mentions an archived scratch copy, and the Verify phrase in `tests/fixtures/agent.mjs`. Verify `sh tests/pinned-node.sh npm test` passes.
- [x] 4.2 Update the verification section of `CONTRIBUTING.md`: drop the `openspec-loop.json` paragraph, list the final checks directly with `sh tests/pinned-node.sh` (unit tests, typecheck, `bb plugin types --check`, `npm run test:docs:archived`, the stock matrix, `bb plugin build`, `openspec validate --all --strict`), and keep the explanation of why the docs test also runs on an archived scratch copy. In `docs/design-principles.md`, remove the known gap about the final-checks file and leave the rest of the page unchanged. Verify the docs test passes.

## 5. Packaged fixtures

- [x] 5.1 In `tests/stock-integration.py`, remove `write_declaration` and its calls so no fixture checkout has `openspec-loop.json`. In one existing lifecycle case other than `fresh`, write a leftover `openspec-loop.json` whose single check command would create a marker file outside the checkout, and assert after the confirmed archive that the marker does not exist. Keep the `fresh` case's checks on the final files, the canonical specs after native archive, the confirmed outcome and the released checkout. Verify `sh tests/pinned-node.sh npm run test:stock -- --case fresh` and the chosen case pass.

## 6. Version and integration

- [x] 6.1 Set the version to 0.4.1 in `package.json` and `package-lock.json`. Verify both files show 0.4.1 and `git diff package-lock.json` changes only its two top-level version lines.
- [x] 6.2 On the final candidate, run the contributor checklist with the pinned Node: `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:docs:archived`, the full `npm run test:stock` matrix (one case at a time if a command limit requires it) and `openspec validate --all --strict`. Verify every command passes and `git status` shows no files written by the checks.

## Workflow follow-up

- After a few ordinary deliveries, look for setup refusals or agreed checks a verifier missed. Inspect the evidence before proposing a gate. If no delivery exercised the path, leave the question open.
