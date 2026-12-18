# Design

## Context

- `status` and `advance` call `reconcileIntent` for a bound handoff with an intent. It observes disk through the host `observe` RPC, saves the outcome or an inspection, and releases after a second `releaseProof(r)`.
- `resolve` runs `releaseProof(r)` too.
- `releaseProof` has a `"partial"` scope that checks fully up to the first unknown run and then runs the owner-wide worker, terminal, process and detached-process inventory. Today only `close` and stale release use it.
- When stock answers the archive run as unknown, `releaseProof(r)` throws, so `reconcileIntent` and `resolve` stop before observing.
- The background pass skips intents, and `close` and `releaseStale` refuse them.

`running` in `src/host-detached.ts` reads identity with a fixed `TZ` and locale, and treats unequal `started` strings as a different process.

## Decision 1: owner-only fallback on a definitive unknown run

Add an `owner` flag to `reconcileIntent`, passed by `status` and `resolve` and never by `advance` or the background pass. With the flag set, when `releaseProof(r)` fails because of a definitive unknown run (`isUnknownRun`), and `ownerState(r.owner)` is `live`, Loop retries with the partial scope. It uses the same fallback for the proof before release and in `resolve`. Any other error, timeouts included, throws as now.

Observation, the missing-proof refusals in the native reconcile, and `resolve`'s exact observation comparison are reused unchanged. When the fallback proof fails, the settlement blocker reads "archive run <id> expired from Workflows; history-free proof failed: <reason>". No path reaches the archive gate or invokes the helper.

## Decision 2: deleted owner

A deleted owner cannot run `status`, so the hold stays. When a start by another parent is refused by an intent hold whose owner was deleted, the conflict message names the handoff, says the archive hold stays protected, and says that no other parent inherits resolution authority. This matches the existing hint for an archived owner.

## Decision 3: parse-only start-time comparison

`running` treats `started` as different only when both the recorded and the current values parse to timestamps, `Date.parse` of the fixed-locale `lstart` text, and the timestamps differ. If either value fails to parse, the start time is not evidence of exit. Boot identity comparison stays as it is.

## Tests

- Proven success after expiry confirms and releases both holds.
- A stable inspection closes by exact `resolve`.
- A changed observation is rejected.
- A live worker or process keeps both holds.
- A transport timeout gives no fallback.
- A deleted owner keeps the hold, and a start gets the specific message.
- Conflicting run identity is refused.
- `advance` and `reconcile()` never take the fallback.
- Zero dispatches and zero archive gate calls throughout.
- `running`: an unparseable or differently formatted start time with a live PID stays running, and two parseable, different start times count as exited.
