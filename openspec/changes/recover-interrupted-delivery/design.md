# Design

## Context

See [the proposal](proposal.md) and [the recovery scenarios](specs/openspec-change-loop/spec.md). Loop owns SQLite handoffs and native archive authorization. BB Workflows owns execution, worker replacement, history and completion delivery. Its launch interface has no caller idempotency key. A server restart can requeue the same run and replace a child under the same call ID. The provider-retry diagnostic exposes only the most recent decision per thread.

Today `terminalWorkerFailure` generally requires a saved continuation acceptance. A failed verifier that never produced a verdict cannot supply one. The stock integration fixtures work around this by sending archived workers another turn. Separately, a reservation overwrites the active attempt before the launch response is verified. Recovery currently depends on the owner receiving a usable completion notice.

## Goals / Non-Goals

**Goals**

- Keep one authorized delivery recoverable across sleep, lost notifications, network outages and reloads. Preserve attribution to the exact attempt and worker.
- Keep the coordinator independent of the parent's model availability. Use the same guards for background and owner-initiated transitions.
- Make the next safe operation visible even when the pinned host is offline.

**Non-goals**

- No background planning, new owner, model substitution, automatic risk acceptance, forced release, direct execution of phase work by the coordinator, publication or installation.
- No guarantee of exactly-once remote execution across a lost response. Loop can prevent duplicate submissions of its own reservation and deny stale clearance. It cannot revoke an already running shell command by changing a database field.

## Decisions

### 1. Use one recovery decision for all entry points

Extract a deterministic decision over the current handoff, stock observations, host evidence, policy and supplied clock. Keep evidence acquisition and side effects outside it. Run the same checks from owner controls and the server coordinator. Status can retain existing closeout reconciliation and decision recording but must never schedule a launch as a side effect of reading.

Register an initial scan, relevant thread events and a minute schedule through BB's existing server background API. Events mark related handoffs due. The schedule covers missed events and coalesces missed intervals. Select a bounded batch ordered by due time, rotate deferred records and limit per-host concurrency. Apply timeouts to reads and launch transport. Treat launch timeout as unknown execution. Avoid in-memory sleep loops, parent polling and provider calls to test connectivity.

Keep due times, observations and short-lived work claims in a side table keyed by handoff and attempt. A check may lease work, but lease expiry permits another observation only. Use SQLite immediate transactions to compare the expected handoff, generation and policy as each consequential transition commits. The scheduler must not change the whole-record comparison used by live phase calls. Invalidate the owner's existing card tag on visible changes. A delayed result for a superseded generation cannot update the new attempt.

| Observation | Next operation |
| --- | --- |
| Active stock run, queued provider retry or ongoing replacement | Observe again. Never launch alongside it. |
| Host, history or provider diagnostic temporarily unavailable | Save the reason and next check. Retain all claims. |
| Eligible accepted revision | Reuse the existing completion transition keyed by completed run. |
| Proven transient failure, settled and due | Reserve a successor through the common resume path. |
| Missing proof that cannot be reconstructed | Quarantine. Name the missing witness and recheck path. |
| Archive intent exists | Reconcile the original intent only. |
| Stopped, cancelled, pending decision or closed | Suppress autonomous delivery. Finish outstanding stop or observation duties only. |

Stop must win without needing write access to shared specifications. Persist it in a dedicated transaction independent of peer archive holds, invalidate outstanding recovery decisions, and request stock cancellation. Recheck cancellation on reconnect and on a late binding. Never dispatch for a deleted, archived, relocated or unverified parent. Require the original project, host and environment on every launch. Parent completion processing recognizes successors even outside the current single-phase continuation path.

### 2. Journal the transition across the remote call

In the same transaction that reserves the attempt, retain the previous binding, inputs, source hash, answers, checkpoint, reason, budget and intended successor identity. Use unique handoff/attempt and consumed predecessor transition keys. Keep an append-only record of dispatch and binding facts until the handoff is pruned. Keep sensitive content out of diagnostics.

| Persisted fact after interruption | Recovery |
| --- | --- |
| Reserved, no dispatch entered under this protocol | Revalidate the exact source, environment, approvals and evidence. Only the transaction changing reserved to dispatching may send. |
| Dispatching without trusted receipt | The POST may have reached stock. Never resend. Await an exact terminal notice or quarantine. |
| Trusted run ID received | Save it before the first history read. Retry validation against the exact reserved identity, arguments, source and predecessor. |
| Bound or definitively rejected | Replay the saved result. Restore a predecessor only on the existing proven pre-creation rejection, against unchanged state. |

A crash immediately after marking dispatching can leave a request that never reached BB. This is intentionally indistinguishable from a lost reply. A recent run list or operator hint cannot prove absence or uniqueness. Preserve the existing exact terminal `advance` path and initial-only abandonment. Refuse an unproven resume rollback. Quarantine allows unrelated work while evidence is missing. Stock support for durable idempotency keys would reduce this residual uncertainty.

### 3. Prove worker termination separately from verdict validity

Use one predicate for the inventory pass, retry clearance and final worker recheck. Keep the existing accepted-result and explicit missing-exit paths. For an archived failed worker without a verdict, require the exact live failed call with no stock result and a unique request, accepted turn and matching terminal failure from `failedCallTurn`. A status string or connectivity error alone provides neither settlement nor a verdict.

Run the remaining proof unchanged, including archived and replaced workers, repairs, restart continuations, retries, foreground operations, interactions, background work, terminal sessions, detached processes and stable event tails. Check every earlier worker of a retried or replaced call before new write clearance. Preserve the requirement for positive closure of any possible dispatch. Capture a matching provider decline by worker and request when observed, with its event identity, and reject conflicting evidence on recheck. An older or missing decision cannot close another request. A later successful turn alone cannot prove a prior command exited.

