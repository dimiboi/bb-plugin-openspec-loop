# Design

## Context

`src/handoffs.ts` already persists the current submission arguments, attempt, predecessor, bound workflow ID, clearances, assessment, intent and latest accepted phase result. Its immediate `update(expected, fn)` transaction compares the entire stored record before saving. Start excludes closed records and checks physical root holds separately. Today `report` interprets every closed record without a confirmed outcome as owner-resolved. Its phase and stock result depend on retained history.

`settled` reads paginated history, rejects a nonterminal run, tests each referenced child only for `active`, and calls the pinned host to probe known PIDs. The history decoder currently discards page totals, call indices and retry details. A terminal stock status by itself cannot establish which workers have stopped.

## Goals / Non-Goals

Close should be a metadata-only decision using existing owner lookup, handoff comparison, stock reads and host process probes. The change needs no new scheduler, native OpenSpec operation, database table or background monitor. Cancellation remains a separate, resumable stock operation. All examples and tests use synthetic handoffs.

## Decisions

1. **Start from the owner's stored record.** Resolve the supplied handoff or current run ID with `records.owner`. Return status directly for a previously owner-closed record. Preserve existing outcomes for previously archived or resolved records. An open record must already have a bound workflow ID and no intent. Return an identified blocker for an unbound start or resume, or an intent requiring inspection. Do not bind a candidate during close. An assessment is a proposal for a future invocation and grants no archive authority.

2. **Prove the exact run and every call.** Extend the existing stock reader only as needed for this proof. Compare the returned run ID and `matches(record, run)` (origin, project, environment, stored source hash, complete arguments including attempt, and predecessor). Require a terminal stock status. Check each page's run reference, cursor, returned count, total and continuation, and reconcile call indices and identities to that total. Reject gaps, duplicates, partial reads, mismatches and unsupported statuses. Account for the current attempt's clearance and latest accepted call against this history, preserving the distinction between the last stock call and the last accepted Loop result. Cached calls or calls cancelled before dispatch can lack a live child only with positive evidence of that execution mode. Missing history is a blocker.

3. **Account for every worker that could still write.** Inspect all live-call children, including replaced workers on retried calls and any child recorded by Loop. If retry metadata implies more workers than can be identified, refuse close and name the call. Check each child's identity, project and environment and use BB runtime and queue evidence for settlement. The SDK's thread response includes status, runtime display status, queued message count and active background agent count. Require affirmative quiescence and zero pending work, including provider retries. An archived flag or a child lookup failure alone is insufficient. Run existing known-process checks using the recorded host ID. A malformed process report, failed probe or live PID blocks close. Surface the exact failed check and relevant ID even when stock reports success. Keep the stronger proof scoped to release where existing resume and archive semantics differ.

4. **Commit closure once and fence later work.** Factor the full-record comparison from `records.update` so a dedicated close transaction can reuse it. Inside one immediate transaction, compare the stored record with the snapshot used for settlement, recheck the caller owns that handoff, and require the same bound attempt and workflow, an open disposition and no intent on that handoff. Mark it closed and persist its owner-closure detail together. A peer's archive hold protects the shared root and does not block this metadata update. Keep `peer(r)` on existing guarded operations. Close writes only the target record, preserving its original evidence and leaving the peer record and hold table intact. A concurrent change invalidates this snapshot. Only an already committed identical owner closure is an idempotent success. If resume or archive reservation won, return the conflict and require a fresh owner decision for the current state. Do not retry close against a new attempt automatically.

   A late child always has to obtain current Loop authority. Check closed state on the answer path and at the final clearance boundary, including the repeated-begin branch that currently skips a record update. Audit all phase responses that grant authority after awaited reads. Result acceptance, resume reservation and native authorization must retain their compare-and-update guards. If work starts after the last external observation it must re-enter the guarded path before writing. A worker already holding clearance needs positive settlement before the transaction can proceed.

5. **Keep the old handoff reportable.** Add a small optional owner-closure field to the existing JSON record. Reuse the stored latest verdict, decision, assessment and identifiers. Persist the final stock phase, child and result or failure details needed when they exist only in stock history (a blocked Archive may have only a preceding clean Verify in Loop). Report the original phase and blocker after stock retention expires, label the current stock status `unavailable` on read failure, and return `submit: false`. Historical closed records without the field keep their existing confirmed-archive or owner-resolved interpretation. Document these outcomes in the README and installed parent skill.

## Risks / Trade-offs

- Stock retries can replace the child referenced by a call. Require attributable settlement for all such workers or a specific refusal. The disposable stock integration fixture checks that ordinary settled attempts have sufficient evidence.
- Stock history and SQLite use separate clocks and transactions. Terminal, complete history plus a durable closed-state check before any new clearance protects against a late delivery. Exercise the boundary with controlled interleavings.
- Older records may lack proof for a new close. Leave them open and identify the missing evidence. The two real handoffs are outside the test data.

## Migration Plan

Read the optional closure field in place. Fresh close writes it alongside the existing closed flag. Rollback retains the claim release through that flag, though older reporting code will label the disposition owner-resolved. Reinstalling the updated reader restores the precise label from the preserved record.
