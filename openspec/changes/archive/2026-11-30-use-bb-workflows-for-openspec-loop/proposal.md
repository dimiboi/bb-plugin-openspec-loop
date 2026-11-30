# Proposal

## Why

Loop currently schedules BB threads, tracks their delivery and retries, and merges Markdown before moving a change. BB Workflows already runs durable agent calls, and OpenSpec 2.1.1 can merge deltas and archive the change in one command. Loop can concentrate on the decisions those tools cannot make, particularly whether an independent check cleared the work and whether an interrupted archive actually finished.

## What Changes

- Keep the parent's named handoff, agreed brief, checkout and selected planning root, including explicit intake of an existing plan. Authorize one submission per handoff and bind worker writes to that stock workflow run. Each phase uses the normal BB plugin context. After clearance, each worker assigned an OpenSpec skill opens the selected installed skill and follows it for the named change.
- Pass explicit findings from independent Review and Verify calls to revision and repair calls. Require an independent recheck of current inputs. Review compares each modified requirement with its canonical scenarios before Apply.
- Gate one native OpenSpec Archive on complete tasks and clean Verify. Record enough evidence before the live command to identify the verified change, expected destination and expected main specs. Bind the native process to the verified physical root. After a lost response, inspect disk and protect shared specs while the result is uncertain. Repeated stock notifications can surface the same recorded outcome.
- **BREAKING** Replace Loop-owned worker lifetimes, per-role thread reuse, dispatch settlement, separate Sync, staged launch grants and legacy receipt reconciliation with workflow run controls and a read-only inspection report for uncertain closeouts. Existing unfinished coordinator runs require inspection before a new run can claim the same work.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers workflow-backed handoff and control, independent checks and repair rounds, native archive, and evidence-based recovery.

## Impact

Affects the packaged server and host, parent skill, CLI, coordinator and run storage, closeout helpers, tests, README and plugin listing. Requires stock BB Workflows and a compatible native OpenSpec CLI in the selected environment. Implementation stays in the managed worktree. A disposable BB instance exercises the packaged handoff through a real stock workflow, and disposable OpenSpec fixtures exercise native closeout. Deployment and Git publication are outside this change.
