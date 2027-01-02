# Status JSON

Use `bb openspec-loop status <handoff-or-run> --json` in the owning parent for a delivery report. Use the preparation ID to inspect a preparation. Start with `disposition`, `checkoutReleased` and any `inspectionReason`. Report `runId` and `execution.state` for the exact attempt. Use `execution.acceptance` and `stopReason` to explain its saved outcome.

## Response shapes

With no ID, Loop returns `{ records }` when the parent has several open records. A preparation summary has `handoff` set to the preparation ID, `change`, `preparation: true` and `state: "preparing"`. Each handoff summary has `handoff`, `change`, `preparation: false`, and the current attempt’s `runId`, `phase` and `state`. A quarantine sets the summary state to `quarantined` and includes `quarantine`. Look up one ID to recheck live evidence.

Without an ID, a lone active preparation returns its receipt. In the remaining cases, the command reads the latest handoff or returns JSON `null` if there is none. An exact lookup can refresh worker evidence. A lookup of the current attempt with an archive intent can also reconcile disk evidence and release the checkout after settlement. An older run lookup reports that execution alongside the current handoff disposition.

A preparation receipt includes `preparation: true`, `id`, `change`, `request`, `brief`, `workspace`, `owner`, `projectId`, `environmentId`, `hostId`, `reservedAt` and `planIdentity` (which can be null before scaffolding). `workspace` includes the pinned `checkout`, `planningRoot`, `changeDir` and any `store`. The booleans `released` and `checkoutReleased` reflect release. When present, `releasedAt` records its time, `staleRelease` records why another intake released this preparation and `automatic` lists stale releases that cleared the way for this preparation. Look up a released preparation by ID. After promotion that same ID looks up the handoff.

The owning parent can read the original brief in its preparation receipt. After promotion, Loop supplies the stored brief through successful Review and Revise [clearance](phases.md) only. Delivery status, launch arguments and Loop's diagnostics omit text from the preparation. Status preserves accepted result text and decision evidence as submitted, so workers use paraphrases and artifact locations when reporting about scope.

## Delivery fields

An omitted key is absent from JSON. A nullable key can be present as JSON `null`. The `report` function defines delivery fields. [Implementation](../../src/loop.ts)

