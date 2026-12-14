# Design

## Context

See proposal.md for the motivation. The code this change builds on:

- `start` and `prepare` in `src/loop.ts` call `records.existing`, and `start` also `records.create`. Every claim refusal comes from one `conflict()` helper in `src/handoffs.ts`, which throws a plain `Error` naming the blocker and its owner. The blocker is either an open handoff or an active brief preparation; the message does not say which.
- A preparation is released only by its owner through `releasePreparation`, which sets `released` and `releasedAt` and advances the root generation. Released preparations are pruned by the same retention as closed handoffs.
- `create`, `close` and the other record writes run inside synchronous SQLite transactions. `close` checks that the stored row still equals the record it proved, through `current()`.
- `releaseProof` walks the resume chain with `settlementChain`, which reads complete stock history for each run and throws on the first failure. A run that Workflows has deleted fails with the envelope code `command_failed` and the message `bb workflows failed: Unknown workflow run <id>`, which was checked on BB 0.52.0.
- `workerInventory(r, inventories, callRuns, childCalls, failedCalls, recovery)` accepts a worker in `error` status only through `terminalWorkerFailure`, which ties it to a failed stock call and an accepted continuation witness. Both need run history.
- `workerInventory` and `listWorkers` list `workflows` threads in the project with `includeHidden: true`. On BB 0.52.0 that excludes archived threads: the CLI equivalent returned 10 threads with hidden included and 200 (its default cap) with archived included as well. Today archived workers are reached only through the child thread IDs recorded in run history, so a proof without history must ask for them.
- `listWorkers` accepts a short page as proof of completeness when the BB version is supported.
- `checkProcesses` asks the host's `processes` RPC whether recorded PIDs are alive with `kill(pid, 0)`. Nothing looks for processes that were never reported.
- Retention (`closedAt`, pruning in `create`, the per-root generation counter advanced by `release` and `resolve`) is already on `main`.

## Goals / Non-Goals

**Goals:**

- A stuck claim whose run expired or whose owner was deleted is released by the next start or preparation that needs it, with no database edits.
- An active preparation whose owner was deleted is released the same way.
- The release proof never weakens the ordinary proof: a blocker that is not stale, or whose proof fails, behaves exactly as today.

**Non-Goals:**

- Replacing the ordinary history-based settlement proof. It still covers repair counters, retry paths and sparse history while a run is live or recent.
- Releasing a handoff with an archive intent or spec-root hold. Intents exist only during closeout and status reconciles them promptly, so a stale intent-holder is rare. It stays on the inspection route.
- Treating an archived owner as stale. Unarchiving restores the owner's pending decision and resume.
- Listening for thread-archive or thread-delete events. Release happens when a start needs the claim.
- Letting a non-owner inspect a released handoff. Status stays owner-only; the starter learns of the release from its own handoff's automatic steps.

## Decisions

### Start and prepare retry after releasing a typed conflict

`conflict()` throws a `ClaimConflict` error carrying the blocker's kind (`handoff` or `preparation`) and ID, with the same message as today. `start` and `prepare` each run their current body in a loop. On `ClaimConflict` they ask `releaseStale(blocker, caller)`. If that returns a release, it remembers it and retries the start. Otherwise it rethrows the original conflict, with the archived-owner hint added when it applies. Each released blocker is closed or released, so it cannot block again, and the loop ends at the first blocker it cannot release.

Alternative: release inside `existing()`. Rejected because the proof makes network calls and `existing()` runs inside the `create` transaction.

### Staleness check

`releaseStale` reads the blocker and refuses at once if it has an intent or an archive hold. It then reads the owner thread. A not-found answer, or a thread with `deletedAt` set, means the owner was deleted, and Loop skips stock history entirely, because the history CLI runs in the owner's context. Otherwise Loop walks the resume chain from `workflowId` through each run's `resumedFromRunId`, as `settlementChain` does, reading only each run's header and stopping at the first unknown run, since no run behind it can be found. Only the exact unknown-run envelope marks the blocker stale; any other error leaves it not stale. `src/stock.ts` raises an `UnknownRun` error for that one envelope, so callers can tell it apart.

An unbound blocker with a live owner has no run to expire, so it is never stale and keeps today's inspection route.

### Stale preparations

A preparation has no run, so the only staleness signal is a deleted owner. `releaseStale` reads the owner thread; a live or archived owner leaves the conflict unchanged, and the message already tells the caller to act from that parent. For a deleted owner, Loop runs only the detached-process scan over the preparation's checkout and change directory since `reservedAt`, because a preparing parent launches no Workflows workers. A `staleReleasePreparation` transaction then checks the row is unchanged and neither promoted nor released, and sets `released`, `releasedAt` and a `staleRelease` reason, advancing the generation as `releasePreparation` does. Plan files are left in place.

### History-free proof

The proof:

1. Lists every `workflows` thread in the project, hidden and archived included, and keeps those whose `lifecycleOwnerThreadId` is the handoff's owner.
2. Reads plugin metadata for each kept thread, as `workerInventory` does.
3. Applies the same per-worker checks as `workerInventory`: idle status, or `error` status with an `error` display status, no queued work, no pending interaction, and zero background commands, agents and workflows, with task details when a count is non-zero.
4. Walks the resume chain from the bound run through each run's `resumedFromRunId`, as `settlementChain` does, and stops at the first run Workflows reports as unknown. That run's header is gone, so Loop cannot find any run behind it, and the handoff record stores only the bound run's immediate predecessor. Every run the walk reaches before that point gets the full history-based settlement checks that `settlementChain` applies today: terminal status, writer settlement, dispatch, corrective-send, automatic-retry and restart-continuation coverage. A read failure other than unknown-run fails the proof. When the owner was deleted this step is skipped entirely: Runs can outlive a deleted owner, so this is not because BB removes them. The exemption rests on one fact that task 1.3 confirms on a disposable server: once the owner thread is deleted, no run of that owner that still exists, terminal or not, can dispatch a corrective send, automatic retry or restart continuation. Run reads would also run in the deleted owner's context.
5. Rereads the terminal inventory of each kept worker.
6. Runs `checkProcesses`, including the detached-process scan.

