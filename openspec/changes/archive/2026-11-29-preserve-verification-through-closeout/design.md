# Design

## Context

Before this change, `src/coordinator.ts` saves the worker's structured result before a separate reconciliation pass consumes it. Both Review and Verify use that pass. In `finishArchive`, the coordinator saves the confirmed archive path before validating delivery. Only the legacy branch repeats the move check, and v3 can still perform asynchronous validation after that repeat.

The host already groups planning-store Git index records by change in `src/host-evidence.ts`. The shared delivery reader in `src/evidence-reader.ts` captures the implementation index and main-spec index, but its delivery evidence omits the named change's entries in a separate store. Worker Sync and Archive programs receive a projection of Verify evidence and use the packaged reader to check it.

## Goals / Non-Goals

Use the same verdict rules across submission and recovery, and the same staged-plan comparison on the coordinator and worker. Keep the scope to audit findings 1–3. Existing authority for repairs, shared-store writes, archive moves and owner decisions governs retries.

## Decisions

1. **Validate a checker verdict at both boundaries.** Share the clean-verdict predicate in the coordinator. Reject a live submission before saving the result, with a message indicating what to correct. On consumption, apply the same rule before accepting clearance or clearing outstanding findings. A settled invalid result gets a fresh assignment in the same checker thread with the reason and existing findings. Keep the old attempt for history and preserve the existing freshness, decision and read-only checks. Validation solely in the worker input schema would leave a previously saved verdict consumable.

2. **Capture a per-change index fingerprint in the shared evidence reader.** Reuse the host's partitioning and Git record convention so the same entries produce the same digest on both sides. Query the owning repository with literal path scope and deterministic NUL-delimited stage records, including relative paths, modes, stages and object IDs. Distinguish an empty index selection from a failed read. Support planning roots outside Git under the existing non-Git semantics. At Verify bind the entries under the active path. After the filesystem move, check staged entries at that original path and detect unexpected staging under the confirmed destination. A normal archive moves working files and leaves Git's index intact. Hashing the whole store would invalidate a run when a sibling stages its own plan.

3. **Carry Verify evidence through each closeout boundary.** Include the fingerprint in the host snapshot, full digest and comparisons used to distinguish peer main-spec changes from changes to this run. Compare it against the original Verify receipt at Sync admission, worker clearance, post-Sync validation, Archive clearance and final delivery. Include it in the payloads in `src/sync-write.ts` and the Archive grant built by the coordinator. Regenerate the worker library so the delayed command reads the live store index immediately before replacement or launch. A stale command must fail even when the host saw a match at grant time. Route drift before Sync writes to fresh Verify. After partial writes or a move, retain the original receipts and use the existing reconciliation paths.

4. **Make move confirmation the final awaited delivery check.** In `finishArchive`, retain the confirmed path, complete the applicable version-specific checks, and call the existing move-confirmation logic with the saved invocation proof and pinned destination. Require the returned path to equal the initially confirmed path. Its host check establishes actual active-path absence and matches the canonical archive against the verified artifacts. A directory inventory alone gives the same entries for a missing path and an empty directory. Place this check inside the existing reconciliation error handler directly before the synchronous completion/report/claim-release transaction. Keep its generation, decision and claim guards.

## Risks / Trade-offs

- **Index scoping after a move.** Reading only the archive path would lose staged active entries. Exercise a nonempty Verify baseline and an unstaged filesystem move, then independently mutate the original-path and destination-path entries in tests.
- **Delayed workers.** A coordinator-only test can pass even when a generated worker drops a receipt field. Execute actual issued commands after staging the edit and assert on main-spec bytes or the number of Archive invocations.
- **Concurrent filesystem changes.** Git and the planning filesystem do not share a transaction with the run database. Place the last asynchronous move confirmation after every other validation and keep the remaining state transition synchronous. Inject the directory recreation inside final validation to test that ordering.

## Migration Plan

Use a new evidence version for the expanded delivery contract. Keep historical v3, v5 and v6 readers and their original digest layouts for supported post-move recovery, including the v6 saved-destination rule. Apply the common final move check after those versions' own proof requirements. For active older receipts, preserve the existing distinction between demonstrably unwritten Sync, partial or uncertain writes, and a possibly started Archive. Use fresh Verify where existing rules permit it. Compare usable historical per-change entries when recorded and never manufacture a Verify baseline from the live index. Retain the archive, claims, reconciliation gaps and owner decisions whenever historical recovery requires them. An interrupted rollout can resume from the stored version and original receipts.
