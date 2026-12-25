# Status JSON

Use `bb openspec-loop status <handoff-or-run> --json` in the owning parent for a delivery report. Use the preparation ID to inspect a preparation. Start with `disposition`, `checkoutReleased` and any `inspectionReason`. Report `stockStatus` and the run ID for Workflows execution. Use `latest` and `stopReason` to explain the Loop outcome.

## Response shapes

With no ID, Loop returns `{ records }` when the parent has several open records. Each saved summary has `handoff`, `change`, `state` and `preparation`, with `phase` and `quarantine` when available. The ID in `handoff` can name a preparation. Summary states are `preparing`, `quarantined`, `bound` and `submission-pending`. Look up one ID to recheck live evidence.

Without an ID, a lone active preparation returns its receipt. In the remaining cases, the command reads the latest handoff or returns JSON `null` if there is none. A delivery lookup can reconcile archive or cancellation state and recheck settlement.

A preparation receipt includes `preparation: true`, `id`, `change`, `request`, `brief`, `workspace`, `owner`, `projectId`, `environmentId`, `hostId`, `reservedAt` and `planIdentity` (which can be null before scaffolding). `workspace` includes the pinned `checkout`, `planningRoot`, `changeDir` and any `store`. The booleans `released` and `checkoutReleased` reflect release. When present, `releasedAt` records its time, `staleRelease` records why another intake released this preparation and `automatic` lists stale releases that cleared the way for this preparation. Look up a released preparation by ID. After promotion that same ID looks up the handoff.

## Delivery fields

An omitted key is absent from JSON. A nullable key can be present as JSON `null`. The `report` function defines delivery fields. [Implementation](../../src/loop.ts)

