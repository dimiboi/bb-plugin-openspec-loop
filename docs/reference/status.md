# Status JSON

Read this when you need to interpret a Loop report or parse it in an agent or script.

`bb openspec-loop status --json` returns the owning parent's active preparation first, then its latest delivery handoff, or JSON `null` when neither exists. A preparation receipt has `preparation: true`, an `id`, the selected `change`, `workspace` and agreed `brief`. It also reports `released` and `checkoutReleased`. Look up a released preparation by its ID. Once promoted, that ID resolves to the delivery handoff.

The table describes a delivery handoff report. An omitted key is absent from serialized JSON. A nullable key can be present as JSON `null`. The [report function](../../src/loop.ts) defines the contract.

| Field | Meaning | JSON presence | Nullable |
| --- | --- | --- | --- |
| `disposition` | Loop's closeout verdict. See below. | Always | No |
| `checkoutReleased` | Whether this handoff released its checkout claim. | Always | No |
| `settlement` | Current diagnostic from an incomplete writer-settlement check on an open handoff. | When available | No |
| `settling` | `{ run, call, worker, since }` while a worker is still finishing the turn in which it reported. Shown in place of `settlement` for up to 10 minutes after the run ended. | When settling | No |
| `automaticSteps` | Saved audit of automatic actions that remain, currently `stale-release` entries. Automatic retries, revisions and recovery are removed. | Always, possibly empty | No |
| `inspectionReason` | First recorded difference, suppressed once archive is confirmed. | When available | No |
| `stockStatus` | Stock run status or a Loop fallback. See below. | Always | No |
| `handoff` | Stable Loop handoff ID. | Always | No |
| `workflowId` | ID of the bound stock Workflows run for the current attempt. | When bound | No |
| `change` | OpenSpec change name. | Always | No |
| `attempt` | Current Loop attempt ID. | Always | No |
| `submit` | Always `false` on reports. Check `workflowId` for binding. | Always | No |
| `submissionDiagnostic` | Recorded diagnostic from an unverified submission or a run with no saved phase outcome. | When recorded | No |
| `submissionHold` | A launch that was dispatched but has no trusted acknowledgement, with the evidence still missing. | While held | No |
| `quarantine` | A delivery whose outcome Loop cannot resolve, with the missing evidence and the recheck route. | While quarantined | No |
| `rejectedResume` | Attempt ID and diagnostic for a rejected resume that restored the predecessor. | When recorded | No |
| `recovery` | Explicit Verify-only owner action advice when a failed Verify qualifies, as `kind: "verify-only"` or `kind: "blocked"`. There is no automatic recovery action. | When assessed and still current | No |
| `submissionBlocker` | Stock cannot prove retention coverage for this pending submission. | When open and unbound | No |
| `state` | Loop lifecycle state or the value of `stockStatus`. See below. | Always | No |
| `phase` | Saved owner-closure phase, or the stock run phase with a last-call phase fallback. | When defined | Yes |
| `child` | Saved owner-closure child or the last stock call's worker thread ID. | When defined | Yes |
| `stockResult` | Saved owner-closure run result, or stock run result with a last-call result fallback. Never authority for a Loop transition. | When defined | Yes |
| `runPhase` | Stock run phase, or the saved phase from owner closure. | When run history or closure is available | Yes |
| `runResult` | Stock run result without a call fallback, or the saved result from owner closure. | When defined | Yes |
| `stockError` | Stock run error, or its saved value from owner closure. | When defined | Yes |
| `callId` | Last stock call ID, live or saved at owner closure. | When defined | Yes, in saved closure evidence |
| `callPhase` | Last stock call phase, live or saved at owner closure. | When defined | Yes |
| `callChild` | Last stock call worker ID, live or saved at owner closure. | When defined | Yes |
| `callResult` | Last stock call result, live or saved at owner closure. | When defined | Yes |
| `callError` | Last stock call error, live or saved at owner closure. | When defined | Yes |
| `providerCause` | Provider failure cause attributed to the exact stock worker and provider turn, for display, including its structured category, HTTP status and provider code when present. | When attribution succeeds | No |
| `failureAttribution` | Diagnostic when worker metadata, events or conflicting turn evidence prevent attribution. The stock run and call errors remain available. | When a worker evidence check fails | No |
| `failedDispatch` | `true` when complete history proves a failure entering a phase without its call. | When proven | No |
| `ownerClosure` | Durable execution evidence saved on owner close, including any abandonment reason. | When recorded | No |
| `phaseModels` | Frozen provider, model and reasoning selection by phase, shown in start, status and resume. Call history supplies actual execution evidence. | Always | No |
| `acceptedRounds` | Saved rounds with phase, attempt, worker, call, destination, reported finding locations and any stop reason. `acceptanceId` identifies a later submission under the same call. `sameWorkspace` compares successive fingerprints for the same checker and is null without a comparable round. | Always, possibly empty | No |
| `stopReason` | Current typed stop with its evidence, including `permission`, `clearance`, `failed-call`, `escalated`, `native-review`, `native-archive`, `decision`, `revision` and `checker-progress`. | When available | No |
| `latest` | Current accepted Loop phase outcome with attempt, worker, call and fingerprint. The typed destination and its opaque payload are preserved. | When accepted | No |
| `decision` | Scoped owner decision record, including its answer when recorded. | When recorded | No |
| `outcome` | Confirmed archive outcome with archive path, checks and Git status. | When confirmed | No |
| `inspection` | Unresolved or retained closeout observation, including its differences. | When recorded | No |
| `active` | Pinned path of the active change directory, even after it moves. | Always | No |
| `archive` | Archive destination reserved by the intent. Before authorization a changed date refreshes the dated assessment only when every other verified input is identical. Once the intent exists the destination never changes. | When an intent exists | No |
| `lastAction` | Last known action recorded by the archive intent. | When an intent exists | No |
| `processes` | Recorded writer process identifiers formatted from typed `{ pid, label? }` entries, including the native Archive PID while open. A missing or unreadable process identity counts as running. | Always, possibly empty | No |

