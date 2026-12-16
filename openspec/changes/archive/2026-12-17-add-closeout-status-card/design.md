# Design

## Context

See proposal.md for motivation and specs/openspec-change-loop/spec.md for the required behavior.

The current state that shapes the approach:

- **Records:** Loop saves each handoff and preparation as a JSON body in its own SQLite (`workflow_handoffs`, `workflow_preparations`). Every write goes through two functions in `src/handoffs.ts`: `save` for handoffs and `savePreparation` for preparations. Each call happens inside a synchronous `db.transaction`. Pruning deletes only closed handoffs and released or promoted preparations.
- **Fields the card needs**, all already on the saved bodies:
  - `owner`, `request.change`, `closed`;
  - `decision` (`answer`, `automatic`, `question`), `outcome`, `inspection.differences`, `intent`;
  - `workflowId`, `ownerStopped`;
  - for preparations: `released`, `promoted`.
- **Why the card cannot reuse `status`:** `report()` in `src/loop.ts` builds the full status. It reads stock history, may run release proofs, and calls the workspace host. It is too heavy and too fallible to run on every card refresh.
- **The app today:** `app.tsx` registers only a settings section. `server.ts` registers one RPC contract, `preferencesContract`, with `bb.rpc.register`.
- **SDK support:** a spike against the BB 0.52.0 source, which ships SDK 0.6.255, confirmed the following are available to third-party plugins at Loop's current minimums:
  - `app.composer.customize` with `banners`;
  - `useComposer().scope.threadId`;
  - `experimental_useRpcQuery`;
  - `experimental_CollapsibleStackCard`;
  - contract `tags`;
  - `bb.rpc.experimental_invalidate`.
  
  The same spike found that an RPC handler's context does not identify the thread that made the call. Stock Workflows uses this exact pattern for its own composer card.

## Goals / Non-Goals

**Goals:**

- One pure function, from saved records to card rows, that unit tests can cover without BB.
- A refresh on every record write, whichever path made it.
- No change to status, CLI output, record shape or minimum versions.

**Non-Goals:**

- Message directive or right-panel surfaces.
- Actions on the card.
- Showing stock phase or execution status. Stock's own card covers these.
- Showing closed handoffs.
- Proving which thread called the RPC. BB provides no way to do this.

## Decisions

### 1. Build the card from records, not from `report()`

A pure function, `closeoutRows(handoffs, preparations)`, maps each open handoff and each active preparation to a row: `{ kind, id, change, reason, detail? }`. It applies the precedence from the spec.

| Order | Condition on the record | Reason shown | Detail |
|---|---|---|---|
| 1 | `decision` exists, has no `answer`, and is not `automatic` | `decision` | the question |
| 2 | `outcome` exists | `archive-settling` | |
| 3 | `inspection` exists | `inspection` | `differences[0]` |
| 4 | `intent` exists | `archive-hold` | |
| 5 | `workflowId` is missing | `submission-unproven` | |
| 6 | `ownerStopped` is set | `owner-stopped` | |
| 7 | none of the above | `delivery` | |

Preparations always map to `preparation`.

- **Why:** this is cheap and deterministic, works when stock or the host is down, and is easy to test.
- **Alternative considered:** calling `report()` per handoff. Rejected because it makes stock and host calls on every refresh. It also takes part in settlement proofs, which a passive UI read must never trigger.
- **Precedence:** it puts what needs the owner first (the decision), then held resources, then plain progress.

### 2. A separate RPC contract with an owner-thread tag

Add `closeoutContract` with one read, `closeout`:

- **Input:** `{ threadId: string }` (non-empty).
- **Output:** `{ rows: Row[] }`.
- **Tags:** `({ threadId }) => ["loop-closeout:" + threadId]`.

The handler selects open handoffs and active preparations whose `owner` equals `threadId` and returns `closeoutRows`. Register it in `server.ts` next to `preferencesContract`.