The per-worker checks move into one helper that `workerInventory` and the new proof share, so both apply identical rules. The helper takes whether an `error` worker is acceptable: `workerInventory` keeps deciding that through `failedCalls` and `terminalWorkerFailure`, while the history-free proof accepts any worker whose turn ended in error. Without history Loop cannot tie the error to a failed call, but an errored worker is not running, and that is what settlement needs here. A thread recorded in the handoff but missing from the listing and returning not-found counts as finished.

### Why history-based coverage is exempt only for unknown runs and deleted owners

The canonical settlement requirements demand positive stock evidence that corrective sends, automatic retries and restart continuations can no longer dispatch. For a readable run of a live owner, worker idleness does not supply that evidence, because those can be held while a worker is idle with an empty queue. The exemption therefore rests on missing history or a confirmed stock fact, not on worker state. It covers only the first unknown run, whose history cannot be read, every run behind it, which the walk cannot reach, and every run of a deleted owner, which may still exist but cannot dispatch once its owner is deleted, a stock fact. Every run the walk reaches keeps the full history-based coverage through step 4, so an expired predecessor does not drop coverage for a recent bound run. A run behind an unknown run may still have readable history, because the packaged `retention` case shows an older run outliving a newer one. Its exemption therefore rests on a stock fact, not on expiry: a run that has a successor has handed its pending work over, so it holds no corrective send, retry or restart continuation that can still dispatch. Task 1.3 confirms three facts on a disposable server: this one, including an older run that survives a pruned newer one; that deleting a run leaves nothing held; and that no run of a deleted owner, finished or not, can dispatch. If any of these does not hold, Apply stops and reports the gap. The change adds a "Scope of history-based settlement coverage" requirement saying this.

Scoping by lifecycle owner rather than by run ID removes the need for history. It can include workers from the owner's older handoffs or other workflows. That only blocks a release that would otherwise pass, which is the safe direction.

### Release transaction and disposition

A new `staleRelease` transaction in `src/handoffs.ts` takes the record the proof ran against, checks that the stored row is unchanged with the same comparison `close` uses, and refuses if it changed or gained an intent. It sets `closed`, `closedAt` and a `staleRelease` closure with the reason, the releasing parent and the time. It does not advance the root generation, because no closeout happened. Status reports the disposition `stale-released` and keeps the recorded execution summary. Retention then deletes the row 30 days later like any closed handoff.

The new handoff that start creates records each release in its existing `automatic` steps with kind `stale-release`, the released handoff ID and the reason.

### Owner close of an expired run

`close` catches `UnknownRun` from `releaseProof`, runs the history-free proof, and on success records an ordinary owner closure with stock fields set to unavailable. Every other `releaseProof` failure keeps its current message.

### Complete worker listing without a version assumption

`listWorkers` requests archived threads in addition to hidden ones. After the last short page it reads one more page at offset equal to the IDs found and requires it to be empty, then keeps the existing membership witness. This proves completeness under any page cap, so a short first page no longer relies on the claim that supported BB releases never cap the limit. The existing version gate for inventory stays as specified.

The SDK option for archived threads has to be confirmed against the SDK types first; the CLI names it `--include-archived`.

### Detached-process scan on the host

A new host RPC `detached({ roots, since })` returns processes on the pinned host that:

- were adopted after their parent exited: the parent is PID 1, or on Linux a session manager that adopts orphans, such as `systemd --user`;
- started at or after `since`, the handoff's `reservedAt`;
- have a working directory or an open file under one of `roots`: the checkout and the change directory.

On macOS it reads candidates with `ps -axo pid=,ppid=,lstart=,command=`, then `lsof -a -p <candidates> -Fn` to get working directories and open files. Filtering to orphans that started after the reservation first keeps `lsof` to a few PIDs. On Linux it reads `/proc/<pid>/stat`, `cwd` and `fd`. Any failure to complete the scan is a coverage blocker. `checkProcesses` calls it after the recorded-PID check, so ordinary close, confirmed archive release, inspected resolution and stale release all get it.

## Risks / Trade-offs

- [Workflows rewords the unknown-run message, as BB 0.52.0 did for the moved-environment rejection] → A changed message only makes runs look not stale, which is safe. A unit test pins the exact text, and the stock integration case checks it against a real server.
- [An orphan from the owner's unrelated work sits in the checkout] → It blocks release until it exits, and the report names the PID, command and path, so the owner can stop it.
- [On Linux an orphan is adopted by a subreaper the scan does not recognise] → It is missed, which leaves today's behaviour. Recognised adopters are listed in one place so more can be added.
- [Listing archived workers makes each proof read every archived Workflows thread in the project] → Paging cost grows with history. Retention does not prune threads, so this is a known ceiling, acceptable while proofs run only on close, release and stale starts.
- [Owner deletion is detected by thread lookup, and the not-found shape is not yet confirmed in the SDK] → Confirm the shape first; any other lookup error counts as not deleted.

## Migration Plan

No data migration. Existing open handoffs become eligible for stale release on the first start that they block after the update. Rollback restores the previous plugin version: stale-released handoffs remain closed, and an older version reports them through its closed-handoff path.
