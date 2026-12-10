# Tasks

Line numbers are from the revision this plan was written against and may drift; the named functions, fields and tests are authoritative.

## 1. Legacy coordinator database

- [x] 1.1 Remove `legacy()` and its three start-conflict checks against the `runs` table in `src/handoffs.ts`, the `inspect` parameter of `conflict()` that only they use, `api.legacy` in `src/loop.ts`, and the `legacy` command and usage in `src/cli.ts`; drop the legacy-run assertions from the start-conflict test in `tests/workflow.test.ts` while keeping the rest of that test, and verify `npm run typecheck` and `npm test` pass
- [x] 1.2 Remove the `bb openspec-loop legacy` usage line and table row from `docs/reference/cli.md`, the "Inspect a legacy record" section from `docs/guides/close-out.md`, and the word "legacy" from the start conflicts in `docs/guides/start.md`; verify the docs test passes, including "CLI reference lists every registered usage"

## 2. Plan-writing era leftovers

- [x] 2.1 In `src/handoffs.ts`, remove `StoredRequest` (so `Record.request` is `Request`), `brief`, `existingProposal`, `proposed`, `proposalComplete` and the `"propose"` entry value, make `admitted` required, and drop the removed fields from `hasExecutionEvidence`; in `src/loop.ts`, remove the `"propose"` value from `historicalArgs` and the `propose: "Propose"` phase mapping; verify `npm run typecheck` reports no errors after the follow-on edits in 2.2
- [x] 2.2 In `src/loop.ts`, drop the proposal-ownership check from `resumeIdentity`, use `admitted.identity` in `strictVerifyCheckpoint` and the other `admitted?.identity ?? r.proposed` reads, and select the resume entry from the direct Verify checkpoint, a pending revision or a matching change directory only; replace the "began before Loop stopped writing plans" refusal with a refusal that says the pinned change directory is missing or changed and names the close command; add a test for that refusal, and verify `npm run typecheck` and `npm test` pass
- [x] 2.3 Delete the tests built on `legacyFixture` and the Propose-era resume cases in `tests/workflow.test.ts`, drop the `["propose", "Propose"]` tuple and the `record.proposed = "admitted"` fixture line, and give the abandonment test other execution evidence such as `started`; verify `npm test` passes
- [x] 2.4 Remove the "Resume a handoff that predates plan-first start" section from `docs/guides/review-repair-resume.md` and the paragraph about handoffs from before Loop stopped writing plans from `skills/openspec-loop/SKILL.md`; verify the docs test passes

## 3. Worker model choices

- [x] 3.1 Make `Submission.phaseModels` and the `phaseModels` parameter of `create()` required; on resume, call `resolveWorkerPreferences` with `r.args.phaseModels` and policy `"frozen"`, and remove the Propose-stripping of frozen selections; in `src/worker-preferences.ts`, remove the `"legacy"` policy, `recoverWorkerPreference`, `historicalPin`, `pinnedSources`, `inheritedSources` and `allPhases` if nothing else uses it; remove `skillProvider` from the record and its reads in `src/loop.ts`; verify `npm run typecheck` passes
- [x] 3.2 Replace test uses of `historicalPin` and `allPhases` as ordinary fixtures with a constant in `tests/fixtures/workflow-harness.ts`, drop `createLegacy` from the harness, delete the legacy resume test in `tests/workflow.test.ts`, the two legacy-only tests in `tests/phase-preferences.test.ts` ("legacy verified implicit-only selection keeps the predecessor bound before dispatch" and "legacy stock replay follows the predecessor even after a same-run restart") and the `inheritedSource` constant, and the `skillProvider` assertion; keep the test "legacy keys read as All projects, invalid rows do not fail others, and scopes write independently" because it covers the current `phase-worker:<Phase>` key, invalid-row isolation and independent scope writes: rename it without the legacy framing, replace its `historicalPin` use with the harness constant, and optionally drop only the lines that check ignoring saved `Propose` keys; verify `npm test` passes
- [x] 3.3 In the `phase-models` case of `tests/stock-integration.py`, remove only the historical-seed section: the predecessor run built from the earlier workflow source, the seeded record with `brief` and `fromExistingPlan`, the resume-rejection assertion ("verified historical selection"), the `stock-historical-verdict` marker and the `legacyRun` output field, and adjust the `workflows list` count to match; keep the current-behaviour assertions (explicit `Unsupported reasoning level` validation, start refusing with "BB could not verify the reasoning level" for each phase, zero reservations) and the `close-archive` marker; remove the `stock-historical-verdict` path from `tests/fixtures/agent.mjs`; verify `npm run test:stock -- --case phase-models` passes
- [x] 3.4 Remove the sentence about legacy handoffs needing verified historical choices from `docs/guides/review-repair-resume.md` and "or verified historical" from `skills/openspec-loop/SKILL.md`; verify the docs test passes