Record each observed dispatch independently of clearance. Reconcile from stock call history, worker metadata and request lineage on reload. Deduplicate by run, call, worker and request where available. Record missing identifiers explicitly. A replacement under one call and a retry in the same worker are distinct observations. Backfill the existing automatic step once per logical retry, even if its second worker never began. Do not retain raw transcripts.

### 4. Bound infrastructure retries separately

Freeze a versioned recovery policy on new admissions. Prefer structured provider or host facts. For missing structured metadata accept a narrow transport signature such as `ENOTFOUND` from the matched terminal provider error. Never classify arbitrary model text, test output, tool errors, authentication refusal or an unexplained workflow timeout as infrastructure evidence. When the workflow can recognize a temporary transport error, end that attempt before spawning an immediate fresh worker. Reconfirm attribution in the coordinator before recovery. Otherwise retain the current single retry and block handling.

BB may retry the same turn, replace a worker or requeue a run. Reconcile these first. Wait for a terminal predecessor, positive closure of its dispatch paths and full settlement. A failure during observation costs no launch. For eligible infrastructure successors use delays of 1, 5 and 30 minutes from the respective failures, extended by provider limits. Store absolute deadlines and apply the same bound after reload. Reserve a budget slot transactionally and consume it on entering dispatch, including ambiguous sends. Never spend a second slot for that reservation. This caps additional Loop submissions, not the number of phase calls inside stock.

After three such dispatches, require explicit owner action. An explicit resume does not reset the automatic budget. Continue low-frequency observation of temporary dependencies, backing off to 30 minutes. A clock jump, sleep or expiry of the current ten-minute settling window prompts re-observation only. Keep the original in-attempt clearance deadline. Never count elapsed intervals as failed attempts.

### 5. Preserve independent checkpoints

Use existing submission qualification, frozen phase selection, permissions, skill and workspace identity checks. Revalidate at first clearance. Carry owner answers, grants, findings, committed results and progress limits across attempts.

- A matching accepted Apply followed by failed Verify enters direct Verify. Recheck the full fingerprint and ancestry. Findings still enter repair and fresh independent verification.
- For interrupted writers, preserve edits and checklist progress. Compare against recorded inputs and grant history, check for drift and route through ordinary Review or Revise and Review. Require the writer to inspect the existing diff against tasks and findings before continuing. Hold uncertain scope or activity for the owner.
- When a result was saved before stock lost its reply, use the existing exact accepted-result protocol only where supported. Otherwise require fresh independent assessment. A failed transport cannot promote an unaccepted result.
- Treat a delayed completion as a request to inspect that exact attempt. It cannot advance a different run, erase a later answer or reopen a stop.

### 6. Protect long-lived holds and isolate uncertain delivery

Retain the archive intent, expected destination, verification and main-spec evidence, native process identity and observations until closure. Capture process start and host boot identity where available to detect PID reuse. Keep conservative checks for older records. If only the date changed before authorization, reassess against the same verified inputs and repeat the final gate. Once authorization commits, never retry native execution.

A definitive unknown run permits the existing partial-history proof for owner inspection, with full checks up to the gap and the owner-wide worker and process inventory. Re-observe disk under the same intent and repeat settlement before release. Missing native proof cannot be replaced with a directory name. Stable discrepancies use the existing explicit `resolve` operation with the exact observation. Preserve the hold if the owner was deleted or evidence cannot establish safety. No other parent inherits resolution authority.

Persist quarantine with the affected resources and required evidence. Disallow new clearance, keep existing process checks and preserve archive holds. Check every open record at prepare, start and promotion. Require disjoint canonical checkout, change and planning paths, including aliases and nesting, when bypassing a quarantined parent claim. Preserve one active delivery or preparation per owner. With multiple records, unqualified status lists summaries and controls target explicit IDs. Targeted status rechecks evidence. Only an eligible explicit resume can reactivate quarantined delivery. Stale-claim release at start never closes a quarantined handoff, even when a predecessor run is unknown or the owner was deleted: the claim stays and the caller is pointed to inspection or explicit resume, like the archive-intent exclusion. If evidence never returns, the affected workspace remains protected.

### 7. Make recovery visible without making the card a control surface

Add a separate recovery summary to CLI output alongside existing disposition, stock status, settlement, strict recovery command and checkout release. Include cause, checkpoint, deadline, budget, last observation, held resources and exact next action. Persist a compact card projection. Waiting, scheduled recovery, owner intervention and quarantine are detail lines under the unchanged single hold reason from the existing precedence, not new reasons. Filter by owner, omit secrets and raw errors from the card, and keep it read-only when stock or the host is down.

## Risks / Trade-offs

- A provider can fail again after a successful local check. The submission cap bounds additional autonomous work.
- History may expire or a dispatch may remain permanently ambiguous. Quarantine trades availability of that resource for safety. Never infer absence of work from a timeout.
- A background scan can race with the parent, worker or plugin reload. Revalidate before reservation, dispatch and clearance and exercise all three boundaries with deterministic barriers.
- BB lifecycle and retry behavior can change. Exercise the supported minimum with disposable stock trials and fail closed on missing coverage.

## Migration Plan

Add the recovery tables transactionally and default missing policy to legacy owner-controlled recovery. Keep existing unbound records ambiguous. Apply evidence-based settlement to readable old handoffs without changing their source, reservations or worker histories. New launches disclose the policy. Prune associated records only with eligible closed handoffs.

For rollback, disable background scheduling, drain in-flight dispatches and retain journals. Keep owner controls on the compatible reader until concurrent quarantines, uncertain submissions and outstanding holds are resolved. Downgrade only after open records using new semantics have drained. Never restore an older database snapshot over later execution evidence.
