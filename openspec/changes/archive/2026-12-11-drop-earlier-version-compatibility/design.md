# Design

## Context

See proposal.md for why. The canonical spec was edited directly before this change. The code still carries the paths the removed scenarios described, plus record-format fallbacks that no scenario names.

Handoff records are JSON bodies in the plugin's `workflow_handoffs` table, typed by `Record` in `src/handoffs.ts`. Current code always writes `admitted` at start (`start()` refuses without an admitted target). `create()` always writes `writerEvidence` with `complete: true` and the frozen `args.phaseModels`. Every Archive assignment from the current workflow source carries `archiveResult: true`. So the optional reads of these fields, and the branches for their absence, serve only records and assignments from earlier versions.

This change will itself run through Loop under the currently installed version. The new code takes effect only after the change is archived, merged and the plugin is updated, with no handoff open.

## Goals / Non-Goals

**Goals:**
- Delete every code path, test and doc passage whose only purpose is to read, resume, settle or close records and assignments written by earlier Loop versions.
- Make the fields current code always writes required in the record type, so the compiler finds any remaining fallback.
- Keep every current behaviour unchanged. Existing tests that exercise current behaviour keep passing, adjusted only where they built old-shaped fixtures.

**Non-Goals:**
- Compatibility with external systems: the BB runtime version gate, stock Workflows wording and pruning, provider-retry decisions, the OpenSpec CLI minimum version.
- The per-record workflow `sourceHash` and its check when binding a stock run. It identifies the run Loop submitted; it is not a compatibility path.
- Parsing of predecessor stock run args (`historicalArgs`). It reads args Loop wrote; only its `propose` entry value and `verifyFingerprint` go.
- The partial intent input accepted by the host `observe` handler, the ignored `retryOf` worker field and the ignored `status --workflow` hint. These may be leftovers too, but they are not clearly version compatibility; leave them for a later change.
- The settlement proof rework and stale-claim release planned in a separate change.

## Decisions

### Clean break instead of a migration

Loop starts from an empty handoff table after the update. The operator moves the existing database file aside first. It holds only closed handoffs from earlier versions.

Alternatives considered:
- **Startup migration** that rewrites old records: compatibility code by another name.
- **Ignoring unreadable records at read time:** same objection, and it hides corruption.
- **Renaming the table in code** so old rows are ignored: works, but leaves dead data and changes every query for a one-off.

### Tighten the record type first, then delete

Make `admitted`, `writerEvidence` and `args.phaseModels` required in `Record`, and drop `writerEvidence.complete`. Remove the fields no current code writes:
- `brief`, `fromExistingPlan` and the `StoredRequest` type;
- `existingProposal`, `proposed`, `proposalComplete`;
- `priorWorkers`, `skillProvider`, `verifyFingerprint`.

Make the missing-exit exception's `observations`, `limits` and `materialEventDigest` required. With strict type checking on, `npm run typecheck` then lists every fallback to remove. That is more reliable than hunting with search.

### Resume uses the frozen phase selections only

Resume passes `r.args.phaseModels` with policy `"frozen"`. The `"legacy"` policy goes, along with:
- `recoverWorkerPreference`;
- `historicalPin`, `pinnedSources`, `inheritedSources`;
- the Propose-stripping of frozen selections.

Tests that used `historicalPin` or `allPhases` as ordinary fixtures get a constant in the test harness instead.

### Resume entry without the plan-writing era

Every current record is admitted, so the entry is `verify` for a direct Verify checkpoint, `revise` for a pending revision, and otherwise `review` when the change directory identity matches. `resumeIdentity` drops the proposal-ownership check.

When the pinned change directory is missing or no longer matches, resume must still refuse. The refusal says the change directory is missing or changed, not that the handoff began before Loop stopped writing plans.

### One Archive observe path

`phase observe` with a recorded intent always returns the stock `awaiting-writer-settlement` result. Removed with it:
- the `archiveResult` input field;
- the assignment flag in `src/workflow.ts`;
- the older branch that observed with `settled: false`.

Owner status is then the only caller of the host `observe` handler, and it always passes `settled: true`. So the `settled` parameter goes too, along with the "Earlier invocation may still be running" difference in `src/native-closeout.ts`.

Changing the workflow source changes its hash. That is safe because no handoff runs across the update.

### Settlement reads the recorded writer grants directly

`writerEvidence(r)` and its `complete: false` reconstruction from `clearance` are replaced by `r.writerEvidence.grants`, and the coverage error for incomplete evidence goes. `priorWorkers` leaves the witness list. Resume no longer seeds `evidence` from `latest`, and no longer deletes fields that are gone.

### Owner answers read one field

The `args.decision ? [args.decision] : []` fallbacks for submissions without `answers` become `args.answers ?? []`. Loop keeps writing `args.decision`, because the workflow script still reads it.

## Risks / Trade-offs

- [A fallback also guards a current edge case] → The type tightening surfaces each read site. Every removal keeps a test for the current behaviour next to it. The resume refusal for a missing change directory gets its own test.
- [Status of an old handoff ID after the update] → Covered by moving the database aside. Without that, reading an old record may fail. That is accepted, because no earlier-version records are supported.
- [Tests lose coverage of shared code when compatibility tests are deleted] → Delete a test only when its scenario was removed from the spec. Otherwise rebuild its fixture in the current shape.
- [The packaged stock integration cases seed a historical run] → The seed is only a section of the `phase-models` case, which also checks current behaviour. Remove just that section (predecessor run, seeded record, resume-rejection assertion, `stock-historical-verdict` marker, `legacyRun` output field) and keep the rest of the case. Run `npm run test:stock -- --case phase-models` to confirm it still passes.

## Migration Plan

1. Land this change through Loop under the currently installed version, then merge it to `main`.
2. With no handoff open, move the plugin's `data.db` (and its `-wal` and `-shm` files) aside, then update the plugin.
3. Rollback: reinstall the previous plugin version and restore the moved database files.