## 4. Settlement and evidence fallbacks

- [x] 4.1 Make `writerEvidence` required and drop its `complete` field; replace `writerEvidence(r)` with `r.writerEvidence.grants` in process reporting, `checkProcesses`, writer diagnostics and `releaseProof`, remove the coverage error for incomplete evidence, and remove `priorWorkers` from the record, the settlement witness list and resume; verify `npm run typecheck` passes
- [x] 4.2 Remove the resume step that seeds `evidence` from `latest`, the `verifyFingerprint` field and its fallback when no `verifyCheckpoint` exists, and the `args.decision ? [args.decision] : []` fallbacks in favour of `args.answers ?? []` while still writing `args.decision`; make the missing-exit exception's `observations`, `limits` and `materialEventDigest` required and simplify the `materialEventDigest !== undefined` condition; verify `npm run typecheck` passes
- [x] 4.3 Delete the "legacy initial" and "legacy resumed" writer evidence tests, the test that deletes `writerEvidence` and expects a coverage error, the evidence seeding test, the older missing-exit format test and the legacy single-answer variant in `tests/workflow.test.ts`; verify `npm test` passes and the remaining settlement tests still cover a recorded grant, an unsettled writer and a settled close

## 5. Archive observe and workflow source updates

- [x] 5.1 Remove the `archiveResult` input from `phaseInput`, the Archive assignment flag and its mention in the Archive instructions in `src/workflow.ts`, and the `observe` branch that runs without it, so `observe` with a recorded intent always returns the `awaiting-writer-settlement` stock result; remove the `settled` parameter from the host `observe` contract, `host.ts`, `reconcile` in `src/native-closeout.ts` and its callers, including the "Earlier invocation may still be running" difference; verify `npm run typecheck` passes
- [x] 5.2 Delete the legacy observe test, adjust the test that expects a `settled: false` observation and the assertion on `settled`, update the `reconcile` calls in `tests/native-closeout.test.ts`, remove the non-flag fallback from `tests/fixtures/agent.mjs`, and delete the tests and fixture for runs bound under an earlier workflow source (`older-workflow-source`); verify `npm test` passes
- [x] 5.3 Make the `observe` instruction in `skills/openspec-loop/SKILL.md` unconditional and drop its sentence about older assignments without the flag, and change "The current Archive assignment" to "The Archive assignment" in `docs/reference/phases.md`; verify the docs test passes

## 6. Operator docs

- [x] 6.1 Add the rule "Finish or close running handoffs before updating Loop; a handoff never runs across an update" to `docs/guides/start.md`, remove "Reused workers retain their original titles" from `docs/guides/follow-progress.md`, and correct the OpenSpec version in `PLUGIN_OVERVIEW.md` to the 2.3.0 minimum; verify the docs test passes

## 7. Integration checks

- [x] 7.1 Run `npm test`, `npm run typecheck`, `bb plugin types --check` and `bb plugin build` on the final candidate and record that all pass
- [x] 7.2 Run `npm run test:stock -- --case fresh`, then the full `npm run test:stock`, and record the results
- [x] 7.3 Search `src/`, `tests/`, `docs/`, `skills/`, `server.ts`, `host.ts`, `README.md` and `PLUGIN_OVERVIEW.md` for `legacy`, `older`, `historical selection`, `priorWorkers`, `proposalComplete`, `brief`, `archiveResult` and `2.1.1`, and confirm every remaining hit describes current behaviour

## Workflow follow-up

- Archive the change through Loop under the currently installed plugin, then merge it to `main`.
- With no handoff open, move the plugin's `data.db`, `data.db-wal` and `data.db-shm` aside, then update the plugin.