| Field | Meaning | JSON presence | Nullable |
| --- | --- | --- | --- |
| `handoff` | Stable Loop handoff ID. | Always | No |
| `change` | OpenSpec change name. | Always | No |
| `attempt` | Current Loop attempt ID. | Always | No |
| `workflowId` | Bound BB Workflows run ID for the current attempt. | When bound | No |
| `phase` | Run phase, falling back to the last call's phase. Closed handoffs can use saved evidence. | When defined | Yes |
| `child` | Last stock call's worker thread ID or the saved worker ID after closure. | When defined | Yes |
| `disposition` | Loop closeout result. See [Disposition](#disposition). | Always | No |
| `checkoutReleased` | Whether this handoff released its checkout claim. | Always | No |
| `stockStatus` | Workflows status or Loop fallback. See [Stock and Loop state values](#stock-and-loop-state-values). | Always | No |
| `state` | Loop closure state or `stockStatus`. See [Stock and Loop state values](#stock-and-loop-state-values). | Always | No |
| `submit` | Always `false` on reports. Check `workflowId` for binding. | Always | No |
| `submissionDiagnostic` | Diagnostic for a submission problem, or for a completed run with no saved phase outcome during `advance`. | When recorded or returned by a command | No |
| `submissionBlocker` | Retention coverage cannot prove the pending submission outcome. | When open and unbound | No |
| `submissionHold` | Dispatched launch awaiting exact execution evidence. See [Held submission and quarantine](#held-submission-and-quarantine). | While held | No |
| `quarantine` | Unresolved delivery with missing evidence and a recheck route. | While open and quarantined | No |
| `rejectedResume` | Attempt ID and diagnostic for a rejected resume that restored the predecessor. | When recorded | No |
| `cancellation` | Status of the cancellation request, including any error and retry command. See [Cancellation and owner stop](#cancellation-and-owner-stop). | While a request is recorded | No |
| `beginRefusal` | Refused clearance with `attempt`, `phase`, `call`, `worker`, exact `error` and `at` time. | When recorded for the current open attempt | No |
| `settling` | Worker finishing its reporting turn. See [Settling](#settling). | During the settlement window, when supported by evidence | No |
| `settlement` | Current diagnostic from an incomplete settlement check. | When an open handoff has a current blocker | No |
| `processes` | Recorded writer PIDs formatted as `pid:<number>` with a label when available. Includes the native Archive PID while open. A missing or unreadable process identity keeps settlement blocked. | Always, possibly empty | No |
| `recovery` | Current Verify-only owner advice. See [Verify-only owner action](#verify-only-owner-action). | When assessed and still current | No |
| `runPhase` | Run phase from stock history or retained closure evidence. | When defined | Yes |
| `runResult` | Run result from stock history or retained owner-closure evidence. | When defined | Yes |
| `stockResult` | Run result with a last-call result fallback, or the result saved at owner closure. | When defined | Yes |
| `stockError` | Exact run error from stock or retained owner-closure evidence. | When defined | Yes |
| `callId` | Last stock call ID, live or retained at closure. | When defined | Yes, in owner-closure evidence |
| `callPhase` | Last stock call phase, live or retained at closure. | When defined | Yes |
| `callChild` | Last stock call worker ID, live or retained at closure. | When defined | Yes |
| `callResult` | Last stock call result, live or retained at owner closure. | When defined | Yes |
| `callError` | Exact last stock call error, live or retained at owner closure. | When defined | Yes |
| `providerCause` | Display string attributed to the exact failed worker turn. Includes category, HTTP status and provider code when available. | When attribution succeeds | No |
| `failureAttribution` | Diagnostic when worker metadata, events or conflicting turn evidence prevent attribution. | When the attribution check finds an evidence gap | No |
| `failedDispatch` | `true` when complete history proves a failure entering a phase before its call. | When proven | No |
| `phaseModels` | Frozen provider, model and reasoning selection by phase. Check BB call history for actual execution. | Always | No |
| `acceptedRounds` | Saved rounds with phase, attempt, worker, call, destination, finding locations and any stop reason. Use `acceptanceId` for a later submission under the same call. `sameWorkspace` compares successive fingerprints for the same checker and is null without a comparable round. | Always, possibly empty | No |
| `latest` | Latest saved phase acceptance with phase, attempt, worker (`child`), call, fingerprint and result. Compare its attempt with the report's current attempt. | When accepted | No |
| `stopReason` | Typed stop and supporting evidence. See [Phase outcome and stop reasons](#phase-outcome-and-stop-reasons). | When available | No |
| `decision` | Scoped owner decision, including its answer when recorded. | When recorded | No |
| `active` | Pinned path of the active change directory, even after it moves. | Always | No |
| `archive` | Archive destination reserved by the intent. Before authorization a changed date can refresh the assessment only when every other verified input matches. The destination is fixed once the intent exists. | When an intent exists | No |
| `lastAction` | Last action recorded by the archive intent. | When an intent exists | No |
| `outcome` | Confirmed archive outcome with archive path, checks and Git status. | When confirmed | No |
| `inspection` | Current or retained closeout observation, including `intentId`, `specRoot`, `differences` and `observation`. An empty `observation` means Loop could not establish a digest. | When recorded | No |
| `inspectionReason` | First recorded difference, omitted after archive confirmation. | When available before confirmation | No |
| `ownerClosure` | Durable execution evidence saved on owner close, including any abandonment reason. | When recorded | No |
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
| `stale-released` | A later intake released this handoff after a run expired from Workflows or the owner was deleted. Saved Loop evidence remains available. |

For `inspection` without `settlement`, report the held checkout and spec root and wait for owner inspection. When Workflows reports the archive run as unknown, targeted owner `status` and exact `resolve` can use history-free settlement proof. The other reconciliation paths retain the holds and report the expired run. A second settlement check can still block release after archive confirmation.

## Stock and Loop state values

With stock history, `stockStatus` is the run's status string. Otherwise Loop reports a fallback.

| Loop fallback | Meaning |
| --- | --- |
| `unavailable` | There is a bound run ID and no reportable stock history. |
| `submission-pending` | The open attempt has no verified stock binding. |
| `submission-outcome-unknown` | An unbound initial submission was closed without proving the stock outcome. |

`state` is `stale-released`, `owner-closed`, `archived` or `resolved` after closure. For open handoffs it matches `stockStatus`. Stale-release reports use retained Loop evidence and omit stock run and call results.

## Settling

A terminal run can still have a worker finishing its reporting turn. When settlement evidence supports that state, Loop reports `settling` for up to 10 minutes from the run's `finishedAt`. The object contains `run`, `since` and the `call` and `worker` IDs when available. Treat this as progress and recheck with `status` or by retrying `advance` on the same completed run. Conflicting evidence or an incomplete check after the window produces a `settlement` blocker.

Use `settlement` for current blockers. Include the run, call, worker, background task IDs and descriptions when the diagnostic supplies them. The `processes` field is recorded evidence. Use the current settlement check to determine whether processes still hold the checkout.

## Phase outcome and stop reasons

Use the saved result in `latest` for the Loop phase outcome and `outcome.checks` for the checks carried into confirmed archive. Read run and call errors under their respective phases and include `providerCause` or `failureAttribution` when present. A stock success can accompany a saved Loop escalation. See [Phases and outcomes](phases.md).

| `stopReason.kind` | Meaning |
| --- | --- |
| `permission` | Native permission blocker. |
| `clearance` | Loop refused `begin` and recorded the error. |
| `failed-call` | The stock call failed. |
| `escalated` | Loop saved an `escalate` result for the parent. |
| `native-review`, `native-archive` | A native OpenSpec prerequisite failed. |
| `decision`, `revision` | An owner decision or plan revision is required. |
| `checker-progress` | A checker returned findings after repair on the same fingerprint or reached eight rounds. |

## Verify-only owner action

After a failed live Verify before archive, `recovery.kind` can be `verify-only` or `blocked`. For `verify-only`, use the matching `apply` acceptance and `checkpoint` to explain the offered `command`. Wait for the owner's instruction to run it. For `blocked`, report the diagnostic in `blocker`. The checkout stays held and resume rechecks the evidence.

## Held submission and quarantine

`submissionHold` marks a dispatch awaiting a trusted acknowledgement or exact completion evidence. It includes `reason`, `missing`, `recheck` and `predecessor` when available. A run ID hint cannot bind. The hold blocks redispatch, clearance and abandonment of a resume. An eligible initial submission can still be abandoned if it has no execution evidence.

### Quarantine

`quarantine` records `at`, `reason`, `missing` and `recheck`. The reasons are `ambiguous-dispatch` and `conflicting-identity`. Exact evidence can add `restored` with its time and proof. The handoff stays quarantined until an explicit eligible owner resume. The record survives restart.

## Cancellation and owner stop

`cancellation` includes `runId`, `requestedAt` and `state`, plus `error` and `retry` when available. The state is `pending` while the request is outstanding and `acknowledged` when Workflows has answered. `token` identifies the recorded request and `leaseUntil` can mark an in-flight request. Status can retry a failed request or one whose claim expired. It clears the request once stock reports a terminal run. The owner stop stays in force until an eligible resume.

## Transition precedence

For a terminal bound run with an archive intent, `advance` can reconcile disk and settlement even after stop or cancellation. A closed or quarantined handoff returns its saved report. Without an intent, an owner stop, cancellation, pending decision, missing or blocked acceptance, or escalation prevents a successor reservation. An accepted Review finding can still route to Revise when native assessment reports plan defects. Successor clearance rechecks predecessor identity, settlement and the input fingerprint.

## Closeout card

The card above the owning parent's composer reads saved records. For each handoff it shows the first applicable reason in this order.

1. Pending owner decision
2. Archive confirmed while settling
3. Inspection required
4. Archive hold
5. Submission not proven
6. Owner stopped
7. Checkout held for delivery

A preparation shows as held for plan preparation. The card refreshes on saved changes and is hidden when there are no open records. Use the CLI for controls and live settlement checks.

## Launch gate

Before dispatch from `start`, `resume`, `advance` or completion of an expired reservation, Loop rereads the parent thread and environment. The parent must still be live in the pinned project and environment. The environment must be ready in that project and on the pinned active host. A refusal returns the cause in `submissionDiagnostic` and keeps the reservation and claims held.

## Spec links

- [Settling reported as progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-settling-reported-as-progress)
- [Durable stale-released reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-stale-released-reporting)
- [Closeout card built from saved records only](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-built-from-saved-records-only)
- [Closeout card limited to the owning thread](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-limited-to-the-owning-thread)
- [Tier-less saved selection comparison](../../openspec/specs/openspec-change-loop/spec.md#requirement-tier-less-saved-selection-comparison)
- [Phase model settings catalog machine](../../openspec/specs/openspec-change-loop/spec.md#requirement-phase-model-settings-catalog-machine)
