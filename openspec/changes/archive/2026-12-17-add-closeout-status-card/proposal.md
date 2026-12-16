# Proposal

## Why

Stock BB Workflows shows a live card for a run's phases, but that card ends with the run. What Loop still holds afterward is visible only when the owner asks the parent agent for `status`: a pending owner decision, a held checkout or archive hold, an unproven submission, or a required inspection. BB 0.52.0 and Plugin SDK 0.6.255, Loop's current minimums, let a third-party plugin add a composer card that refreshes when the server invalidates a tag. Loop can therefore show this state without polling and without raising its minimums.

## What Changes

- Add a read-only Loop card above the composer of the owning parent thread. It lists each open handoff and each active preparation that the thread owns, with the change name and what is holding it:
  - a pending owner decision and its question;
  - archive confirmed while the checkout is still held for writer settlement;
  - an inspection and its first reason;
  - an archive hold;
  - an unproven submission;
  - an owner stop;
  - otherwise, the checkout held while the change is in delivery or preparation.
- The card is hidden when the thread owns nothing open. It has no actions. Answers, resumes and closes continue through the existing CLI in the thread.
- Build the card only from Loop's saved handoff and preparation records. It makes no stock, host or workspace calls. `bb openspec-loop status` remains the authoritative full report, including the stock execution status.
- Add a tagged read RPC that takes the thread ID BB supplies to the card and returns only records whose owner is that thread.
- Make every handoff and preparation write refresh the owning thread's card by invalidating that thread's tag. Writes from the CLI, the phase tool and background work all go through the store.
- Document the card and its limits in the operator docs.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: adds a requirement for the owner closeout card. It covers:
  - the content and its derivation from saved records;
  - filtering by owner thread;
  - refresh when records change;
  - hiding the card when the thread owns nothing open;
  - the stated limit that a local client can name another thread.

## Impact

- **Server:** `server.ts` registers a new RPC contract and handler. `src/handoffs.ts` accepts a change callback in `openHandoffs` and calls it from the handoff and preparation write paths. `src/loop.ts` wires that callback to `bb.rpc.experimental_invalidate`.
- **App:** `app.tsx` registers a composer banner with `app.composer.customize`. The banner uses `useComposer`, `experimental_useRpcQuery` and `experimental_CollapsibleStackCard` from `@get-bb/plugin-sdk/app`. The existing settings section is unchanged.
- **Dependencies:** none new. `engines.bb` and `bbPluginSdk` stay at 0.52.0 and 0.6.255.
- **Experimental APIs:** four `experimental_` SDK names are used, and BB may rename them. The use is confined to one app component and one server call.
- **Docs:** `docs/guides/follow-progress.md` and `docs/reference/status.md`, plus the parent skill if it describes how progress is shown.
- **Tests:**
  - `tests/workflow.test.ts`, or a new focused test, for the projection, the owner filter and invalidation on writes;
  - `tests/docs.test.ts` for the documentation changes;
  - a disposable-instance RPC check through `tests/bb_test_instance.py`.
