# Design

## Context

The coordinator reads active stock history twice during begin. After skipping failed calls for a receipt retry, `live` can reach the start of a truncated list. The code treats this as a first call even when Loop has accepted a predecessor in this attempt. It then writes the grant before computing `outstandingRechecks` from the first read. A missing call on both reads can throw after the write. Losing the call only on the final read can even return clearance.

The stock adapter parses the stop response. `cancelRun` awaits it and discards it, and owner stop returns only the report. The CLI serializes that return value, so a client cannot see the stock `stopped` field.

## Goals / Non-Goals

**Goals**

Reject incomplete required proof without changing authority. Return a successful owner cancellation's actual reply while preserving the durable report and its concurrency guarantees.

**Non-Goals**

No rewrite of history pagination, migration, new retry policy, new status command, extra stock dispatch, archive change or modification of the packaged test harness. Keep earlier transport contracts.

## Decisions

1. **Check the required history on both reads.** In full receipt runs identify the predecessor from the current attempt's durable evidence and the retried step. If an acceptance is required, the end of a shortened list does not prove a first call. Require the actual accepted call and its exact result under the existing identity and receipt checks. Preserve the special case for a matching failed worker with a result saved before its return was lost. Keep genuine first calls, repeated begin on issued clearances and direct Verify entry distinct. Retain the current settlement checks. Requiring a stable terminal inventory for a growing live run would reject valid progress.
2. **Prepare the response before the write.** Use the final live check's validated history and matching call and retry identity for the grant and its context. Prepare the fallible receipt context, including outstanding rechecks, before changing the handoff. Preserve the existing transaction's current-record check and atomic grant, clearance and automatic step. Do not repair a partial grant with a second write. An error on either read must leave the entire handoff unchanged.
3. **Carry the actual stop reply to the owner.** Keep the stop durable before dispatch and preserve the cancellation claim, lease, run and token checks. Pass the successful reply back within that invocation through the direct send or an eligible retry via reconciliation. Return the stock fields at the top level together with the Loop report. Preserve authoritative report fields if names overlap. Keep this reply local to that invocation so ordinary status and callers that only need the row stay unchanged. Never derive success from owner intent, acknowledgement or a later stock status. A failed, skipped or superseded request cannot supply success for the current run. Keep existing failure details, later retry, late binding and duplicate suppression.
4. **Reproduce both windows in the coordinator fixture.** Complete Review for Apply entry or Review and Apply for Verify entry. Remove the predecessor result, observe begin refusal, mark that worker failed and spawn the replacement. Test the missing result and the missing accepted prefix separately. For the final-read race start with complete history and a worker that failed before beginning. In the replacement's snapshot hook replace the calls array with a new array containing only the failed worker and replacement. Mutating the earlier array in place would mask the difference between reads. Require rejection and deep equality of the saved row. For each phase also accept a result, fail the call before stock receives it, then prove a legitimate settled replacement still completes.

## Risks / Trade-offs

- A history check can conflate an earlier attempt with this run. Exercise first calls, reload, direct entry and both accepted lost returns as positive controls.
- Returning a cached answer can misattribute a prior stop. Exercise same-run repeats and stale responses, count actual sends and check the unchanged opt-in integration case.
- A stock reply might contain no success indication. Preserve that absence and any explicit false value.

## Migration Plan

Existing records require no migration. Rollback would restore the two compatibility defects.
