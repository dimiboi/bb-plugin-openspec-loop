# Proposal

## Why

The machine-observed Verify checks change (`openspec/changes/archive/2026-12-21-machine-observed-verify-checks`) made every repository declare its final checks in `openspec-loop.json`, and start refused a checkout without one. It guarded against a verifier skipping or misreporting checks, a risk found by reading code that no delivery had shown. The cost is a required per-repository setup step, which the "Out of the box" section of `docs/design-principles.md` rules out. The owner chose a full revert of that feature, keeping everything built on top of it since.

## What Changes

- **BREAKING** Remove the declaration. Start no longer reads, validates or pins `openspec-loop.json`. A checkout with no file starts, and a leftover file, valid or not, is never read and never executed.
- Remove host check execution: the `runChecks` and `stopChecks` host RPCs, `src/host-checks.ts`, the pending Verify begin while checks run, and the stop of check jobs on owner stop and checkout release.
- Remove the recorded-run gates and fields through archive: `checkRuns` on the handoff and on the accepted Verify, the failed-run findings at the Verify result, the passing-run requirement at the clean Verify result and the Archive begin gate, `declared` and `checkRuns` on the archive intent, the missing-run checks in `prepareIntent` and reconcile, and `checkRuns` in status and the confirmed outcome.
- Restore independent Verify running all agreed final checks on the final candidate and reporting them in its `checks` notes before returning clean. Notes stay informational: Loop never parses them, never requires a nonblank one, and substitutes no other setup step. A clean Verify still needs exactly zero findings.
- Remove the archived-scratch-copy instruction from the general worker assignments. It describes this repository's own docs test, so it moves to the contributor verification checklist, which keeps `npm run test:docs:archived` and `tests/pinned-node.sh` as repository-local checks.
- Delete this repository's `openspec-loop.json`. Remove the always-passing declaration from the packaged stock fixtures so it can't hide a setup dependency.
- Update operator docs, the design principles' known gaps, and the version to 0.4.1.

Kept unchanged: the archived history of earlier changes, the per-handoff archive settlement lock, writer settlement proof, candidate freshness checks, native archive validation, and the pure findings-shape rule in `checkVerdict`.

Out of scope: any replacement gate on Verify's checks. Whether verifiers miss agreed checks is left to ordinary deliveries; see design.md.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Removes the four declaration requirements ("Declared final checks pinned at start", "Loop runs the final checks at Verify clearance", "Failed final checks are Verify findings", "Clean Verify requires recorded passing runs"). Updates "Independent implementation verification" so the verifier runs and reports all agreed final checks, its notes stay informational, and no assignment carries the archived-scratch-copy direction. Updates "Main-spec proof across host RPC" so missing closeout proof no longer includes recorded check runs.

## Impact

- Code: delete `src/host-checks.ts`. Edit `host.ts` and `src/host-contract.ts` (RPCs, declaration schema, intent fields), `src/native-closeout.ts` (admission, `prepareIntent`, reconcile, confirmed outcome), `src/loop.ts` (Verify begin and result, Archive gate, stop and release, status), `src/handoffs.ts` (`checkRuns`, `admitted.checks`), `src/workflow.ts` (Verify direction, archived-copy sentence).
- Tests: delete `tests/host-checks.test.ts`. Edit `tests/preflight.test.ts`, `tests/workflow.test.ts`, `tests/native-closeout.test.ts`, `tests/fixtures/workflow-harness.ts`, `tests/fixtures/agent.mjs`, `tests/fixtures/checkout-contender.ts` and `tests/stock-integration.py`.
- Repository: delete `openspec-loop.json`; keep `tests/pinned-node.sh`, `tests/docs-archived.mjs` and the `test:docs:archived` script; version 0.4.1 in `package.json` and `package-lock.json`.
- Docs: the canonical spec, `docs/guides/start.md`, `docs/reference/phases.md`, `docs/reference/status.md`, `docs/design-principles.md` (known gaps) and `CONTRIBUTING.md` (verification).
- Operations: Verify no longer waits for Loop-run checks before the verifier starts. Handoffs started by earlier versions are abandoned, not migrated.
