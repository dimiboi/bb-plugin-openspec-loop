# Proposal

## Why

When a delivery with a recorded archive intent outlives its stock history, the owner cannot finish it. If Workflows reports the archive run as a definitive unknown run, owner `status` and `resolve` run only the full settlement proof. That proof needs the run's history, so they fail with `UnknownRun`, observe nothing and report a generic blocker. `close` and stale release refuse intents by design. The hold is safe, but there is no path to proven confirmation or exact resolution, even when every worker and process has settled. Separately, the native process check compares recorded and current start times as text, so an unparseable or differently formatted start time would count as proof that the process exited.

## What Changes

- **Expired-history fallback.** For the owner's `status` and `resolve` only, when the archive run is a definitive unknown run and the owner is live, Loop uses full history checks for reachable runs and the existing history-free proof for the missing part: current workers, terminals, recorded processes and detached processes. Confirmation needs complete native proof, verification evidence and a fresh matching disk observation, with settlement rechecked before release. A stable discrepancy closes only by exact owner resolution after renewed settlement and matching re-observation.
- **What stays blocked.** A transport timeout, any other error, missing proof, a deleted owner, conflicting identity or uncertain activity keeps both holds and reports a specific blocker naming the expired run and the failed proof. `advance` and background passes never use the fallback, and Archive is never invoked again.
- **Deleted-owner hint.** A start blocked by an intent hold whose owner was deleted gets a specific message naming the handoff and the protected hold, and saying that no other parent inherits resolution authority. It does not point to an owner route that cannot run.
- **Start-time parsing.** A recorded native process start time counts as different only when both values parse to timestamps and differ.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Interrupted native archive gains "History expires with a protected archive", and its process-identity scenario covers time-zone-independent reads and parse-only comparison. Release of stale claims at start gains "A blocker with an archive intent has a deleted owner", and its archive-intent scenario applies while the owner exists.

## Impact

- `src/loop.ts`: `reconcileIntent`, `status`, `resolve`, and the start conflict hint.
- `src/host-detached.ts`: `running`.
- `tests/workflow.test.ts`, `tests/native-closeout.test.ts` and `tests/host-detached.test.ts`.
- `docs/guides/close-out.md` and `docs/reference/status.md`.
