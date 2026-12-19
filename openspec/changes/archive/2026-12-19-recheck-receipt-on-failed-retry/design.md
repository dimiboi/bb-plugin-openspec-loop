# Design

## Context

In `src/loop.ts`, `live` skips the predecessor check when the previous same-phase call failed. A worker can ask to begin, receive a refusal, then fail before it returns anything to stock. Its replacement sees that failed call instead of the earlier result whose receipt was rejected. Separately, `phase` selects the initial direct Verify checkpoint by call index zero. A replacement has a later index even when no initial clearance was granted.

## Goals / Non-Goals

**Goals**

Make the same proof mandatory across a failed return, including after reload. Distinguish an entry that still requires clearance from a retry following a genuine grant or saved verdict.

**Non-Goals**

No transport migration, new retry allowance, policy changes, revised archive behavior or replacement of durable evidence with stock text. Keep the existing workflow, worker assignments, settlement gates and owner paths.

## Decisions

1. **Validate the predecessor of the retried step.** For full receipt runs use bound stock history and Loop's saved acceptance. Keep the failed call for attribution, settlement and the retry budget. When it lacks an accepted result, locate the actual predecessor of that step and apply the existing exact comparison at begin, including the final live recheck before granting authority. Check identity, live source, status, receipt and every routing field. An earlier unrelated success cannot stand in for the required call. Missing or ambiguous evidence fails closed. A genuine first call has no in-run predecessor. Checking a failed call as if it had submitted a receipt would reject legitimate replacements. Trusting its failed status alone loses the proof.
2. **Preserve accepted work.** A lost return after a saved result is a separate case. Match the actual accepted call and worker to the bound attempt and keep the existing retry or refusal rules, including saved revisions and single-phase results. Avoid treating an older acceptance from a different step as permission. Do not grant a retry from an unverified blocked result. Preserve writer settlement, original inputs after partial writes, changed-input refusals and retry limits.
3. **Use the first actual grant for direct Verify.** Until Loop has granted initial Verify clearance in this bound receipt attempt, repeat the complete existing entry checks on a replacement. Include predecessor settlement and ancestry, the Apply checkpoint under its submitted protocol, history digest, Review and decision gates, pinned identity and current full snapshot. A failed request or a grant in an older attempt cannot count. Use durable clearance evidence scoped to this run and attempt. After the first grant retain ordinary later retry, repair and re-Verify checks. Applying the initial checkpoint to every Verify would reject a legitimate repaired candidate.
4. **Keep the failed call in the reproductions.** In the receipt harness complete Review for Apply entry or Review and Apply for Verify entry. Alter the last receipt, spawn the successor, assert begin refuses, then mark the call failed before it returns the refusal. Request fresh clearance for the same phase without popping the failed call. For direct Verify use the existing deferred failure and timed advance fixture, change the predecessor's Apply receipt after binding and repeat the refused begin and failed return at entry. Assert the retry refuses for the proof failure and the handoff is unchanged. Check valid controls with real grants.

## Risks / Trade-offs

- A special case for retries can accidentally bypass changed-input checks. Exercise a changed direct Verify snapshot before the first grant and normal later rounds after a grant.
- A check against the latest phase name alone can confuse calls from different rounds. Use exact call and attempt identity and test missing or mismatched evidence after reload.

## Migration Plan

Use existing persistent records and the protocol pinned for each submission. No migration or operator action is needed. A rollback would restore the bypass.
