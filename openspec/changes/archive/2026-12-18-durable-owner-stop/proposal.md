# Proposal

## Why

An owner stop is the control that must win over every automatic path, and the next increment adds background triggers that act without a parent turn. Today a stop can be lost or leave work running:

- While a peer handoff holds an archive intent on the same planning root, `stop` throws a claim conflict and persists nothing.
- A stop that lands while a launch is in flight makes the acknowledgement transaction miss. The acknowledged run ID is discarded, the run keeps running and no cancellation is requested.
- When stock is unreachable, `stop` persists `ownerStopped` but then throws, leaving no record that cancellation is still outstanding and nothing that retries it.

## What Changes

- Stop persists first, in a dedicated transaction that ignores peer archive holds and concurrent record changes, then requests stock cancellation.
- A stop before dispatch prevents the dispatch.
- A stop during an in-flight launch keeps the acknowledged or late-bound run for inspection only, requests its cancellation and grants no worker clearance.
- A failed or unreachable cancellation still returns a successful stop. The handoff records the outstanding cancellation and its error. Status reports it with the command that retries it. A later `stop`, `status`, `advance` or `resume` re-requests it once stock is reachable, and clears it when the run is cancelled or terminal.
- Stopped or externally cancelled runs start no successor through `advance`, recovery or a completion replay. Only an explicit eligible owner resume restarts delivery.

Out of scope: background scheduling, startup and worker-event reconciliation (the next increment), quarantine and card work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Run control and recovery gains the scenario "A stop competes with recovery".

## Impact

- `src/handoffs.ts`: a stop transaction, the cancellation record and the acknowledgement comparison.
- `src/loop.ts`: `stop`, `launch`, binding of a stopped handoff, and reconciliation in `status`, `advance` and `resume`.
- `tests/workflow.test.ts`: stop regressions and controls.
- `docs/reference/status.md`, `docs/reference/cli.md` and `docs/guides/review-repair-resume.md`.
