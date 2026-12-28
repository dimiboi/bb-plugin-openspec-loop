# Tasks

## 1. Supply native skills to the stock live probe

- [x] 1.1 Add an unpaid regression in `tests/test_bb_live_probe.py` using the actual greeting seed, isolated user roots and the Codex resolver in `src/host-workspace.ts`. Demonstrate that the current fixture fails to supply the project skills listed in `src/phase-skills.ts`.
- [x] 1.2 Exercise standalone OpenSpec 2.3.0 with a private custom profile and project scope. Implement bounded generation for `--live` and copy only the three required skill directories. Verify each resolves from the project with the generated content and that provisioning preserves the plan and user configuration.
- [x] 1.3 Check readiness before parent spawn. Test a failed generator and each missing or unreadable skill, including a user copy that could hide the omission. Assert zero launches, an inconclusive report with safe setup and skill details where known, and complete teardown.
- [x] 1.4 Recheck the original monotonic deadline immediately before parent spawn. In an unpaid test, use a controlled clock to expire the deadline as environment creation finishes after successful skill checks and separate Review and Apply saves. Assert zero launches, an inconclusive setup timeout and ordinary teardown. Keep the one-launch control with time remaining and preserve the preference failure tests, prompt, barrier, model choices and two-phase limits.
- [x] 1.5 Update the completion notices section of `docs/contributor-trials.md` to explain automatic provisioning and the untested wake-up outcome on setup failure. Check the documented fields against a failure report and run the documentation test.

## 2. Check trial isolation

- [x] 2.1 Run `sh tests/pinned-node.sh npm run test:harness` and the packaged scripted greeting control. Verify the existing scripted and mixed-provider setup paths still use their intended fixtures and the controls require no paid calls.

## Workflow follow-up

- On the next authorized `--live` run, check whether Review dispatches and the probe exercises its barrier and first Apply transition. A refusal for an unresolved phase skill would disprove the repair. Record the official wake-up verdict separately, including any missing notice attribution.
