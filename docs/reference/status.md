# Status JSON

Read this when you need to interpret a Loop report or parse it in an agent or script.

`bb openspec-loop status --json` returns the owning parent's latest report or JSON `null` if that parent has no handoff. The table describes a report object. An omitted key is absent from serialized JSON. A nullable key can be present as JSON `null`. The [report function](../../src/loop.ts) defines the contract.

| Field | Meaning | JSON presence | Nullable |
| --- | --- | --- | --- |
| `disposition` | Loop's closeout verdict. See below. | Always | No |
| `checkoutReleased` | Whether this handoff released its checkout claim. | Always | No |
| `settlement` | Current diagnostic from an incomplete writer-settlement check on an open handoff. | When available | No |
| `inspectionReason` | First recorded difference, suppressed once archive is confirmed. | When available | No |
| `stockStatus` | Stock run status or a Loop fallback. See below. | Always | No |
| `handoff` | Stable Loop handoff ID. | Always | No |
| `workflowId` | ID of the bound stock Workflows run for the current attempt. | When bound | No |
| `change` | OpenSpec change name. | Always | No |
| `attempt` | Current Loop attempt ID. | Always | No |
| `submit` | Receipt flag serialized as `false` on reports. Check `workflowId` for binding. | Always | No |
| `submissionDiagnostic` | Recorded diagnostic from an unverified submission. | When recorded | No |
| `rejectedResume` | Attempt ID and diagnostic for a rejected resume that restored the predecessor. | When recorded | No |
| `missingExitException` | The single accepted missing-exit audit, including the witness and owner rationale. | When recorded | No |
| `recovery` | Direct Verify advice for an eligible failed live Verify before archive. See below. | When assessed and still current | No |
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
| `failedDispatch` | `true` when complete history proves a failure entering a phase without its call. | When proven | No |
| `ownerClosure` | Durable execution evidence saved on owner close, including any abandonment reason. | When recorded | No |
| `latest` | Last accepted Loop phase result with attempt, worker, call and fingerprint. | When recorded | No |
| `decision` | Scoped owner decision record, including its answer when recorded. | When recorded | No |
| `outcome` | Confirmed archive record with archive path, checks and Git status. | When confirmed | No |
| `inspection` | Unresolved or retained closeout observation, including its differences. | When recorded | No |
| `active` | Pinned path of the active change directory, even after it moves. | Always | No |
| `archive` | Archive destination reserved by the intent. | When an intent exists | No |
| `lastAction` | Last known action recorded by the archive intent. | When an intent exists | No |
| `processes` | Recorded writer process identifiers, including the native Archive PID while open. Determining their current state requires separate evidence. | Always, possibly empty | No |

During live reporting, `phase` and `stockResult` fall through when the run value is null or absent. A null last-call value survives the fallback. Without that call value, the key is omitted. `runPhase` and `runResult` preserve explicit run nulls. On owner close, the fields use the saved evidence, which can retain nulls even if stock history becomes unavailable. Ordinary close saves null call IDs and phases when no call exists. Abandonment saves null phase and child with call IDs and phases omitted.

## Disposition

| Value | Meaning |
| --- | --- |
| `pending` | The handoff has no confirmed archive, owner closure, resolution or recorded inspection. |
| `inspection` | Closeout evidence differs from the verified expectation and needs owner inspection. |
| `confirmed-archive` | Loop confirmed the move and main-spec result. Use `checkoutReleased` to see whether writer settlement also allowed release. |
| `owner-resolved` | The owner accepted the observed archive-intent state and released the claims. |
| `owner-closed` | The owner closed a settled handoff or explicitly abandoned an eligible initial submission. |

An `awaiting-writer-settlement` value in `callResult` or `runResult` describes stock execution history. For `inspection` with no current `settlement` blocker, report the inspection reason and held resources for owner action and end automatic settlement polling. A current blocker can also accompany `confirmed-archive` while the checkout and archive hold await release.

## Stock and Loop state values

With stock history, `stockStatus` passes through the run's status string unchanged. The history schema accepts a string. Examples include `running`, `failed` and `succeeded`. Loop supplies these values when there is no stock history to report.

| Loop fallback | Meaning |
| --- | --- |
| `unavailable` | The handoff has a bound run ID but its history could not be read. |
| `submission-pending` | The open attempt has no verified stock binding. |
| `submission-outcome-unknown` | An unbound initial submission was closed without proving the stock outcome. |

`state` ordinarily inherits `stockStatus`, whether that value came from stock or Loop. Loop overrides it with `owner-closed` for recorded owner closure, `archived` for a closed confirmed archive, or `resolved` for a closed owner resolution.

## Recovery

| `recovery.kind` | Meaning |
| --- | --- |
| `verify-only` | Direct Verify qualifies. Includes the exact command, accepted Apply result and checkpoint. |
| `missing-exit` | One missing exit is the sole qualifying settlement gap. Includes the witness, instructions and a command template requiring an explicit owner rationale. |
| `blocked` | The assessment found a blocker. Includes the diagnostic and available writer details. |

See [Review, repair and resume](../guides/review-repair-resume.md) for what to do with the advice.
