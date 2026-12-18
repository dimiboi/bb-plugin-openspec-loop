# Design

## Context

See [the proposal](proposal.md) and [the scenarios](specs/openspec-change-loop/spec.md).

The archived journal-stock-submissions increment added a versioned `submission` record (`reserved`, `dispatching`, `acknowledged`, `bound`) with a retained predecessor, a lease and one shared reserve, dispatch, acknowledge and bind transition in `src/loop.ts` and `src/handoffs.ts`. A definitive rejection is not a state: it restores the retained predecessor and records `rejectedResume`. A `dispatching` reservation without an acknowledgement stays held, and the exact completion-notice binding in `advance` can bind it. Automatic steps are recorded at different moments: `failed-call-retry`, `blocked-retry` and `verify-repair` only when a retry worker obtains clearance, and `plan-revision` when `recordRevision` records a requested revision, either at result time with the live call and worker, or on owner resume with no live call, where the code now writes the placeholders `call: "resume"` and `worker: "loop"`. Stock call history in `src/stock.ts` exposes calls, child threads, provider retry attempts and request lineage. Worker events in `src/worker-settlement.ts` expose requests and `retryOfRequestId`.

## Goals / Non-Goals

**Goals:** exact reconciliation of a held journaled submission, one successor per completed transition across overlapping triggers, and a stable record of every observed retry dispatch.

**Non-goals:** quarantine, the scheduler, automatic recovery, retry budgets, and new card or status recovery summaries. Uncertain submissions stay held under the existing owner status, stop and close controls.

## Decisions

### 1. Exact identity for late evidence

A stock run reconciles a journaled reservation only when all of these match the saved reservation: run ID or exact terminal notice, project, environment, owner, handoff, attempt, `resumedFromRunId` against the retained predecessor binding, and source hash. Put this check in `src/loop.ts`, next to its uses of `matches` (defined in `src/handoffs.ts`), and reuse it for acknowledgement binding, completion notices and resume reads. A run ID hint from the owner or a recent run list never proves presence, absence or uniqueness. A moved parent (a different project or environment) refuses reconciliation, with a diagnostic. A definitive stock rejection before creation restores the retained predecessor only against the unchanged record, as today.

### 2. Held uncertain resume

For a resume reservation in `dispatching` with no trusted acknowledgement and no exact terminal notice, status reports the missing evidence (acknowledgement or terminal notice), the retained predecessor and the recheck action: the exact `advance` with the completed run ID, or owner status. Resubmission, `--abandon-unbound` (resume reservations were never abandonable) and clearance are refused. An exact matching terminal notice reconciles it once through the shared bind step. A repeat of the same notice replays the saved result. An owner stop recorded first wins, and the late binding is recorded for inspection only.

### 3. One successor per completed transition

Key each successor reservation by the completed predecessor run and the transition. Make the successor reserve transaction reject a second reservation for the same key, and let any later trigger (completion replay, repeated advance, manual resume) return the existing successor's status. A trigger carrying an older run ID than the handoff's current binding returns status and changes nothing.

### 4. Retry dispatch records independent of clearance

Add `dispatches` to the handoff body: one entry per observed dispatch, with `run`, `call`, `worker` and `request` where available, `kind` (`provider-retry`, `stock-replacement`, `loop-retry`), `failure` when observed, and flags `cleared` and `completed`. Reconcile the list from stock call history, worker metadata and request lineage on each status read and launch-related operation, and write it only when it changes. Deduplicate on the identifiers present, and record missing identifiers explicitly. A replacement under one call and a retry in the same worker are distinct entries. Backfill the existing automatic step once per logical retry, even when the second worker never obtained clearance, without counting one dispatch twice. An automatic step keeps `kind`, `reason` and `at` always. Its `run`, `call` and `worker` become optional in `RunStep` and are omitted when not observed, and the step lists the omitted names in `missing`. This covers every step kind: a `plan-revision` step recorded on resume without a live call drops the `call: "resume"` and `worker: "loop"` placeholders, omits `call` and `worker` and lists them in `missing`. A backfilled step also carries the `request` of its dispatches entry, so the two records correlate without a second copy of the failure. Keep no raw transcripts.

### 5. Status documentation

Describe `submission.state`, the held-resume fields, the `dispatches` entries and the changed `automaticSteps` shape (optional `run`, `call` and `worker`, `missing`, `request`) in `docs/reference/status.md`. Check the documented field names against fixture status output in a test.

## Risks / Trade-offs

- [Reading history on every status read costs requests] → Reuse the history reads status already makes, and write only on change.
- [Stock may omit some identifiers] → The record names the missing identifier, and deduplication never merges entries across a missing key.

## Migration Plan

JSON-body fields only. Legacy records without `submission` or `dispatches` read as before, and the dispatch list is backfilled on first reconciliation without changing any other field. Rollback: older readers ignore the new fields.
