# Design

## Context

See proposal.md for why. `existing(owner, request, identity)` in `src/handoffs.ts` refuses any request from a parent that already has an open handoff, unless it is the same request, which counts as a replay. `prepare` repeats that owner check. Records store canonical `workspace.checkout`, `workspace.changeDir` and `workspace.planningRoot`, and `sameWorkspace` compares them. Quarantine lives on the record as `quarantine`. `status(owner)` with no ID uses `records.latest(owner)`. `advance` falls back to `records.latest(owner)` when it quarantines an expired dispatch after a failed exact advance.

## Goals / Non-Goals

- Goal: same-parent admission beside quarantined records only, with path independence proved from canonical identities.
- Goal: untargeted status never reconciles or chooses a target when more than one record is open.
- Non-goal: changing quarantine recording, restoration or stale release, the composer card (it already lists every open record) or the status recovery summary.

## Decisions

1. **Replay probe is separate from admission.** `existing(owner, request, identity)` with no or partial identity, as `startOnce` and `prepareOnce` call it before and after a failed identify, only looks for an exact replay of an open record and returns it. It skips a quarantined record without raising a conflict, and it still refuses for a non-quarantined open record or active preparation. The independence check runs only in the identified admission inside `create` and `prepare`. There an owner's quarantined record is skipped only when the new request carries a full workspace identity on the same host and the new checkout, change directory and planning root are each neither equal to, nor an ancestor or descendant of, any path of that quarantined record. Paths are compared after canonicalisation by `path.relative`. Any failure, or missing or partial identity, refuses with the existing conflict message naming the quarantined handoff. A non-quarantined open record or active preparation of the same parent still refuses. The admission checks run inside the existing immediate transactions, so simultaneous admissions serialize and admit at most one. Rejected alternative: a separate quarantine-aware admission path. It would duplicate the replay and conflict logic.
2. **Untargeted status lists when ambiguous.** The CLI composes untargeted status as `preparationStatus(owner) ?? status(owner)`, and without an ID `preparationStatus` returns the owner's active preparation whenever one exists, so the list must be reachable on that path. Untargeted `preparationStatus(owner)` in `src/loop.ts` therefore returns nothing when the owner also has an open handoff, and the CLI falls through to `status(owner)`. With an ID, `preparationStatus` is unchanged. The count is open handoffs plus the active preparation. When that total is more than one, including a quarantined handoff beside a preparation, `status(owner)` without an ID then returns `{ records: [{ handoff, change, state, phase, quarantine, preparation }] }` from stored rows only, with `preparation: true` on the preparation entry. It makes no stock or host call and submits nothing. With zero or one such record the current behavior stays. Controls already take exact IDs.
3. **Exact target in the advance error path.** The fallback quarantines only when the failed run ID maps to a single record, or when exactly one open record of the owner has an expired `dispatching` submission. Otherwise it quarantines nothing and the original error propagates.
4. **Competing active work on reactivation.** Before the eligible resume transaction removes a quarantine, `resume` refuses if the same owner has another open, non-quarantined handoff or an active preparation. The refusal names its ID, and the quarantine stays.

## Risks / Trade-offs

- [Risk] A caller that parsed untargeted status as a single report gets a list when several records are open. → This only happens when the new admission creates several records. The docs name targeted status for each.
- [Risk] Workspace identity read failures deny admission. → This is intended. The caller can retry once identity is readable, or close the quarantined handoff.
