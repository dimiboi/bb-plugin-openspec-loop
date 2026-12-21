# Proposal

## Why

A clean Verify needs only zero findings and one nonblank string in `checks`. Loop can't tell whether the agreed final checks ran, which ones ran, or whether they passed. A verifier that skips the stock matrix, or reports a failing test as passing, can get a defective change archived. No other gap in the loop leads to that result. Loop should observe the checks itself instead of trusting a worker's claim, as Review already does for its native assessment.

## What Changes

- **BREAKING** Each implementation checkout declares its final checks in a Loop-owned file, `openspec-loop.json`, as `{ "checks": [{ "id", "command", "timeoutMs" }] }`. Start reads, validates and pins the list on the handoff. Start refuses a checkout with no file, an empty list or an invalid entry, and explains how to add one. A later edit to the file applies only to later handoffs.
- At Verify begin, Loop runs every pinned check on the candidate before the verifier starts work. The host runs each check in the background in the pinned checkout with its own timeout. It records the check ID, command, exit code or timeout, duration, output tail and the workspace fingerprint before and after the run, and stops every process the check started. Begin returns `pending` while checks run. Clearance gives the verifier the recorded results.
- Loop saves check runs on the handoff, keyed by attempt and fingerprint, next to `acceptances`. Within one attempt it never reruns a check on a fingerprint that already has a recorded run. A failing or flaky check is fixed in the repository, not retried.
- At the Verify result, Loop adds each failed run as a located finding. A failed run is one with a nonzero exit, a timeout, or a fingerprint that changed during the run. The result then takes the existing repair route, as with Review's native findings. Loop refuses a clean Verify unless every pinned check has a passing run on the verified fingerprint, whatever the verdict's `checks` strings say.
- The archive gate requires the same passing runs. The archive intent carries them, and the confirmed outcome reports them.
- **BREAKING** Drop the nonblank free-text checks rule. `checkVerdict` stays a pure shape check, and a clean result needs only zero findings. `prepareIntent` and reconcile stop requiring nonblank checks and rely on the recorded runs. Free-text `checks` become optional notes for human readers, and nothing routes on them.
- The Verify assignment stops telling the verifier to run all agreed final checks. The verifier judges intent and quality using Loop's recorded runs, and can still run focused checks of its own.
- This repository declares its own final checks in `openspec-loop.json`: unit tests, typecheck, the docs test on an archived scratch copy, and the stock matrix. A new script provides the archived-copy docs test so that no final check depends on a verifier's claim.

Out of scope: starting the checks when Apply's result is accepted, which would shorten the Verify wait. Running checks for Apply, Repair or Review. Choosing a runtime for the checks: the declared command runs with the host's environment and selects its own runtime if it needs one.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Adds a requirement for machine-observed Verify checks: declaration and pinning at start, Loop-run checks at Verify clearance, recorded runs keyed by fingerprint, failed runs as findings, and the clean Verify and archive gates. Updates "Independent implementation verification" so the verifier no longer runs or reports the declared final checks, and a clean Verify no longer needs a nonblank check string. Updates "Main-spec proof across host RPC" so missing closeout proof means a missing passing run rather than blank checks.

## Impact

- Code: `src/host-workspace.ts` or a new host module (the checks file reader and the `runChecks` runner), `src/host-contract.ts` and `host.ts` (the new RPC, and pinned checks in admission), `src/native-closeout.ts` (admission reads the file, and `prepareIntent` and reconcile require runs), `src/loop.ts` (Verify begin, Verify result, the Archive begin gate and status), `src/handoffs.ts` (the `checkRuns` record and pinned checks on `admitted`), `src/workflow.ts` (the Verify direction).
- Tests: `tests/workflow.test.ts` and `tests/fixtures/workflow-harness.ts` (host stub for `runChecks`). Unit tests for the runner (timeout, process-group stop, fingerprint change). Stock fixtures need an `openspec-loop.json` in the fixture checkout.
- Repository: new `openspec-loop.json` and a script for the docs test on an archived scratch copy.
- Docs: the canonical spec, `docs/reference/phases.md`, `docs/reference/status.md`, `docs/guides/start.md` (declaring checks) and `CONTRIBUTING.md` (verification).
- Operations: Verify now waits for the whole declared list, about 25 minutes with the stock matrix, before the verifier starts. Handoffs started by earlier versions are abandoned, not migrated.
