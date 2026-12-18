# Design

## Context

See [the proposal](proposal.md) and [the scenario](specs/openspec-change-loop/spec.md).

`retryGate` in `src/loop.ts` calls `checkWorkers` with a map that holds only `earlier.childThreadId`. Stock can replace a call's child on restart without counting a provider retry. An earlier worker of the same call is then never inspected. The full release proof already finds such workers: `workerInventory` lists the owner's workflow workers and attributes each one to its run and call from stock metadata, and `checkWorkers` then proves every worker in the map settled.

## Goals / Non-Goals

**Goals:** retry clearance checks every worker attributed to the earlier call, under the existing pending and denial window.

**Non-goals:** no change to the release proof, the accepted-result or missing-exit paths, independent Verify or any later recovery work.

## Decisions

### 1. Build the earlier call's inventory from stock attribution

In `retryGate`, collect every worker whose stock metadata names the earlier call in that run. Use the same listing and metadata attribution as `workerInventory`, including archived workers. Make sure the recorded child is in the set. Pass the full map to `checkWorkers`. A worker whose identity conflicts with the run or call fails the check, as it does in the release proof. Do not filter on `providerRetryAttempts`, because a restart replacement counts no provider retry.

*Alternative considered:* run the full `releaseProof` at retry clearance. Rejected because it rechecks the whole resume chain and every writer grant on each begin. Retry clearance needs only the earlier call's workers plus the existing process check.

### 2. Keep the existing window and diagnostics

Keep the pending and denial logic as it is, with the window anchored where it is today. Name the unsettled worker in the reason instead of always naming `earlier.childThreadId`.

## Risks / Trade-offs

- [Listing every owner worker on each retry begin costs more reads] → Retry begins are rare, and the listing is already paginated in batches of 200.
- [Stock metadata may lag a fresh replacement] → An incomplete or conflicting attribution fails the check, so clearance stays pending or is denied. It is never granted.

## Migration Plan

No data migration. Rollback restores the single-worker check.
