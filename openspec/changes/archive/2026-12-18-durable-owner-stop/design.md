# Design

## Context

`api.stop` in `src/loop.ts` reads the record and calls `records.update(r, v => { v.ownerStopped = true })`, then `stockFor(r).stop(r.workflowId)` when a run is bound. `records.update` in `src/handoffs.ts` compares the whole record and calls `peer(...)`, which throws a claim conflict while another handoff holds an archive intent on the same planning root. So a stop can fail before it is persisted. When the stock call throws after persistence, the error propagates and nothing records that cancellation is outstanding.

`launch` moves the exact reserved record to `dispatching`, calls stock, and on a reply calls `records.acknowledge`, which also compares the whole record. A stop committed during the stock call changes the record, so the acknowledgement misses and `launch` returns without the run ID. The run keeps executing and no cancellation is requested. A later exact completion notice can still bind it for inspection, which existing tests cover. A still-running run sends no notice.

## Decision 1: a dedicated stop transaction

Add `records.stop(owner, id)`: one immediate transaction that reads the current row for that owner and handoff, sets `ownerStopped`, and saves. It performs no whole-record comparison and no peer-hold check, because a stop adds no work and must not depend on shared specification access. Closed handoffs keep their current handling. `api.stop` uses it, then requests cancellation (Decision 3).

## Decision 2: stop wins over dispatch and binding

- `records.dispatch` refuses a stopped row explicitly, in addition to the whole-record comparison. The comparison already refuses a changed row, so a stop that commits during a recovery recheck or any other await before dispatch already prevents the launch today; the explicit guard is hardening, and the tests for it are controls.
- `records.acknowledge` accepts a row whose only differences from the expected record are the stop fields (`ownerStopped` and the cancellation record). It saves the run ID as acknowledged. When the row is stopped, `launch` binds the run for inspection only, using the existing stopped-binding behavior, and requests its cancellation (Decision 3). Phase clearance already refuses a stopped handoff.
- A stop can also commit after the acknowledgement and before binding, for example while `launch` reads stock history to verify the acknowledged run. `records.submission`, which binds the run, likewise accepts a row whose only differences are the stop fields, so settlement still binds the run for inspection. When no run is bound yet and the submission is acknowledged with a `runId`, `api.stop` requests cancellation of that `runId` and records `cancellation` itself. Either path requests it once for the run; the second sees the recorded `cancellation.runId` and does not repeat the request.
- Cancellation does not depend on verification. When `launch` acknowledges a run for a stopped handoff, it requests cancellation of the acknowledged `runId` and records `cancellation` (with `error` when the request fails) whether or not verification binds the run. If the stop committed during `client.launch` and the stock history read then throws or mismatches, `settle` records only the diagnostic and binds nothing, so `launch` itself makes this request; `api.stop` saw no `runId` and requested nothing. The recorded `cancellation.runId` keeps the once-per-run rule.
- Every other path that binds a run to a stopped handoff, such as a late exact completion notice, requests cancellation the same way when the run is not terminal.

## Decision 3: outstanding cancellation

Record `cancellation: { runId, requestedAt, error? }` on the handoff whenever Loop requests stock cancellation for a stopped handoff's run. A request that throws keeps `error` (bounded text). The stop still returns successfully, with `ownerStopped` persisted, and the report includes the cancellation.

The cancellation is outstanding while `error` is set. `stop` (idempotent), `status`, `advance` and `resume` re-request an outstanding cancellation once when stock is reachable, and clear `error` on success. Any of them clears the whole record once stock history shows that run cancelled or terminal. Status reports the record and the exact `bb openspec-loop stop <handoff> --json` command that retries it. Re-requesting cancellation is the only stock write these reads may make. Nothing here launches work.

## Decision 4: only explicit resume restarts

The existing guards stay: recovery eligibility, revision advance and completion replay refuse stopped handoffs and cancelled runs. Tests cover them as controls. An explicit owner resume keeps its existing settlement and input checks. It clears `ownerStopped` and any `cancellation` whose run is terminal.

## Risks

- Ignoring a peer hold in the stop transaction is safe because a stop writes only the stopped handoff's own row and adds no work.
- Accepting an acknowledgement after a stop records a run that the stop could otherwise not cancel. It never grants clearance.