On every run, the stock result is transport only. Loop does not require a model-copied receipt or Archive observation, and `stockResult`, `runResult` and `callResult` never replace Loop's saved acceptance. Read `latest` for the saved outcome and `outcome.checks` for checks carried into confirmed archive.

## Settling

A run can end before its reporting worker's turn does. A worker whose turn has started with no terminal outcome, or whose thread is still active with no background task, appears as `settling` for 10 minutes after the run's `finishedAt`. It is progress: a later status or `advance` rechecks it, with no background mutation and no owner action. After 10 minutes, or at once when the worker's lifecycle evidence conflicts, status reports the `settlement` blocker with its run, call, worker and task details.

## Phase outcome and stop reasons

Loop runs one phase per stock Workflows run and advances from the saved outcome with `bb openspec-loop advance <completed-run-id> --json`. The outcome destination is one of `next`, `iterate` or `escalate`; the reason, findings and checks are opaque and never parsed for routing. `stopReason.kind` values include:

- `permission` — a pending or denied native BB permission.
- `clearance` — a refused `begin`, recorded by Loop without requiring the worker to copy the error.
- `failed-call` — the stock call failed.
- `escalated` — a saved `escalate` payload for the parent.
- `native-review`, `native-archive` — a native prerequisite failed.
- `decision`, `revision` — a pending owner decision or plan revision.
- `checker-progress` — the checker repeated findings on the same fingerprint or reached eight rounds.

There is no automatic retry, automatic infrastructure recovery, background advancement or missing-exit exception. A failed call or block ends the run until an explicit owner/parent command.

## Disposition

| Value | Meaning |
| --- | --- |
| `pending` | The handoff has no confirmed archive, owner closure, resolution or recorded inspection. |
| `inspection` | Closeout evidence differs from the verified expectation and needs owner inspection. |
| `confirmed-archive` | Loop confirmed the move and main-spec result. Use `checkoutReleased` to see whether writer settlement also allowed release. |
| `owner-resolved` | The owner accepted the observed archive-intent state and released the claims. |
| `owner-closed` | The owner closed a settled handoff or explicitly abandoned an eligible initial submission. |
| `stale-released` | A start by another parent, or the same parent, released this handoff because its run expired from Workflows or its owner was deleted. `staleRelease` gives the reason, releasing parent and time; the recorded phase, result and evidence stay. |