- **Why a separate contract:** the settings and closeout features stay independent, and the tag declaration stays local to the read that needs it.
- **Owner query:** the store already has `openRows()` and `activePreparations()`. Filtering them by owner in the store module avoids a new SQL shape. If profiling ever shows the cost matters, add `json_extract(body,'$.owner')` to the WHERE clause.

### 3. Invalidate in the two store funnels

Add an optional `onChange?: (owner: string) => void` parameter to `openHandoffs`.

- `save` calls it with the saved record's owner, and also with the previous owner when the row existed under a different owner.
- `savePreparation` does the same for preparations.
- `loop.ts` passes `owner => void bb.rpc.experimental_invalidate(["loop-closeout:" + owner]).catch(() => {})`. If the result is not a promise, wrap the call in `try`.

Why this is safe:

- **Timing:** the call happens inside the transaction, before commit. This is still correct, because transactions are synchronous. Any card read it triggers runs on a later event-loop turn, after the commit. A rolled-back transaction causes at most one extra refresh, which returns unchanged data.
- **Coverage:** CLI commands, the phase tool, completion `advance`, stale release and archive settlement all write through these two functions, so every path refreshes the card.
- **Pruning:** pruning deletes only rows the card already hides, so it needs no invalidation.
- **Tests:** existing tests call `openHandoffs(db)` without a callback and keep working.

Alternatives considered:

- **Invalidating in each `loop.ts` call site:** rejected, because it is easy to miss one.
- **A database trigger:** rejected, because SQLite cannot call back into the plugin.

### 4. Composer banner in the app

Add the card to `definePluginApp` with:

`app.composer.customize({ id: "openspec-loop-closeout", scopes: ["thread"], banners: [{ id: "closeout", chrome: "bare", component: CloseoutBanner }] })`

- **`CloseoutBanner`:**
  - Reads `useComposer().scope.threadId` and calls `experimental_useRpcQuery` with `closeoutContract`.
  - Returns `null` when there is no thread, no data or zero rows.
  - Otherwise renders one `experimental_CollapsibleStackCard` whose title is the number of open changes. It sets `isActive` when any row is a `decision`, and lists one line per row: change name, reason label and detail.
- **On a read error:** it renders nothing. The CLI status remains available, and a card that is broken but visible would add noise.
- **Thread ID:** it comes only from `useComposer`, which BB supplies. It never comes from message content.

### 5. The documented trust limit

The handler checks ownership against the thread ID it receives, but it cannot prove the caller is that thread. Any local client, such as the BB app, `bb plugin rpc call` or an agent's CLI, can name another thread. The data stays local to the same BB user and the read changes nothing, so Loop accepts this limit, as stock Workflows does. `docs/reference/status.md` will state it.

## Risks / Trade-offs

- **[Experimental SDK names are renamed]** → The use is confined to one component and one server call. `bb plugin types --check` and the typecheck fail loudly on a rename.
- **[The card disagrees with `status`]** → The card shows only reasons taken directly from saved fields, and status keeps the full disposition. The docs say status is authoritative. Unit tests check that a handoff whose status disposition is `inspection` maps to `inspection` and one that is `confirmed-archive` maps to `archive-settling`, using records from the existing harness.
- **[The composer is hidden]** → BB hides banners on archived threads and on threads whose environment was removed. Loop already tells an archived owner to unarchive the thread, and the docs will mention that the card follows the composer.
- **[A refresh storm during busy settlement]** → Each save sends one invalidation for one tag, and BB merges live reads. Save frequency is the same as today.
- **[A decision question is long]** → The card shows the question as BB's card component wraps it, and full context stays in the thread. No truncation logic is added.

## Migration Plan

- No data migration: the card reads existing fields.
- To roll back, remove the banner registration and the contract. Records are untouched.

## Open Questions

- What are the exact display labels for each reason? They can be settled during implementation without changing the spec.