| Field | Meaning | JSON presence | Nullable |
| --- | --- | --- | --- |
| `handoff` | Stable Loop handoff ID. | Always | No |
| `change` | OpenSpec change name. | Always | No |
| `attempt` | Attempt ID for the returned run. | Always | No |
| `runId` | Exact Loop run ID for the returned execution. | Always | No |
| `execution` | Saved phase, selection, verified worker attachment, completion, cancellation and related evidence for this run. | Always | No |
| `previewDirective` | Standalone instruction to display the delivery. | Only on the first successful reservation by `start`, including promotion or a subsequent launch failure. Absent from status. | No |
| `phase` | Phase of the returned run. | Always | No |
| `disposition` | Loop closeout result. See [Disposition](#disposition). | Always | No |
| `checkoutReleased` | Whether this handoff released its checkout claim. | Always | No |
| `state` | Loop closure state, or `execution.state` for an open handoff. See [Execution state](#execution-state). | Always | No |
| `submissionDiagnostic` | Diagnostic for a submission problem, or for a completed run with no saved phase outcome during `advance`. | When recorded or returned by a command | No |
| `quarantine` | Unresolved delivery with missing evidence and a recheck route. | While open and quarantined | No |
| `beginRefusal` | Refused clearance with `attempt`, `phase`, `call`, `worker`, exact `error` and `at` time. | When recorded for the returned current attempt | No |
| `settling` | Worker finishing its reporting turn. See [Settling](#settling). | During the settlement window, when supported by evidence | No |
| `settlement` | Current diagnostic from an incomplete settlement check. | When an open handoff has a current blocker | No |
| `processes` | Recorded writer PIDs formatted as `pid:<number>` with a label when available. Includes the native Archive PID while open. A missing or unreadable process identity keeps settlement blocked. | Always, possibly empty | No |
| `recovery` | Current Verify-only owner advice. See [Verify-only owner action](#verify-only-owner-action). | When assessed and still current | No |
| `failedDispatch` | `true` when Loop proves launch was rejected before BB created a worker. | When proven | No |
| `phaseModels` | Frozen provider, model and reasoning selection by phase. The exact run stores its selection under `execution.selection`. Verify the actual dispatch through BB worker evidence. | Always | No |
| `acceptedRounds` | Saved rounds with phase, attempt, worker, call, destination, finding locations and any stop reason. Use `acceptanceId` for a later submission under the same call. `sameWorkspace` compares successive fingerprints for the same checker and is null without a comparable round. | Always, possibly empty | No |
| `latest` | Latest saved phase acceptance with phase, attempt, worker (`child`), call, fingerprint and result. Compare its attempt with the reported run’s attempt. An older run lookup can show a newer handoff acceptance here. | When accepted | No |
| `stopReason` | Typed stop and supporting evidence. See [Phase outcome and stop reasons](#phase-outcome-and-stop-reasons). | When available | No |
| `decision` | One recorded decision. An interrupted-baseline hold takes precedence on exact current inspection. Use the full list below for resume. | When recorded | No |
| `decisions` | [Decision history](#decision-history) for the handoff, including earlier attempts. | Always, possibly empty | No |
| `governingDecisions` | IDs of every decision still awaiting delivery, including unanswered and reserved decisions. | Always, possibly empty | No |
| `ownerStopped` | Whether an owner Stop is in force on the delivery. | Always | No |
| `progress` | Per-checker `Review` and `Verify` entries with finding `rounds`, last checked `fingerprint` and whether a writer subsequently reported a repair (`repaired`). | When recorded, possibly empty | No |
| `interruptedBaseline` | Exact owner inspection of an interrupted baseline hold. Includes `decisionId`, current `candidateFingerprint`, and `adoptedFingerprint` when an adoption is recorded. | On exact current inspection while the hold exists | No |
| `active` | Pinned path of the active change directory, even after it moves. | Always | No |
| `archive` | Archive destination reserved by the intent. Before authorization a changed date can refresh the assessment only when every other verified input matches. The destination is fixed once the intent exists. | When an intent exists | No |
| `lastAction` | Last action recorded by the archive intent. | When an intent exists | No |
| `outcome` | Confirmed archive outcome with archive path, checks and Git status. | When confirmed | No |
| `inspection` | Current or retained closeout observation, including `intentId`, `specRoot`, `differences` and `observation`. An empty `observation` means Loop could not establish a digest. | When recorded | No |
| `inspectionReason` | First recorded difference, omitted after archive confirmation. | When available before confirmation | No |
| `ownerClosure` | Saved close record. Includes `phase` and `child` (nullable), and any `callId` or `reason`. The exact attempt still carries its execution evidence. | When recorded | No |
| `staleRelease` | Recorded stale release, with `reason`, releasing parent (`by`), release time (`at`) and saved phase when available. | When this handoff was stale-released | No |
| `automaticSteps` | Saved stale-release actions that cleared the way for this delivery. | Always, possibly empty | No |

## Disposition

| Value | Meaning |
| --- | --- |
| `pending` | Delivery still holds the claim and has no recorded closeout inspection. |
| `inspection` | Closeout evidence differs from the verified expectation. Report the reason, differences and held resources for owner inspection. |
| `confirmed-archive` | Loop confirmed the move and main-spec result. Use `checkoutReleased` to check whether settlement also allowed release. |
| `owner-resolved` | The owner accepted the observed archive-intent state and released the claims. |
| `owner-closed` | The owner closed a settled handoff or explicitly abandoned an eligible initial submission. |
| `stale-released` | A later intake released this handoff after owner deletion and settlement were proved. Saved Loop evidence remains available. |

For `inspection` without `settlement`, report the held checkout and spec root and wait for owner inspection. Archive reconciliation uses the retained attempt chain and exact worker and disk evidence. A second settlement check can still block release after archive confirmation.

## Execution state

The report’s `execution` describes the exact run. Its `predecessor` is the preceding run ID or null for the initial reservation. `current` identifies the handoff’s current attempt, `active` indicates an in-progress attempt, and `canStop` requires a verified attachment and current eligibility. `workerId` and `attachedAt` appear only after verification. The record includes `callId`, `reservedAt`, the frozen `selection`, any verified `permissionMode` and recorded `dispatchedAt`.

| `execution.state` | Meaning |
| --- | --- |
| `reserved` | The run ID exists and dispatch has not begun. A launch check can leave a diagnostic on this reservation. |
| `dispatching` | Dispatch was recorded and verified worker attachment is pending. |
| `held` | Launch cannot be proved for the workerless attempt or the handoff stopped before attachment. Read the recorded diagnostic or quarantine when present. |
| `queued` | Loop attached the original queued first message and has yet to observe an accepted dispatch. |
| `attached` | The worker attachment is verified and Loop has yet to observe a turn start. |
| `running` | The original turn started. `startedAt` supplies the observed start time. |
| `cancelling` | Cancellation was recorded and execution has no recorded terminal result. |
| `archived` | BB archived the worker thread and Loop still lacks an exact terminal outcome. Later BB evidence can establish the original outcome. |
| `completed`, `failed`, `interrupted`, `cancelled` | Recorded execution outcome. Read `completion` for the time, exact error, attributed provider cause and any request, turn or queue ID. |
| `deleted` | The worker was deleted before Loop saved an exact outcome. Checkout release requires the separate deleted-worker teardown proof. |
| `rejected` | Loop proved rejection before worker creation. `failedDispatch` is true in the delivery report. |

`execution.workerDeleted` is true when Loop observes worker deletion. Loop refuses further live actions for that worker, including Stop and native Archive authorization. The panel removes the worker link and stops the running clock. Status preserves the verified worker ID, any saved completion, result and timing. Without a saved completion, the view shows `deleted` and leaves the finish time unknown. Settlement still requires separate teardown proof.

`execution.acceptance` is the saved result for this exact run and call, when accepted. Use `execution.superseded` for later non-authoritative submissions. `execution.clearanceRefused` flags a saved refusal and `execution.beginRefusal` preserves its detail even after later clearance. Historical evidence does not grant permission to continue. `execution.notice` records Loop's notice delivery state and `execution.cleanup` records any worker archive request. Each is separate from BB execution completion and checkout release. `state` becomes `stale-released`, `owner-closed`, `archived` or `resolved` after closure. `execution.state` still identifies the requested attempt.

`execution.trigger` records how the attempt started (`start`, `advance`, `resume` or `delegated`). Match `execution.predecessor` to the prior run. `execution.continuePhases` records whether this attempt carried a continuation grant at launch. `execution.continuation` describes the current delivery, including on an earlier run. A delivery admitted without the flag uses `explicit`. A granted delivery can show `granted`, `suspended` for parent action, `revoked` after Stop or cancellation, or `ended` at closeout. If status verifies the worker first during launch, continuation can show `suspended` until the original launch verifies the same worker. Recovering a late attachment after a failed launch check restores the worker link. Continuation then stays suspended until an eligible explicit parent advance or resume. Neither the grant nor a completed worker proves settlement.

An `interrupted` worker whose history does not prove a restart revokes delegation, as do Stop, cancellation and closure. Under the [delegation rules after a worker interruption](../../openspec/specs/openspec-change-loop/spec.md#requirement-delegation-after-a-worker-interruption), `completion.restart` (`reason` of `server-restarted` or `host-daemon-restarted`, with the event `seq`) is present only when BB recorded exactly that restart for the original request's terminal turn. The grant starts as `suspended` for that interruption. If later inspection finds a conflicting interruption on the same turn, Loop retains the original marker and reports `revoked`. Only the owning parent carries it forward, by explicit resume after settlement. The resumed attempt shows `continuePhases: true`, and its fresh success can delegate. A delivery admitted without the flag stays `explicit`. Evidence that arrives after another outcome was saved cannot restore delegation.

`execution.notice.state` of `delegated` records intentional omission of the routine parent send for a linked successor. A missing receipt alone proves no transition. A workerless hold can have a separate `execution.holdNotice`. Inspect the exact successor without treating the hold as completion. For either send, `sending` means Loop claimed it, `sent` records a reply, and `unavailable` or `uncertain` requires inspection. Never resend an uncertain notice.

`execution.notice.messageSequence` is the optional parent thread event sequence returned by BB for a sent notice. Use it to match the parent request and look up its acceptance separately. Queued sends, null sequences and lost replies leave the field absent.

## Settling

A terminal run can still have a worker finishing its reporting turn. When settlement evidence supports that state, Loop reports `settling` for up to 10 minutes from the run’s `execution.completion.at`. The object contains `run`, `since` and the `call` and `worker` IDs when available. Treat this as progress and recheck with `status` or by retrying `advance` on the same completed run. Conflicting evidence or an incomplete check after the window produces a `settlement` blocker.

Use `settlement` for current blockers. Include the run, call, worker, background task IDs and descriptions when the diagnostic supplies them. The `processes` field is recorded evidence. Use the current settlement check to determine whether processes still hold the checkout.

## Phase outcome and stop reasons

Use `execution.acceptance.result` for this run’s phase outcome and `outcome.checks` for the checks carried into confirmed archive. Attribute `execution.completion.error` and `execution.completion.providerCause` to its phase, call and verified worker. A completed worker can still have a saved Loop escalation. See [Phases and outcomes](phases.md).

| `stopReason.kind` | Meaning |
| --- | --- |
| `permission` | Native permission blocker. Use the original worker and BB interaction when available. Loop retains a denial observed at result, inspection or advance on that run. On a native blocker, `denied` is true for a BB denial and false for a pending or resolving interaction without a denial. Worker-reported requests omit this field. The attempt panel shows the blocker kind. Use exact owner status for interaction details. |
| `clearance` | Loop refused `begin` and recorded the error. |
| `failed-call` | BB recorded an error for the execution. Check its state for a rejected launch or a failed worker. |
| `escalated` | Loop saved an `escalate` result for the parent. |
| `native-review`, `native-archive` | A native OpenSpec prerequisite failed. |
| `decision`, `revision` | An owner decision or plan revision is required. |
| `checker-progress` | A checker returned findings after repair on the same fingerprint or reached eight rounds. |

## Decision history

Read `decisions` for the full handoff even when inspecting an older run. Each record links its `id` to the original `handoff`, `run`, `attempt`, `call` and `phase`. Use that run's `execution.acceptance` for its saved result and blocker. The record retains the `origin` (`worker`, `parent` or `drift`), `openedAt`, `question`, `evidence`, `consequence` and original `kind` and `planRevision` proposal. Drift pins the observed `fingerprint`. The required authority (`required`) can rise from `parent` to `human` at `elevatedAt` without changing the original kind.

| Decision `state` | Evidence and next step |
| --- | --- |
| `unanswered` | Resolve within authority or obtain the required human direction. |
| `presented` | Loop saved an opening. Check `interaction` before directing the person to the composer. |
| `interrupted` | Inspect the last opening. No new answer has been established. |
| `received` | The response is saved. The parent must interpret it or request clarification. |
| `answered` | `answer`, `source` and `answeredAt` identify the immutable resolution. Wait for settlement and all governing answers. |
| `reserved` | `operation` is the chosen `continue` or `revise`. `reserved` links the original consuming reservation. The answer still awaits clearance. |
| `delivered` | `delivered` links the first eligible clearance. Later calls receive applicable answers in recorded answer order. Omit delivered IDs from future resumes. |

Exact inspection of an unanswered opening checks BB. `interaction` can report `pending` or `resolving` for the matching form, `in-flight` while the call is outstanding, `absent` when neither remains, or `unknown` when inspection cannot determine this. Recheck after a missing acknowledgement. Never take absence as a response.

For a form, `presentations` keeps each set of options, recommendation and rationale. A clarification refers to the previous receipt. Each presentation has ordered `openings` with an `opening` ID, `openedAt` and any observed `endedAt` and `outcome`. A saved `response` includes the receipt, source, receipt time and original option or custom text. A form resolution identifies its `receipt` and separate `interpretation`. A direct follow-up links to its `opening` and records any new `clarification` alongside the original history. Keep these details private. A BB timeline label cannot recover the response or identify a person.

Each reservation or delivery link includes `run`, `attempt`, `call` and `at`. A replacement after workerless rejection can deliver on a different run. For [exact resume](../guides/review-repair-resume.md#resume-with-all-governing-decisions), read the **current** handoff again. Supply every ID in `governingDecisions` once. The baseline adoption ID is separate. Neither an old execution nor a historical decision authorizes work.

## Verify-only owner action

After a failed live Verify before archive, `recovery.kind` can be `verify-only` or `blocked`. For `verify-only`, use the matching `apply` acceptance and `checkpoint` to explain the offered `command`. Wait for the owner's instruction to run it. For `blocked`, report the diagnostic in `blocker`. The checkout stays held and resume rechecks the evidence.

## Held submission and quarantine

`runId` identifies a reserved Loop execution even when the worker never attaches. `execution.state` identifies that attempt's saved execution state. An exact older run lookup keeps that run's state and attachment. `failedDispatch` is set for a proved Loop rejection before worker creation. See [launch receipts](../guides/follow-progress.md#read-the-launch-receipt) and [the attempt UI](../guides/follow-progress.md#inspect-a-loop-attempt-in-bb).

Read `execution.diagnostic` for an unproven launch. Uncertain dispatch retains the reservation and claims, and blocks redispatch and clearance. Exact abandonment applies only to an eligible initial reservation without execution evidence.

### Quarantine

`quarantine` records `at`, `reason`, `missing` and `recheck`. The reasons are `ambiguous-dispatch` and `conflicting-identity`. Exact evidence can add `restored` with its time and proof. The handoff stays quarantined until an explicit eligible owner resume. The record survives restart.

## Cancellation and owner stop

`execution.cancellation` identifies the exact `workerId`, request time `at` and `source` (`owner`, `external` or `abandoned`). Its `state` is `requested`, `acknowledged` or `uncertain`. A bounded `leaseUntil` protects an outstanding request. An error can accompany uncertainty. After the claim ends, `retry` appears when BB still proves the original worker turn is active and eligible for an explicit owner Stop. An acknowledgement records BB's reply. Read `execution.completion` and check settlement separately. Owner stop stays in force until an eligible resume. An owner-directed decision restart requires `--after-stop` exactly when `ownerStopped` is true. Panel cancellation alone leaves that flag inapplicable.

Stop rechecks the exact queued message or original active turn before claiming cancellation. A positive contradiction in saved evidence blocks cancellation and native Archive authorization even when BB's event history is incomplete. A queued target that starts during the check also blocks cancellation. BB Stop acts on the whole worker thread, and activity can change after dispatch. See the [current evidence requirement](../../openspec/specs/openspec-change-loop/spec.md#requirement-current-evidence-governs-live-phase-actions-and-stop).

When `execution.evidenceGap` is `queue-cancellation-unproven`, Loop lacks the exact cancellation or dispatch witness for the original queued message. Queue disappearance and thread archival cannot fill this gap. Inspect the exact attempt and keep the checkout held.

## Transition precedence

For a terminal bound run with an archive intent, `advance` can reconcile disk and settlement even after stop or cancellation. A closed or quarantined handoff returns its saved report. Without an intent, an owner stop, cancellation, pending decision, missing or blocked acceptance, or escalation prevents a successor reservation. An accepted Review finding can still route to Revise when native assessment reports plan defects. Successor clearance rechecks predecessor identity, settlement and the input fingerprint.

## Closeout card

The card above the owning parent's composer reads saved records. For each handoff it shows the first applicable reason in this order.

1. Pending owner decision
2. Archive confirmed while settling
3. Inspection required
4. Archive hold
5. Worker attachment unverified or launch rejected
6. Owner stopped
7. Baseline adopted and awaiting resume or resumed clearance
8. Checkout held for delivery

A preparation shows as held for plan preparation. The card refreshes on saved changes and is hidden when there are no open records. Promotion replaces the preparation in this list. The delivery view reads saved evidence in pages of up to 20 attempts. A missing or ambiguous link can leave history incomplete. Its local RPC checks owner, handoff and selected run together. These selectors cannot authenticate the viewing thread. The view omits briefs, questions, answers, original diagnostics, private results and permission details. See [local access](../guides/follow-progress.md#local-client-access). Use exact owner status for questions, result details and inspection differences, and use the owning parent's CLI for controls.

## Launch gate

Before dispatch from a delegated transition, `start`, `resume`, `advance` or completion of an expired reservation, Loop rereads the parent thread and environment. The parent must still be live in the pinned project and environment. The environment must be ready in that project and on the pinned active host. A refusal returns the cause in `submissionDiagnostic` and keeps the reservation and claims held.

## Spec links

- [Settling reported as progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-settling-reported-as-progress)
- [Durable stale-released reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-stale-released-reporting)
- [Closeout card built from saved records only](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-built-from-saved-records-only)
- [Closeout card limited to the owning thread](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-limited-to-the-owning-thread)
- [Tier-less saved selection comparison](../../openspec/specs/openspec-change-loop/spec.md#requirement-tier-less-saved-selection-comparison)
- [Phase model settings catalog machine](../../openspec/specs/openspec-change-loop/spec.md#requirement-phase-model-settings-catalog-machine)
