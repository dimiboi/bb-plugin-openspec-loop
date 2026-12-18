# Proposal

## Why

Every Loop transition after launch still depends on the owning parent: it must receive a usable completion notice and run `advance`. After a laptop sleep, a server restart or a lost notice, a due infrastructure recovery, a saved automatic revision or an outstanding cancellation waits indefinitely. The reviewed interrupted-delivery plan moves this to a server coordinator that uses the same guarded transitions. The stop guards are now in place. One stale-read race in cancellation reconciliation remains and must close first, because background passes make delayed reads common.

## What Changes

- **Stale-read guard.** The cancellation claim and clear transactions recheck the stopped state, the target run and attempt, and the cancellation record observed before the stock read. A delayed read never re-sends a cancellation to an earlier run, replaces a newer run's cancellation or deletes it.
- **Coordinator pass.** One single-flight pass over a bounded batch of open handoffs that carry the pinned recovery policy, ordered by due time. For a live owning parent, it runs the parent's own `advance` for a bound terminal run, or the read-only status reconciliation for a held submission or outstanding cancellation. Queued or running stock work gets nothing.
- **Triggers.** A startup scan, a once-a-minute schedule whose missed intervals coalesce into one run, and worker or parent thread lifecycle events, all registered in `server.ts` and disposed with the plugin.
- **Visibility.** An unavailable host, stock read or transport, or an operation over its time bound, records a reason and next check on the handoff, keeps all claims and appears in status.
- **Authority.** No background submission for preparations, handoffs without the policy, stopped, closed or pending-decision handoffs, or an archived, deleted or unverifiable owner.

Out of scope: the parent skill and progress guide (the next increment), quarantine and the closeout card.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`:
  - Run control and recovery gains "Recovery continues after sleep or restart" and "Recovery authority is absent or withdrawn", and its stop scenario covers stale reads.
  - Stock workflow execution extends "Multiple triggers see a completed attempt" to the schedule and lifecycle events.
  - Completion-driven revision recovery lets the coordinator advance a saved revision.

## Impact

- `src/loop.ts`: cancellation transactions, a `reconcile` pass on the Loop API, and status output.
- `src/handoffs.ts`: a narrow writer for the reconciliation record.
- `server.ts`: background service, schedule and event registration.
- `tests/workflow.test.ts` and a server registration test.
- `docs/reference/status.md` and `docs/concepts.md`.
