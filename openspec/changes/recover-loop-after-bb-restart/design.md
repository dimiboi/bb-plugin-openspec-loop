# Design

## Context

The two failures in [the proposal](proposal.md) occur on opposite sides of BB's terminal turn. Disposable BB 0.52.1 recorded a host-daemon interruption during a cleared Review. Loop notified the parent, revoked delegation and refused resume twice across separate runs because the worker reported `error/error`. In the second experiment, BB had already saved success. Both orderly server shutdown and forced termination lost the in-flight callback. For 45 seconds after restart there was no Loop completion, notice or successor. Exact parent inspection recovered the original evidence. One explicit advance then started Apply and subsequent delegation worked. The observation window measures the experiment only.

## Goals / Non-Goals

**Goals**

Keep the original handoff, worker evidence, notice claim and transition policy authoritative. Give the parent one actionable result when BB's callback is lost. Distinguish proof of interruption, proof that work has stopped and permission to continue.

**Non-goals**

No background service, polling, automatic retry, new command or change to ordinary phase routing. Preserve independent Review after an interrupted writer, Verify checkpoints, decision controls, native permissions, Archive intent and checkout release gates. No general recovery of unbound launches or uncertain sends.

## Decisions

### 1. Inspect once at server entry

Register the live settlement listener before taking a snapshot of eligible attempts from the existing open handoffs. Start one bounded pass per plugin load once the SDK can read events and send notices. Use the server entry lifecycle, since the installation hook does not run on restart. Limit concurrent reads, respect disposal and isolate an unavailable worker so other deliveries still get inspected.

Select only current attached attempts without a saved completion. Reuse the executor's exact inspection without a delegation trigger. Recheck the run, current attachment and open state on the latest row before committing the recovered fact. Preserve newer Stop, cancellation and decision evidence. Use the existing notice claim and owner check. Never infer success from idle status or resend a claimed notice. Avoid calling coordinator status on load because it can reconcile Archive intent and release claims.

The first writer of a completion owns the follow-up. A live callback winning the race keeps its ordinary right to qualify one successor. A startup observation winning the race records the outcome and wakes the parent. A later callback cannot turn that observation into an automatic launch. The parent uses exact advance for a recoverable success and the existing explicit recovery procedure for an interruption. Keep cleanup of a retired worker separate from closeout of the OpenSpec change.

### 2. Attribute interruptions using structured BB events

The filtered execution read in `src/execution-evidence.ts` omitted the reason. Include the thread's structured interruption events when examining completion. BB reports `interrupted` on the turn and the reason separately on the thread, after the turn's terminal event and before any later dispatch. Require the verified original spawn, request, accepted input, matching terminal turn and exactly one unambiguous restart reason in that interval. Use event sequence and scope. Reject attribution across intervening dispatches, conflicting interruptions, manual stop evidence or incomplete history. A thread's last reason, nearby timestamp or error text alone cannot identify the cause. The accompanying `thread_command_failed` error is not read here. The settlement proof treats it as a possible provider retry and requires the matching decline.

Recognize BB server and host-daemon restart reasons only when the evidence proves that interruption. BB marks a connection loss on the same host instance with a separate cause. Only a reason without that cause counts as a restart. Bind the cause evidence to the exact saved completion and recheck it against retained history during recovery. Preserve the terminal kind. An interrupted turn cannot itself trigger delegation or supply a verdict.

### 3. Make interrupted workers eligible for proof, then prove settlement

Today `settledWorker` rejects the observed state before cleanup or full verification can run. Use one eligibility rule across cleanup, inventory, direct lookup and the final worker recheck. Allow a matching proven interruption in the error state to reach the remaining checks. Preserve existing failed-turn and idle controls. Simply accepting every error or rewriting an interruption as failure would lose the distinction between termination and settlement.

Keep two independent checks in place.

- **Worker cleanup.** Allow normal cleanup of the exact terminal worker after verifying identity, inactive operations, queues, interactions, commands, tasks, terminals, processes and unchanged worker evidence. Recheck the interruption against the original dispatch before acting. Cleanup must not depend on the worker already being archived. A cleanup reply alone cannot prove settlement.
- **Permission to proceed.** Reuse the complete predecessor proof in `src/loop.ts` and `src/worker-settlement.ts`. Account for every delivered, queued or possible later request. For a possible restart continuation, require fresh BB evidence of retirement that prevents later dispatch, including the existing archived-worker check. Recheck queue and event tail. A restart can also emit `thread_command_failed`, which the dispatch proof treats as a possible provider retry. Verify the actual retry decision for the implicated request and preserve the matching decline and recheck wherever required. Missing closure, changed evidence or a possible writer keeps the claim held with a precise blocker.

Exercise both checks in the packaged reproduction. If the supported BB version cannot prove closure, report the exact missing witness and keep the case failing. Do not substitute elapsed time, absence of a queue entry or a fabricated decline.

### 4. Carry the grant through qualified parent recovery

At completion commit in `src/phase-execution.ts`, leave the original grant suspended for a proven restart. Use the existing suspension projection for terminal work awaiting parent action. Never clear a recorded revocation. A manual or ambiguous interruption, Stop, cancellation or closure wins over restart evidence. A later conflicting observation must prevent carry-forward.

Only an explicit owning-parent recovery that passes the existing settlement, workspace, decision and transition checks can reserve a successor under that grant. Revalidate the governing facts on the latest handoff at reservation, dispatch and clearance. Preserve the recovery trigger and original scope. A subsequent fresh eligible completion can delegate normally. A delivery started without continuation remains explicit. Surface the distinction through existing status and progress fields.

## Risks / Trade-offs

- **A callback races plugin loading.** Exercise both orderings with a deterministic barrier. Count saved attempts, actual sends and worker launches.
- **Inspection misses unavailable evidence.** Leave the handoff inspectable and report diagnostic context. A bounded load pass provides no guarantee of recovery during a continuing BB outage.
- **The baseline rejects recovery before later checks run.** Capture the full sequence through cleanup, retry closure, resume and independent checks in disposable BB. Keep the real Stop and unresolved-continuation controls alongside success.
- **Observation itself repairs a missed completion.** Use a passive scripted parent and read BB events, the journal and fixture launches directly until the trial records its pre-recovery result.
