# Design

## Context

Handoffs live in the plugin database's `workflow_handoffs` table as one JSON body per row (`src/handoffs.ts`). Four transactions close a handoff by setting `closed`: `abandon`, `close`, `release` (confirmed archive) and `resolve` (owner-accepted inspection). Archive holds in `workflow_archive_holds` are deleted by `release` and `resolve`, and `close` and `abandon` refuse a handoff with an archive intent. So a closed handoff never has a hold.

Three readers matter here:

- `existing()` loads and parses every row with `rows()`, then discards the closed ones. Start, its replay and conflict checks, and `create` use it.
- `status` without a handoff ID (`src/loop.ts:593`) also calls `rows()`, and picks the owner's newest handoff, open or closed.
- `rootGeneration()` counts closed handoffs with an archive intent on a host and planning root. The archive gate reads it before the host `gate` call and `reserve` compares it again (`src/loop.ts:1735`). A changed count means a peer completed a closeout during the gate.

That count is why deletion needs care. If a peer's closeout and a deletion of an older closed archive handoff on the same root both happen during one gate, the count is unchanged and the stale gate passes.

## Goals / Non-Goals

**Goals:**

- Bound the number of stored handoffs by the retention period and the rate of new handoffs.
- Keep the archive gate's peer detection correct when rows are deleted.
- Make start cost depend on open handoffs, not on stored history.

**Non-Goals:**

- Shrinking the file after deletion. SQLite reuses freed pages, so the file stops growing at its peak size. No `VACUUM` or `auto_vacuum` change.
- A configurable retention period. The value is a constant until someone needs another.
- An index for lookups by run ID. Retention bounds the table, so a scan stays cheap.
- Compacting closed handoffs into summaries.

## Decisions

### Record `closedAt` at every close

Each of the four closing transactions sets `closedAt = Date.now()` beside `closed = true`. `reservedAt` is not a substitute: a handoff that ran or waited for weeks before closing would be deleted as soon as it closed. Loop supports no earlier plugin versions, so a closed row without `closedAt` does not occur, and the delete leaves such a row in place instead of guessing an age.

`close` treats a handoff that already has an `ownerClosure` as an idempotent repeat by deep-comparing the stored row with the expected closed record. Because the first commit now also writes `closedAt`, that comparison takes the stored value (`closedAt: row.closedAt`), so a simultaneous duplicate `close` still returns the same disposition instead of failing as a concurrent change. The first close keeps its original `closedAt`; a repeat never rewrites it.

### Delete on plugin load and on create

One helper runs a single `DELETE` for rows where `closed` is 1 and `closedAt` is older than 30 days, excluding any handoff an archive hold references. It runs when `openHandoffs` opens the database and inside the `create` transaction. Create is the only operation that adds a row, so pruning there bounds the table without touching the four close paths. The hold exclusion costs one subquery and guards against deleting evidence that a hold depends on, even though current code never leaves one.

Alternatives: pruning in each close transaction touches four paths for the same effect. A timer adds a scheduler for no benefit, because growth happens only at create.

### Replace the closeout count with a monotonic generation

A new table `workflow_root_generations (host, root, generation)` holds one counter per host and planning root. `release` and `resolve`, the two transactions that close a handoff with an archive intent, increment it in the same transaction. `rootGeneration()` reads the counter, with zero when the root has no row. Deleting handoffs never changes it, so a peer closeout always changes the value the gate compares.

The table grows only with distinct planning roots that have completed an archive. That is bounded by the projects in use, not by the number of handoffs.

Alternative: never delete closed handoffs that have an archive intent. This keeps most of the growth, since most closed handoffs reach archive.

### Query open handoffs and the latest handoff in SQL

`rows()` is replaced by two queries. `open()` selects only rows whose `closed` is not 1, for `existing()`. `latest(owner)` selects the owner's newest row by `rowid` with `LIMIT 1`, for status without an ID. Behavior is unchanged: status without an ID still returns the newest handoff, open or closed, as long as it is retained.

## Risks / Trade-offs

- [An owner asks about a run more than 30 days after it closed] → Status reports an unknown handoff. The archived change in Git keeps the durable record, and the CLI reference states the retention period.
- [A clock change makes a recent handoff look old] → It is deleted early. Only closed handoffs are affected, and no claim or hold depends on them.
- [Deleting during create lengthens the create transaction] → The delete touches at most the rows that crossed 30 days since the last create.

## Migration Plan

None. The new table is created on load like the existing ones, and Loop supports no earlier plugin versions. Rolling back means installing the previous plugin version, which ignores the new table and the `closedAt` field.
