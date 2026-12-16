# Tasks

## 1. Card rows from saved records

- [x] 1.1 Create `src/closeout.ts` with:
  - a pure `closeoutRows(handoffs, preparations)` that applies the precedence in design.md Decision 1;
  - a `closeoutContract` that has one tagged read, `closeout`, with input `{ threadId }` and output `{ rows }`.
  
  Add a store method in `src/handoffs.ts` that returns the open handoffs and active preparations of one owner, reusing `openRows` and `activePreparations`.
  
  Verify with new unit tests in `tests/closeout.test.ts`. The tests cover:
  - each of the seven handoff reasons and the preparation reason;
  - agreement with status: harness records whose status disposition (`src/loop.ts`) is `inspection` and `confirmed-archive` give card reasons `inspection` and `archive-settling` from `closeoutRows`;
  - an automatic plan revision that is not shown as a decision;
  - closed handoffs left out: archived, owner-resolved, owner-closed and stale-released;
  - released and promoted preparations left out;
  - two owners filtered apart;
  - an unknown thread returning an empty list.
  
  Build the records with the existing harness in `tests/fixtures/workflow-harness.ts` wherever it can produce them.
- [x] 1.2 Add an optional `onChange(owner)` parameter to `openHandoffs`. Call it from `save` and `savePreparation` with the saved record's owner, and also with the previous owner when an existing row had a different one. Verify with:
  - tests in `tests/closeout.test.ts` showing one notification per handoff save and per preparation save, through `close`, `staleRelease`, `releasePreparation` and an owner answer;
  - the existing callers that pass no callback, confirmed unchanged by `npm test`.

## 2. Server read and refresh

- [x] 2.1 In `server.ts`, register `closeoutContract` with `bb.rpc.register`, using a handler that returns `closeoutRows` for `input.threadId`. Make it reject an empty `threadId`.
  
  In `src/loop.ts`, pass `onChange` to `openHandoffs` so it calls `bb.rpc.experimental_invalidate(["loop-closeout:" + owner])`. A rejection or a throw from that call must be ignored without failing the write.
  
  Add an `rpc.experimental_invalidate` recorder to the harness mock in `tests/fixtures/workflow-harness.ts`. Verify with tests that:
  - an owner answer, a phase-tool write and an owner close each invalidate exactly the owner's tag;
  - a failing invalidate leaves the saved record intact;
  - reading the handler for another owner returns only that owner's rows.
  
  Then confirm that `npm test`, `npm run typecheck` and `bb plugin types --check` pass.

## 3. Composer card and operator docs

- [x] 3.1 In `app.tsx`, register a thread-scoped composer banner with `app.composer.customize`. Its component:
  - reads `useComposer().scope.threadId` and loads `closeout` with `experimental_useRpcQuery`;
  - renders nothing when there is no thread, no data, zero rows or a read error;
  - otherwise renders one `experimental_CollapsibleStackCard` that lists each change with its reason label and detail, and marks the card active when a decision is pending;
  - has no actions.
  
  Leave the existing settings section unchanged. Verify that `npm run typecheck`, `bb plugin types --check` and `bb plugin build` succeed.
- [x] 3.2 Document the card:
  - in `docs/guides/follow-progress.md`: what the card shows, that it disappears when nothing is open, that it follows the thread's composer (hidden on archived threads or removed environments), and that it has no actions;
  - in `docs/reference/status.md`: that status remains authoritative, how each card reason corresponds to status fields, and the limit that a local client can name another thread.
  
  Update `skills/openspec-loop/SKILL.md` only if its progress guidance would otherwise contradict the card. Verify with `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 4. Integration checks

- [x] 4.1 Start a disposable BB instance through `tests/bb_test_instance.py`, then:
  1. Install the built plugin.
  2. In a project thread, reserve a preparation with `bb openspec-loop prepare <change> --brief <text> --json`.
  3. Call `bb plugin rpc call <loop-plugin-id> closeout` with that thread's ID. It must return one `preparation` row. Take the plugin ID from `bb plugin list`.
  4. Call it with another thread ID. It must return no rows.
  5. Release the preparation with `bb openspec-loop release <id> --json`, then call again. It must return no rows.
  6. Confirm that `bb plugin rpc inspect` lists the `closeout` method.
  
  Record the outputs in the phase result. Leave the owner's installed BB and plugins unchanged.
- [x] 4.2 On the final candidate, run and record the results of `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build` and the docs test. Also run the docs test against an archived copy of the change made in a scratch directory.

## Workflow follow-up

- After archive and install in the owner's BB, open a parent thread with an open handoff and confirm the card appears above the composer and refreshes when the owner answers or the checkout is released.