For `inspection` with no current `settlement` blocker, report the inspection reason and held resources for owner action. When Workflows no longer has the archive run, an owner `status` that names the handoff ID falls back to the history-free proof, and so does exact `resolve`. Other paths keep the holds and report a blocker naming the expired run. A current blocker can also accompany `confirmed-archive` while the checkout and archive hold await release.

## Verify-only owner action

After a failed live Verify, status may report a `recovery` object with `kind: "verify-only"` and the command `bb openspec-loop resume <handoff> --verify-only --json` when the saved Apply checkpoint, inputs, identities and settlement qualify. Otherwise it reports the blocker. `--verify-only` starts one fresh Verify; it never accepts a missing command exit or risk rationale. There are no scheduled, automatic or missing-exit recovery kinds.

## Held submission and quarantine

`submissionHold` appears while a dispatched start or resume has no trusted acknowledgement and no exact terminal completion notice, as `{ reason, missing, predecessor, recheck }`. A run ID hint never binds. Resubmission, abandonment of a resume and worker clearance stay refused while the hold lasts; an initial start that never produced execution evidence can still be abandoned.

`quarantine` appears when Loop cannot resolve a delivery, as `{ at, reason, missing, recheck, restored }`. `reason` is `ambiguous-dispatch` or `conflicting-identity`. Exact restoration records `restored` and keeps the quarantine; only an explicit owner `resume` reactivates delivery. The record survives restart.

## Cancellation and owner stop

`cancellation` appears after an owner stop asked stock to cancel a run, as `{ runId, requestedAt, state, error?, retry? }`. `state` is `pending` while the request is not yet answered and `acknowledged` once stock has answered. The stop stays in force throughout; Loop grants no clearance and starts no successor until an explicit `resume`.

## Transition precedence

A stopped or cancelled Archive run can still have an existing intent. Reconciliation checks disk and settlement without dispatching another worker or invoking archive again.

After stale release, the last Loop outcome remains Loop evidence. When stock history is unavailable, `stockResult`, `runResult` and `callResult` are absent.

`advance` first reconciles an existing Archive intent from disk observation and settlement. Otherwise it selects only the current non-superseded acceptance for the exact run, attempt, phase, call and child. A pending owner decision, saved stop, blocker for the proposed destination, invalid or missing acceptance, or `escalate` reserves nothing. An answered material revision permits Revise and independent Review until accepted. Native plan defects block Apply while allowing a Review finding to go to Revise. An unavailable assessment stops the run. Successor clearance rechecks the predecessor's identity, settlement and input fingerprint.

## Stock and Loop state values

With stock history, `stockStatus` passes through the run's status string unchanged. Loop supplies these values when there is no stock history to report.

| Loop fallback | Meaning |
| --- | --- |
| `unavailable` | The handoff has a bound run ID but its history could not be read. |
| `submission-pending` | The open attempt has no verified stock binding. |
| `submission-outcome-unknown` | An unbound initial submission was closed without proving the stock outcome. |

## Closeout card

The closeout card above a parent thread's composer reads only Loop's saved handoff and preparation records. It shows each open record's change and the first applicable hold reason: pending owner decision, archive confirmed while settling, inspection required, archive hold, submission not proven, owner stopped, or checkout held for delivery. A preparation shows held for plan preparation. It calls no stock or host service, offers no controls and is hidden when nothing is open.

## Launch gate

Immediately before every dispatch (start, resume, advance or the completion of an expired reservation), Loop rereads the owning parent thread and the pinned environment. The parent must be neither archived nor deleted and still in the pinned project and environment. The environment must be ready, in the pinned project and on the pinned host, with an active host lifecycle. A failed check dispatches nothing and names the cause in `submissionDiagnostic`; the reservation and claims stay held.

## Spec links

- [Settling reported as progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-settling-reported-as-progress)
- [Durable stale-released reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-stale-released-reporting)
- [Closeout card built from saved records only](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-built-from-saved-records-only)
- [Closeout card limited to the owning thread](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-limited-to-the-owning-thread)
- [Tier-less saved selection comparison](../../openspec/specs/openspec-change-loop/spec.md#requirement-tier-less-saved-selection-comparison)
- [Phase model settings catalog machine](../../openspec/specs/openspec-change-loop/spec.md#requirement-phase-model-settings-catalog-machine)
