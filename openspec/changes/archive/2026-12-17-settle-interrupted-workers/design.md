# Design

## Context

See [the proposal](proposal.md) and [the scenarios](specs/openspec-change-loop/spec.md).

The worker settlement proof lives in `src/loop.ts` (`checkListedWorker`, `terminalWorkerFailure`, `checkWorkers` and its final recheck) and `src/worker-settlement.ts` (`failedCallTurn`, `checkDispatches`, the provider-retry decline check). `settledWorker` accepts `error/error` only when `failed` is true. Today `terminalWorkerFailure` returns true only when `r.continuation.accepted` holds a witness for that exact run, call and worker. A worker that failed before Loop saved a continuation acceptance, such as a verifier that never reported, can therefore never be settled. The packaged stock cases `verify-only`, `verify-fallback` and `verify-settlement` work around this by unarchiving the failed worker, sending it a "Controlled settlement fixture no-op" turn and archiving it again.

`checkDispatches` already requires a matching provider-retry `decline` for each failed request. It reads only the most recent decision per thread, so a decision for another request, or an older one, never closes a request.

## Goals / Non-Goals

**Goals**

- Settle a proven terminal failure without a verdict, using one predicate at every point where Loop checks worker settlement.
- Keep every existing blocker: earlier and replaced workers, retries, restart continuations, foreground operations, interactions, background work, terminals, detached processes and stable event tails.

**Non-goals**

- No automatic recovery, scheduling, submission journaling, retry budget, quarantine, status fields or card changes. Those belong to later increments of the interrupted-delivery plan.
- No change to the accepted-result path or the explicit missing-exit exception.
- No new persisted schema. The decline evidence lives only for the duration of one proof run, and the recheck compares against it.

## Decisions

### 1. Prove termination separately from verdict validity

Drop the saved continuation acceptance condition from `terminalWorkerFailure`. Instead require all of the following:

- the coordinator version matches;
- the worker reports `error/error`;
- the exact stock call is live and failed, attached to this worker, and has no stock result;
- `failedCallTurn` finds a unique accepted request and terminal failed turn that explain the call's stock error.

A status string, an archived flag or a connectivity error alone provides neither settlement nor a verdict. Settlement grants no verdict: the failed call stays failed, and Loop never takes its result as accepted evidence.

*Alternative considered:* keep the acceptance requirement and synthesize an acceptance for archived failures. Rejected because it would fabricate a verdict record and mix two meanings in one field.

### 2. Use one predicate at all three checks

The inventory pass (`checkListedWorker` through the owned-worker and stock-worker branches), the per-worker check in `checkWorkers` and its final recheck already call `terminalWorkerFailure` or reuse its `failed` value. Keep a single implementation and pass the same call record to every site. The final recheck must observe the same archive time, status and event tail as the first pass. Any change fails the proof.

### 3. Account for earlier workers and exact retry decisions

Before new write clearance or release, run the full proof for every earlier worker of a retried or replaced call: the existing inventory, retry lineage and restart continuation checks. When a matching provider decline is observed for a failed request, record a decline witness in the proof run: the worker thread, the failed request id and the decision kind. These are the only fields the provider-retry `decision.get` result carries, so the witness has no event identity. The final recheck calls `decision.get` again for the same worker and compares the result with the witness. It rejects a different request, a different kind or a missing decision. A decline for another request, an older decision, a later successful turn or an elapsed interval never closes a request or proves an earlier command exited.

### 4. Tests reproduce the field failure first

Add a harness regression in `tests/workflow.test.ts` with two archived Verify failures after an accepted Apply. The first worker has completed commands and the second has no commands or clearance. Confirm it fails against the current code before changing the predicate. Keep an idle-worker control that settles today and must still settle. Then update the packaged stock cases to stop sending the no-op turn. Archived real failures must now settle, and the existing negative controls must still block uncertain work.

## Risks / Trade-offs

- [A failure without a verdict is settled while a command it started is still running] → The rest of the shared proof is unchanged: foreground operations without exits, background tasks, terminals and detached processes still block. A later successful turn proves nothing about an earlier command.
- [Provider-retry diagnostics expose only the latest decision per thread] → Only an exact match on request closes a dispatch path. Anything else blocks, and the owner sees the blocker.
- [Stock fixtures depend on BB's archive timing] → The cases wait for `archivedAt` before resuming, as they already do.

## Migration Plan

No data migration. Existing handoffs are read as they are. A handoff blocked today by an archived failed worker with complete evidence becomes eligible for explicit owner resume. No worker or stock state changes. Rollback restores the stricter predicate. Records written in the meantime remain readable because the format is unchanged.
