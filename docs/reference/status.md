# Status JSON

Read this when you need to interpret a Loop report or parse it in an agent or script.

`bb openspec-loop status --json` returns the owning parent's active preparation first, then its latest delivery handoff, or JSON `null` when neither exists. A preparation receipt has `preparation: true`, an `id`, the selected `change`, `workspace` and agreed `brief`. It also reports `released` and `checkoutReleased`. Look up a released preparation by its ID. Once promoted, that ID resolves to the delivery handoff.

The table describes a delivery handoff report. An omitted key is absent from serialized JSON. A nullable key can be present as JSON `null`. The [report function](../../src/loop.ts) defines the contract.

| Field | Meaning | JSON presence | Nullable |
| --- | --- | --- | --- |
| `disposition` | Loop's closeout verdict. See below. | Always | No |
| `checkoutReleased` | Whether this handoff released its checkout claim. | Always | No |
| `settlement` | Current diagnostic from an incomplete writer-settlement check on an open handoff. | When available | No |
| `settling` | `{ run, call, worker, since }` while a worker is still finishing the turn in which it reported. Shown in place of `settlement` for up to 10 minutes after the run ended. See below. | When settling | No |
| `automaticSteps` | Retries and re-routes Loop made on its own. See below. | Always, possibly empty | No |
| `recoverySummary` | One read-only summary of what recovery is doing and what happens next. See [Recovery summary](#recovery-summary). | Always | No |
| `dispatches` | Every retry dispatch Loop observed, whether or not its worker obtained clearance. See below. | Always, possibly empty | No |
| `inspectionReason` | First recorded difference, suppressed once archive is confirmed. | When available | No |
| `stockStatus` | Stock run status or a Loop fallback. See below. | Always | No |
| `handoff` | Stable Loop handoff ID. | Always | No |
| `workflowId` | ID of the bound stock Workflows run for the current attempt. | When bound | No |
| `change` | OpenSpec change name. | Always | No |
| `attempt` | Current Loop attempt ID. | Always | No |
| `submit` | Receipt flag serialized as `false` on reports. Check `workflowId` for binding. | Always | No |
| `submissionDiagnostic` | Recorded diagnostic from an unverified submission. | When recorded | No |
| `submissionHold` | A launch that was dispatched but has no trusted acknowledgement, with the evidence still missing. See below. | While held | No |
| `quarantine` | A delivery whose outcome Loop cannot resolve, with the missing evidence and the recheck route. See below. | While quarantined | No |
| `rejectedResume` | Attempt ID and diagnostic for a rejected resume that restored the predecessor. After a rejected automatic recovery, that run gets no further automatic dispatch: status shows `recovery.kind: "resume"` with this diagnostic, and replays spend no slot. | When recorded | No |
| `missingExitException` | The single accepted missing-exit audit, including the witness and owner rationale. | When recorded | No |
| `recovery` | The available continuation or recovery action for this handoff. See below. | When assessed and still current | No |
| `submissionBlocker` | Stock cannot prove retention coverage for this pending submission. | When open and unbound | No |
| `state` | Loop lifecycle state or the value of `stockStatus`. See below. | Always | No |
| `phase` | Saved owner-closure phase, or the stock run phase with a last-call phase fallback. | When defined | Yes |
| `child` | Saved owner-closure child or the last stock call's worker thread ID. | When defined | Yes |
| `stockResult` | Saved owner-closure run result, or stock run result with a last-call result fallback. | When defined | Yes |
| `runPhase` | Stock run phase, or the saved phase from owner closure. | When run history or closure is available | Yes |
| `runResult` | Stock run result without a call fallback, or the saved result from owner closure. | When defined | Yes |
| `stockError` | Stock run error, or its saved value from owner closure. | When defined | Yes |
| `callId` | Last stock call ID, live or saved at owner closure. | When defined | Yes, in saved closure evidence |
| `callPhase` | Last stock call phase, live or saved at owner closure. | When defined | Yes |
| `callChild` | Last stock call worker ID, live or saved at owner closure. | When defined | Yes |
| `callResult` | Last stock call result, live or saved at owner closure. | When defined | Yes |
| `callError` | Last stock call error, live or saved at owner closure. | When defined | Yes |
| `providerCause` | Failure cause attributed to the exact stock worker and provider turn. | When attribution succeeds | No |
| `failureAttribution` | Diagnostic when worker metadata, events or conflicting turn evidence prevent attribution. The stock run and call errors remain available. | When a worker evidence check fails | No |
| `failedDispatch` | `true` when complete history proves a failure entering a phase without its call. | When proven | No |
| `ownerClosure` | Durable execution evidence saved on owner close, including any abandonment reason. | When recorded | No |
| `phaseModels` | Frozen provider, model and reasoning selection by phase, shown in start, status and resume. Call history supplies actual execution evidence. | Always | No |
| `acceptedRounds` | Saved rounds with phase, attempt, worker, call, verdict kind and reported finding locations. `acceptanceId` identifies a later submission under the same call. `sameWorkspace` compares successive fingerprints for the same checker and is null without a comparable round. `stopReason` names a gate or checker progress stop for that round. | Always, possibly empty | No |
| `stopReason` | Current typed stop with its evidence, including prerequisite, permission, clearance and call failures. | When available | No |
| `latest` | Last accepted Loop phase result with attempt, worker, call and fingerprint. The saved verdict and any separate blocker, request or route are distinct fields. | When recorded | No |
| `decision` | Scoped owner decision record, including its answer when recorded. | When recorded | No |
| `outcome` | Confirmed archive record with archive path, checks and Git status. | When confirmed | No |
| `inspection` | Unresolved or retained closeout observation, including its differences. | When recorded | No |
| `active` | Pinned path of the active change directory, even after it moves. | Always | No |
| `archive` | Archive destination reserved by the intent. Before authorization a changed date refreshes the dated assessment only when every other verified input is identical. Once the intent exists the destination never changes. | When an intent exists | No |
| `lastAction` | Last known action recorded by the archive intent. | When an intent exists | No |
| `processes` | Recorded writer process identifiers, including the native Archive PID while open. Determining their current state requires separate evidence. Loop records the native process's start time and host boot identity at authorization and treats the same ID with a different identity as exited. A missing or unreadable identity counts as running. | Always, possibly empty | No |

During live reporting, `phase` and `stockResult` fall through when the run value is null or absent. A null last-call value survives the fallback. Without that call value, the key is omitted. `runPhase` and `runResult` preserve explicit run nulls. On owner close, the fields use the saved evidence, which can retain nulls even if stock history becomes unavailable. Ordinary close saves null call IDs and phases when no call exists. Abandonment saves null phase and child with call IDs and phases omitted.

On every run, the issued stock result is a receipt that identifies a verdict already committed by Loop. The receipt adds only the typed routing fields `kind`, `retryable`, `reroute` and `stop`. `stockResult`, `runResult` and `callResult` therefore describe stock transport and never replace the accepted verdict: read `latest` for the accepted phase verdict and `outcome.checks` for the checks carried into confirmed archive.

## Settling

A run can end before its reporting worker's turn does. A worker whose turn has started with no terminal outcome, or whose thread is still active with no background task, appears as `settling` for 10 minutes after the run's `finishedAt`. It is progress: Loop continues reconciliation once the worker settles and the owner has nothing to do. After 10 minutes, or at once when the worker's lifecycle evidence conflicts (for example two terminal outcomes for one turn), status reports the existing `settlement` blocker with its run, call, worker and task details.

## Automatic steps

`automaticSteps` lists each retry or re-route Loop made without asking the owner, as `{ kind, reason, run, call, worker, request, missing, at }`. `kind`, `reason` and `at` are always present. `run`, `call` and `worker` are present only when Loop observed them, and `missing` lists the ones it did not. For example, a plan revision recorded on owner resume has no live call or worker, so it omits both and lists `call` and `worker` in `missing`. `request` appears when the step was backfilled from a [dispatch](#retry-dispatches) that has one. A `stale-release` step has `{ kind, reason, released, at }` instead, with the released handoff or preparation ID in `released`. A `deferral` step adds its attributed `signal`, `confirmed: true`, `deferredFailure` and, when a budget slot remains, `dueAt`. The `deferredFailure` records the terminal turn event's `eventId`, the stock call's `finishedAt` and the `providerDelayMs` used for backoff.

| `kind` | Meaning |
| --- | --- |
| `failed-call-retry` | A fresh worker took over after a Review, Revise, Apply, Repair or Verify call failed in stock. |
| `blocked-retry` | A fresh worker took over after a first Apply, Repair or Verify block that had no pending decision, drift or plan revision. |
| `deferral` | Loop matched a transient provider failure to the initial call's exact worker and terminal turn. Structured transport codes and HTTP 429 qualify, as does a narrow temporary transport signature in the matched provider error when structured metadata is absent. Permission and authentication refusals take precedence. A failed replacement for an accepted block never enters this route. The due time is calculated from the call's finish time, remaining budget and any longer provider delay. |
| `verify-repair` | Direct Verify findings were routed to Apply repair and an independent re-Verify. |
| `stale-release` | A start released another stale handoff or preparation before creating this handoff. `released` names it and `reason` says why it was stale. |
| `plan-revision` | A plan revision, proposed by Apply or Repair or found as drift in the planning content or main specs, was routed through Revise and a fresh independent Review with no owner decision. Its `reason` is the finding. At most two per handoff. |

An eligible Apply, Repair or Verify block explicitly requests one fresh replacement. A failed call without machine proof of an information-free repeat stops. A classified initial failure can enter delayed recovery. Background reconciliation starts one recovery successor once the deferral is due, and the owning parent can also run `advance` for the completed run then (see [Recovery](#recovery)). The owner can also resume a deferred attempt ordinarily at any time, and the disposition is unchanged. Loop pins the policy on new deliveries only and never adds it to an existing handoff. Report these steps as progress and do not ask the owner to act on them. A plan revision past the limit, or one that Review rules beyond-scope, is a `decision` instead, and the beyond-scope decision quotes Review's reason. An automatic revision is not reported as `decision` and needs no answer.

## Retry dispatches

`dispatches` lists each retry dispatch Loop read from the bound run's history and its workers, as `{ kind, run, call, worker, request, missing, failure, cleared, completed }`. Loop records a dispatch when it observes it, so a replacement whose worker never obtained clearance still appears, once, with its `failure`. A repeated read, a duplicate event or a reload changes no entry. An entry only gains facts: `cleared` and `completed` do not go back to `false`.

| Field | Meaning |
| --- | --- |
| `kind` | `provider-retry` is a retry inside the same worker. `stock-replacement` is a fresh call stock started after a call failed. `loop-retry` is a fresh call after a retryable block that Loop accepted. A replacement and a provider retry under one call are separate entries. |
| `run`, `call` | The stock run and call. |
| `worker` | The call's worker thread. Omitted when stock never attached one. |
| `request` | The worker request that carried a provider retry. Omitted when its events are unavailable. |
| `missing` | The identifiers among `call`, `worker` and `request` not observed so far. A later read that observes one fills it in on the same entry and its automatic step, and removes it from `missing`. A provider retry recorded without a request is upgraded in place to the request-bearing entry, never kept beside it. Distinct dispatches are never merged, such as two requests on one call or a replacement and a provider retry under the same call. |
| `failure` | The failure observed for the dispatch. |
| `cleared` | Whether Loop granted its worker clearance. |
| `completed` | Whether its call ended. |

A `stock-replacement` or `loop-retry` entry also has an automatic step. Loop adds that step once per logical retry, even when the worker never obtained clearance, and a provider retry adds none. Report both as progress.

## Held submission

`submissionHold` appears while a dispatched start or resume has no trusted acknowledgement and no exact terminal completion notice, as `{ reason, missing, predecessor, recheck }`. `reason` is how the launch was reserved, `missing` names the evidence still needed, and `predecessor` is the run a resume retains. `recheck` has a `command`, the status command to run again, and an `instruction` saying what else reconciles the hold. An exact `advance` of the completed run ID also reconciles the hold once, and a repeat of the same notice returns the saved result. A run ID hint never binds. Resubmission, abandonment of a resume and worker clearance stay refused while the hold lasts, and an initial start that never produced execution evidence can still be abandoned. If the owner stopped the handoff first, the stop wins and a late binding is kept for inspection only.

## Several open records

When the parent has more than one open record, which a quarantined handoff beside an active delivery or preparation allows, `status` without an ID returns `{ records: [{ handoff, change, state, phase, quarantine, preparation }] }` from stored state only. It rechecks nothing and submits nothing. `state` is `quarantined`, `bound`, `submission-pending` or `preparing`, and `preparation` is `true` for the preparation entry. Run `status <handoff>` for the full report of one record. With zero or one open record the report described above is unchanged.

## Quarantine

`quarantine` appears when Loop cannot resolve a delivery, as `{ at, reason, missing, recheck, restored }`. `reason` is `ambiguous-dispatch` when a dispatched submission still has no trusted acknowledgement or exact completion notice after its lease expired and a recheck found none, or `conflicting-identity` when the acknowledged run belongs to another environment. `missing` names the evidence still needed, and `recheck` has the status `command` and an `instruction` for restoring proof and resuming. The disposition stays `pending`, and the checkout, change and any archive hold stay claimed. The same parent may admit one unrelated delivery or preparation beside it on proven independent paths. A quarantined handoff gets no clearance, and `advance`, infrastructure recovery and background reconciliation launch nothing for it. Every exact restoration records `restored` and keeps the quarantine: a verified late acknowledgement, an exact completion notice, or a definitive stock rejection that restores the predecessor. None of them reactivates anything. No quarantined handoff is stale, so another parent's start never releases it, even when its owner was deleted. Only an explicit owner `resume` after `restored` continues under its usual guards, and it removes the quarantine only in the transaction that commits the eligible resume. A resume that fails or is ineligible leaves the quarantine unchanged. Before `restored`, resume refuses and names the quarantine. The record survives a restart.

If the database refuses the quarantine write, `status` fails with the underlying error. The unresolved dispatch stays held, and rechecking status sends no new submission.

## Cancellation

`cancellation` appears after an owner stop asked stock to cancel a run, as `{ runId, requestedAt, state, error?, retry? }`. `runId` is the bound run, or a run stock acknowledged before Loop bound it. `state` is `pending` while the request is not yet answered and `acknowledged` once stock has answered. Loop saves a pending request under a claim of one minute before it sends it, so concurrent checks send nothing more while the claim is live. After the claim expires, or after a restart, `stop`, `status`, `advance` and `resume` recheck the run in stock: a cancelled or finished run removes `cancellation`, and the same still-running run of the stopped handoff gets exactly one new request. An acknowledged request is never resent, and a late answer from a superseded request changes nothing. `retry` is the exact `bb openspec-loop stop <handoff> --json` command that repeats the request, shown only while it is pending without an active claim, for example after stock was unreachable (`error` then holds the reason). The stop itself stays in force throughout: Loop grants no worker clearance and starts no successor until an explicit `resume`. The `stop` command's own response also carries the fields stock returned to the request that invocation sent, such as the top-level `stopped` value, beside the Loop report. Loop's report fields win any shared name. A failed request, one that sends nothing (an acknowledged or still-claimed cancellation, or a run stock already shows terminal) and a request a newer one replaced return no stock fields, and `status` never does.

## Reconciliation

`reconciliation` appears when the background coordinator could not reconcile an open handoff, as `{ at, reason, nextCheckAt }`. `reason` is bounded text: the owning parent thread is archived, deleted or unverifiable, a host, stock read or transport was unavailable, or the operation ran past its 120-second bound. `nextCheckAt` is one minute after `at`. The record changes no claim, reservation or run, and a later pass that completes or finds nothing to do removes it. A settlement blocker found in the background is not recorded here: `status` shows it live as `settlement` or `settling`, and the record the pass left earlier stays as it was.

## Disposition

| Value | Meaning |
| --- | --- |
| `pending` | The handoff has no confirmed archive, owner closure, resolution or recorded inspection. |
| `inspection` | Closeout evidence differs from the verified expectation and needs owner inspection. |
| `confirmed-archive` | Loop confirmed the move and main-spec result. Use `checkoutReleased` to see whether writer settlement also allowed release. |
| `owner-resolved` | The owner accepted the observed archive-intent state and released the claims. |
| `owner-closed` | The owner closed a settled handoff or explicitly abandoned an eligible initial submission. |
| `stale-released` | A start by another parent, or the same parent, released this handoff because its run expired from Workflows or its owner was deleted. `staleRelease` gives the reason, releasing parent and time; the recorded phase, result and evidence stay. |

If the database refuses to release a stale handoff or preparation, the requesting `start` or `prepare` reports the storage error. The failed release leaves the claim in place and the request launches no workers.

An `awaiting-writer-settlement` value in `callResult` or `runResult` describes stock execution history. For `inspection` with no current `settlement` blocker, report the inspection reason and held resources for owner action and end automatic settlement polling. When Workflows no longer has the archive run, an owner `status` that names the handoff ID falls back to the history-free proof, and so does exact `resolve`. Every other path, status without an ID included, keeps the holds and reports a blocker naming the expired run (see [Inspect after Workflows history expires](../guides/close-out.md#inspect-after-workflows-history-expires)), and a failed proof shows a `settlement` blocker beginning "archive run <id> expired from Workflows; history-free proof failed". A current blocker can also accompany `confirmed-archive` while the checkout and archive hold await release.

Two observers can inspect the same archive intent at once. If both record the identical inspection, status reports its discrepancies with no `settlement` blocker. In every other case where the other observer saved first, such as a success, a different inspection or a changed handoff, or where saving fails, status reports the conflict or storage error in `settlement` and keeps the saved evidence. The stale observer never releases the checkout or the archive hold. A later fresh status can still confirm a settled archive.

## Stock and Loop state values

With stock history, `stockStatus` passes through the run's status string unchanged. The history schema accepts a string. Examples include `running`, `failed` and `succeeded`. Loop supplies these values when there is no stock history to report.

| Loop fallback | Meaning |
| --- | --- |
| `unavailable` | The handoff has a bound run ID but its history could not be read. |
| `submission-pending` | The open attempt has no verified stock binding. |
| `submission-outcome-unknown` | An unbound initial submission was closed without proving the stock outcome. |

`state` ordinarily inherits `stockStatus`, whether that value came from stock or Loop. Loop overrides it with `stale-released` for a stale release, `owner-closed` for recorded owner closure, `archived` for a closed confirmed archive, or `resolved` for a closed owner resolution.

## Recovery summary

`recoverySummary` answers "what is recovery doing and what happens next" in one place. Saved handoff fields derive it, so reading it dispatches nothing and spends no recovery budget. Every other status field is unchanged.

| Field | Meaning |
| --- | --- |
| `state` | `running`, `waiting` (an unbound submission, a recorded `reconciliation` or a due `advance`), `scheduled` (a confirmed deferral not yet due, with budget left), `owner-action` (a pending decision, a rejected resume, an exhausted budget or a terminal Verify whose `recovery` needs the owner), `quarantined`, `stopped` or `none` (closed). |
| `cause` | `Retry deferred for <signal>`, `quarantine: <reason>`, `ownerStopped`, `cancellation`, `decision`, `rejectedResume`, `reconciliation`, `submission`, the `recovery.kind` (`verify-only`, `missing-exit` or `blocked`) for a terminal Verify that needs the owner, or `unavailable`. Never a raw error. |
| `checkpoint` | The last accepted `{ phase, fingerprint }`, or `unavailable`. |
| `budget` | `{ used, remaining }` of the three automatic successors. A handoff without the recovery policy has `remaining: 0`. |
| `next` | The deferral's due time or the next reconciliation check, in milliseconds since the epoch, or `unavailable`. |
| `protected` | The checkout, change and whether an archive hold is recorded. |
| `action` | The exact command for the required action, or `unavailable`. |

A fact with no saved evidence is `unavailable`, never a successful check. Where live [recovery](#recovery) advice from stock history disagrees with the saved deferral, the live advice decides `state`, `next` and `action`. For example, a deferral whose evidence changed before it was due reports `owner-action` with the `resume` command, not `scheduled` and the old due time. A quarantine with `restored` proof stays `quarantined`, with the explicit `resume` command as its action, until that resume commits.

```json
{ "state": "scheduled", "cause": "Retry deferred for ENOTFOUND", "budget": { "used": 0, "remaining": 3 },
  "next": 1700000060000, "action": "bb openspec-loop advance <run> --json" }
```

## Recovery

| `recovery.kind` | Meaning |
| --- | --- |
| `verify-only` | Direct Verify qualifies. Includes the exact command, accepted Apply result and checkpoint. |
| `missing-exit` | One missing exit is the sole qualifying settlement gap. Includes the witness, instructions and a command template requiring an explicit owner rationale. |
| `blocked` | The assessment found a blocker. Includes the diagnostic and available writer details. |
| `scheduled` | A deferred infrastructure failure will get an automatic successor. Includes `dueAt`, the time it is due, and the exact `advance` command for the completed run. Nothing launches before then and no owner action is required. Once it is due, background reconciliation starts the successor, and the owning parent may also run the command. Status shows `advance` with the same command until then. |
| `advance` | Use the completed run ID in the returned command. For a saved automatic revision after a lost reply or direct Verify, one settled successor enters at Revise, then Review, Apply and Verify. A due infrastructure recovery can also return this action. |
| `resume` | The owning parent can use the returned explicit resume command after resolving the reported stop. |

An ordinary accepted block, including a terminal replacement block, shows `owner-action` and the explicit `resume` command once the current run's terminal receipt matches and its workers have settled. A pending owner decision, a plan revision or a native permission blocker keeps its existing action. The checkout stays held while the parent resolves the block.

The same settlement and receipt checks apply when a checker stops after repeated findings on unchanged inputs or reaches its round limit. Status and completion advance show `stopReason.kind: "checker-progress"` and the accepted findings. Once the call has settled and any required owner answer is recorded, they also show the explicit `resume` command. This includes Review of an automatic revision that still awaits clearance. The owning parent decides whether to resume.

Loop also advises `resume` when automatic recovery is exhausted (three successors have been dispatched for the handoff) or no longer applies, and when a recovery reservation was never dispatched. A dispatched successor slot is never refunded or replenished: a reload, a repeated `advance`, an explicit resume and progress do not reset it, and an ambiguous launch still charges one slot. Observation, including status, spends nothing.

See [Review, repair and resume](../guides/review-repair-resume.md) for what to do with the advice.

## Closeout card

The closeout card above a parent thread's composer reads only Loop's saved handoff and preparation records. It calls no stock Workflows, workspace host or workspace, so it still lists a handoff when those do not respond. `bb openspec-loop status` stays the authoritative report, including `stockStatus`. The card offers no actions. Under a handoff's single hold reason it shows the saved recovery state and its cause, checkpoint phase, next check, budget used and left, and the action when one is saved, or `unavailable`. These lines never add or reorder a reason, omit raw errors, secrets and fingerprints, need no stock or host call, and vanish when the handoff closes. The card cannot show live advice, so a saved schedule can lag `bb openspec-loop status`, which decides. A quarantine with restored proof shows as quarantined with its explicit `resume` action until that resume commits.

Each card reason maps to saved fields. The first row that applies wins.

| Card reason | Saved field | Related status |
| --- | --- | --- |
| Waiting for an owner decision | A `decision` with no answer. An automatic plan revision is progress, has no answer and is not shown. | `decision` |
| Archive confirmed, settling | `outcome` on an open handoff | `disposition: confirmed-archive`, with `settlement` while a writer is unsettled |
| Inspection required | `inspection`, shown with its first difference | `disposition: inspection`, `inspectionReason` |
| Archive hold | An archive `intent` | Held archive intent |
| Submission not proven | No `workflowId` | `submissionBlocker`, `submissionDiagnostic` |
| Stopped by the owner | `ownerStopped` | `stockStatus` |
| Checkout held for delivery | None of the above | `disposition: pending` |
| Held for plan preparation | An active preparation | `preparation: true` |

Closed handoffs (archived, `owner-resolved`, `owner-closed` and `stale-released`) and released or promoted preparations are not listed. When a record fits more than one reason, the card names only the first and status shows the full picture.

BB does not tell a plugin which thread made a request. The card asks about the thread BB renders it for and the read returns only records whose owner is that thread. A local client such as the BB app, `bb plugin rpc call` or an agent's CLI can name another thread and read that thread's card content. The data stays on the same BB server and the read changes nothing. Loop accepts this limit, as stock Workflows does for its own card.

## Spec

- [Settling reported as progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-settling-reported-as-progress)
- [Durable stale-released reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-stale-released-reporting)
- [Automatic recovery steps in status](../../openspec/specs/openspec-change-loop/spec.md#requirement-automatic-recovery-steps-in-status)
- [Closeout card built from saved records only](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-built-from-saved-records-only)
- [Closeout card limited to the owning thread](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-limited-to-the-owning-thread)

## Launch gate

Immediately before every dispatch (start, resume, advance, infrastructure recovery, a background pass and the completion of an expired reservation), Loop rereads the owning parent thread and the pinned environment. The parent must be neither archived nor deleted and still in the pinned project and environment. The environment must be ready, in the pinned project and on the pinned host, with an active host lifecycle.

When a check fails, or a lookup fails transiently, Loop dispatches nothing and charges no recovery slot, and `submissionDiagnostic` names the cause. A recovery reservation restores its predecessor, and a later background pass, `advance` or owner resume can reserve it again when due. Any other reservation stays `reserved` with its claims, and only an eligible owner resume of the matching form completes it after its lease expires, which runs the gate again. Late acknowledgement reconciliation and cancellation of an already dispatched run never pass through the gate.
