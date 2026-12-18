# Design

## Context

`advance(owner, runId)` in `src/loop.ts` is the shared transition for a completed run. It verifies the run against the reservation, reconciles cancellation, binds a held submission, starts a due infrastructure recovery (`recover`), advances a saved automatic revision through the continuation, or reconciles an archive intent. Replays are safe because every launch goes through the journaled reservation and the dispatch transaction. `status` reconciles held acknowledgements and outstanding cancellations and never launches. `ownerState(owner)` classifies the owning parent as live, archived, deleted or unknown.

Nothing calls these without a parent turn. `server.ts` registers RPC, the CLI and the agent tool only. BB's plugin API offers `bb.background.service` (started after the factory, aborted on reload), `bb.background.schedule(name, cron, fn)` (durable, with one catch-up run for missed times and no overlap), and `bb.events.on` lifecycle events such as `experimental_thread.settled` and `thread.failed`.

`reconcileCancellation` reads stock history, then clears the record or calls `cancelRun` based on that read, without rechecking that the handoff still has the same stopped run and cancellation record. After an explicit resume and a new stop, a delayed read of the earlier run can re-send its cancellation and overwrite the newer run's record, or delete it.

## Decision 1: revalidate cancellation inside the transactions

`reconcileCancellation` captures the cancellation record (run ID, token, state) and the attempt it observed before the stock read. The clear transaction and `cancelRun`'s claim transaction both proceed only when the current row is still stopped, still has the same attempt and stopped run, and still holds the observed record (or none, when none was observed). Otherwise they return the current row unchanged and send nothing. `cancelRun` called from `stop` uses the same check against the row it read.

## Decision 2: one coordinator pass

Add `reconcile()` to the Loop API.

- **Single flight.** A call while a pass is running sets a rerun flag and returns that pass's promise. The pass runs once more when the flag is set.
- **Selection.** Open, unclosed handoffs with `args.recovery`, ordered by due time (a deferral's `dueAt`, or a recorded `reconciliation.nextCheckAt`, otherwise now), at most 10 per pass. Preparations and handoffs without the policy are never selected. Handoffs run one at a time, and the coordinator keeps an in-memory map of unsettled operations by handoff ID. Handoffs with an unsettled operation are excluded before the 10-per-pass limit is applied, so they never occupy batch slots and cannot starve due handoffs. This bounds the work to at most one background operation per handoff: only timed-out operations are left running beyond the current one, and other handoffs, including ones on the same host, are still reconciled meanwhile.
- **Owner.** `ownerState(r.owner)` must be `live`. Otherwise the pass records the reason and does nothing else.
- **Operation.**
  - A bound handoff whose run is terminal in stock gets `advance(r.owner, r.workflowId)`.
  - A queued or running run gets only the cancellation reconciliation when the handoff is stopped.
  - An unbound held submission, or a stopped handoff, gets `status(r.owner, r.id)`.

  The existing guards decide everything else: stops, cancellations, pending decisions, closed handoffs, archive intents, the retry budget and settlement proof.
- **Time bound.** Each handoff's operation races a 120-second timer. On a timeout or error, the pass records `reconciliation: { at, reason, nextCheckAt }` with bounded reason text and `nextCheckAt` one minute later. The timed-out operation stays in the unsettled map until it settles, so later passes skip that handoff and start nothing on it. The first pass after it settles retries the handoff. The pass keeps every claim and reservation. A timed-out launch remains `dispatching` and is held by the existing journal rules. A later successful operation removes the record.

A settlement blocker that `advance` returns without throwing (writers not yet proven settled) is not an error and not a success. The pass submits nothing, keeps every claim and leaves any existing `reconciliation` record untouched. It writes no record of its own: the blocker is shown by `status`, which re-derives it live from settlement inspection, and the next pass after settlement advances once. Only an operation that completes and advances, or finds nothing to do, removes a record.

The record is written by a narrow transaction, like the cancellation writer, that changes only that field. So it never conflicts with the whole-record comparison of live phase calls. Status reports it.

## Decision 3: triggers in server.ts

- A background service runs one `reconcile()` at start and then waits for its abort signal.
- `bb.background.schedule("reconcile", "* * * * *", () => api.reconcile())`. Missed minutes coalesce into one catch-up run, and runs never overlap.
- `bb.events.on("experimental_thread.settled", …)` calls `api.reconcile()` when the thread is a Loop owner or a worker of an open handoff's bound run. Single flight coalesces bursts.

Every registration is disposed with the plugin.

## Decision 4: parent and coordinator share transitions

The coordinator calls the same `advance` with the handoff's owner. A later parent completion for the same run finds the run in `continuation.runs`, or a superseding reservation, and reports the saved successor. A delayed notice for an older run is rejected by the existing supersession checks. No new launch path exists.

## Risks

- A background pass can race a parent action. Both use the reservation, dispatch and clearance transactions, and the tests exercise the overlaps.
- A wedged stock read is never cancelled. It delays only that handoff: the timer frees the pass, later passes skip the handoff while the read is unsettled, and the first pass after it settles retries. Other handoffs continue. The map is lost on restart, which also drops the wedged call, so a restart cannot stack operations.
