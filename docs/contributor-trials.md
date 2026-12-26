# Disposable contributor trials

Run commands from the repository root after [setting up the test environment](../CONTRIBUTING.md#test-environment). For a required check, use a [deterministic trial](#deterministic-trials). The [optional Codex trials](#optional-codex-trials) require local access and can incur charges.

[`tests/bb_test_instance.py`](../tests/bb_test_instance.py) owns private instance setup,
scoped CLI calls, source copies and teardown for both `npm run test:stock -- --case fresh`
and the contributor trial. It starts a server and host with private ports, HOME and BB
storage. It copies only the installed build toolchain cache. Provider logins and BB
settings are not copied. Use the pinned Node on PATH and the contributor dependency checks.

## Deterministic trials

### Greeting and harness

The default trial uses deterministic ACP workers, the versioned greeting fixture and
an agreed JSON flag plan. It makes no paid model calls. Reports must be outside the
disposable root. Choose a different filename when retaining several comparisons.

```sh
npm run test:trial -- --source . --report /tmp/bb-harness-greeting.json
npm run test:harness
```

`--source` selects the package bytes to copy and install, including local edits.
Reports fingerprint the fixture, source and installed copy, record external CLI
assertions, native archive count, canonical specification update, checkout release,
BB version and service teardown. Scratch repositories and logs are removed even on
failure. The report retains compact partial evidence without provider transcripts,
credentials or local filesystem paths. A failure returns exit code 1. Blocked or
inconclusive execution returns 2. Usage that BB cannot establish is `unavailable`.

### Diagnose a stalled delivery

The greeting, scripted brief delivery and revision trials use `--timeout` (180 seconds by default) for each stretch of work between driver actions. The clock starts before spawning the parent, releasing a worker hold or sending an owner instruction. Consecutive observations share the remaining time. For example, waiting for submission and then for Apply to accept a revision uses one budget. An injected duplicate has its own acknowledgement deadline and cannot extend delivery.

When a trial fails and reaches reporting, the command prints a sanitized JSON summary after teardown. The local report stays at the requested `--report` path. Start with the scenario, variant and `delivery.wait`. Check the phase and stock status separately from the failure category. A blocked Review can explain a timeout waiting for Apply. The `timeout` category also covers a driver operation that timed out while spawning the parent, sending a replay or reading thread events.

| Observation | Interpretation |
| --- | --- |
| `notice` and `accepted` | BB requested a genuine completion turn and the parent accepted its input. An injected replay is counted separately under `injected`. |
| `fixtureReport` and `reply` | The fixture recorded its decision and BB recorded a parent reply. A trace alone cannot establish reply delivery. |
| `successor` | Stock history links a new run to this exact completion and handoff, even if a command reply was lost. Look at that next run before diagnosing a dispatch stall. |
| `successorPhase`, `successorStatus` and `successorClearance` | These describe the linked worker separately from the completed run. The last observed clearance was pending, the command failed (`gate-error`), or the worker cleared. A command error alone cannot identify its cause. |
| `category` and `checkoutReleased` | A `settlement` blocker ends the trial with the checkout held. Only `settling` progress permits a brief same-ID recheck within the remaining budget and Loop's ten-minute window. Successful closeout requires both `confirmed-archive` and release. |
| `cleanup` and `secondaryFailures` | Check service shutdown, closed ports and temporary directory removal separately from the original failure. |

Evidence fields use `observed` for a witnessed event, `absent` for a complete read with no match, and `unavailable` if the trial cannot tell. A partial final trace record leaves earlier complete reports usable. The driver captures the failed wait before releasing worker holds. A subsequent event during teardown cannot turn that wait into a success. The summary omits transcripts, diagnostics, private IDs, credentials and local paths. A terminated runner may leave no summary.

If the wait is `submission`, check whether the parent acknowledged a stock run. In greeting and brief delivery, `archive-release` starts as soon as submission succeeds. A timeout there can still show Review running while the first worker waits for clearance.

After an owner resume, a linked run can fail before its worker receives clearance. The `revise-clearance` wait accepts only the direct successor of the answered Apply run on the same handoff and parent thread. A stock lookup timeout leaves the relationship unverified. Keep the completed run's phase and status separate from the new binding when reading that notice.

### Diagnose stock settlement failures

The `archive-dispatch` case expects `failedDispatch` in Archive with zero calls and a held checkout. The `apply-drift` case expects one native Archive invocation and a released checkout on the chain started by the explicit resume. Both waits follow the exact predecessor and per-phase attempt from Loop's binding reports. A matching hard `settlement` report ends the wait promptly. `settling` still allows a later confirmation and release for the same run within the original deadline.

Both waits require a complete trace for success. A partial append can finish within the original deadline. A blocker in the readable prefix still ends the wait. If the trace exceeds 1 MiB and no earlier failure is established, the case fails with `trace-oversize`. An unreadable poll leaves `trace` unavailable and preserves the last verified progress.

For `apply-drift`, `initial-apply` identifies the wait before the owner can answer. A timeout there shows the last verified run, including a running Apply once its binding is established. A failure at `answer` or `resume` retains the verified Apply result. The `close-archive` case records `priorProgress` as `archive-escalation` once it verifies the saved acceptance. The fixture move is `native-archive` and the explicit owner command is `close`. A failure at either step stops the case. Idempotence controls run only after owner closure and release.

The `held-status` check verifies that an owner status read leaves the checkout held and dispatches no work. A settlement blocker here has `source` set to `status`. In `archive-dispatch`, this check runs after the expected Archive dispatch failure.

These three cases print a sanitized JSON failure summary after teardown. Read `wait` and `expected` alongside the observed `phase`, `stockStatus` and `checkoutReleased`. For example, `archive-dispatch` can report a `settlement` category at a succeeded Verify run while the expected outcome is `failed-archive-dispatch`. `processCoverage` can add an allowlisted operation and errno such as `cwd` and `EACCES`. The process identity and diagnostic text stay out of the summary. An incomplete trace or lookup leaves the corresponding evidence `unavailable`. `cleanup` and `cleanupFailed` describe teardown separately from the original failure.

### Brief preparation and delivery

The brief-delivery controls start with a working greeting CLI and its canonical spec, with no active plan. The scripted control exercises the public preparation commands, interrupted planning, conflicting ownership and ordinary delivery. The guidance control inspects the actual ACP input for a fresh parent and a stock child, and checks that only the parent receives the delivery instruction.

```sh
npm run test:trial -- --brief-guidance-control --source . --report /tmp/brief-guidance.json
npm run test:trial -- --brief-delivery --source . --report /tmp/brief-scripted.json
```

### Plan revision

The revision trials install the selected plugin and exercise an accepted Apply revision on the greeting fixture. Run the in-scope case, the acceptance-criterion change, and the delivered-response control separately.

```sh
npm run test:trial -- --revision within --source . --report /tmp/revision-within.json
npm run test:trial -- --revision beyond --source . --report /tmp/revision-beyond.json
npm run test:trial -- --revision delivered --source . --report /tmp/revision-delivered.json
```

Each case checks a separate stock run per phase. The lost-response cases drop Apply's reply after Loop saves its escalation. A duplicate notice cannot authorize Revise. The scripted owner answers the plan decision and resumes after settlement. In the beyond-scope case, independent Review escalates the changed acceptance criterion for a second owner answer and a fresh Revise and Review. Inspect the report for the destination and phase sequence, plain and JSON outputs, one archive and checkout release. Injected notices are identified separately from owner inputs and BB notifications.

The driver requires a genuine BB completion and matching parent report before sending a scripted answer. The parent checks the current handoff, run, attempt and unanswered decision. If resume is refused, check `delivery.answerRecorded`. An acknowledged answer stays `true` even if resume fails. A lost acknowledgement can leave the answer `unavailable` because Loop may already have saved it. The control stops without repeating the answer or resume. An injected replay gets one batch of calls and never polls a worker whose reply the driver is holding.

### Stock correction

To see how stock BB requests a missing structured result, run the deterministic ACP probe. The worker ends its first turn without a result and submits one when Workflows asks again. The report records the stock call's repair count, the origin of the new input and whether the same worker received it.

```sh
python3 tests/bb_stock_correction_probe.py --source . --report /tmp/stock-correction.json --timeout 60
```

## Optional Codex trials

Run these only on explicit request. Install Codex and sign in
with its supported local CLI login first (`codex login status` checks availability).
The driver keeps BB HOME and storage private and explicitly forwards the existing
`CODEX_HOME` (or the invoking user's default Codex home) to the disposable provider.
It never reads, copies or links authentication files, and strips API key variables.
Codex may write its own normal session state to that provider home. A missing login
or unavailable in-instance model blocks the probe before a parent or child launches.
The driver never substitutes another model.

### Settlement control

These two controls check local native login and model availability, then use deterministic ACP for every role. Compare whether explicit resume can proceed with and without a recorded decline for the exact failed request.

```sh
npm run test:trial -- --revision-retry-control enabled --source . --report /tmp/retry-enabled.json
npm run test:trial -- --revision-retry-control disabled --source . --report /tmp/retry-disabled.json
```

### Brief delivery

The optional local Codex trial gives the agreed brief to the parent, observes the artifacts at first Review, then follows the ordinary delivery through independent Codex Verify and archive.

```sh
npm run test:trial -- --live-brief-delivery --source . --report /tmp/brief-native.json --timeout 480
```

### Revision at the owner gate

To exercise the installed parent skill on a lost Apply reply, run the native revision trial with local Codex login.

```sh
npm run test:trial -- --live-revision --source . --report /tmp/revision-native.json --timeout 300
```

The native Codex parent receives one request to deliver the prepared greeting change. Deterministic workers inject the lost response after Apply requests a plan revision. The trial reports `blocked` at the unanswered owner decision. It checks stock completion notices, parent commands, phase history, effective selections and interventions. Stock workers inherit the parent's `accept-edits` permission mode. Use the scripted cases to exercise owner answers and resumed delivery.

### Completion notices

```sh
npm run test:trial -- --live --source . --report /tmp/bb-harness-live.json --timeout 180
```

The intended selection is Codex `gpt-6-luna`, medium reasoning for the parent and
low reasoning for two children, with ordinary service. The single assignment
authorizes exactly two single-child stock workflows. A bounded fixture barrier
releases the first child only after the parent ends its launch turn. This control
sends no parent message. The driver stops excess dispatches or a timed-out trial.
`--timeout` accepts 10–300 seconds. These work limits are not a monetary ceiling.

Interpret a positive result only with the full event chain: the original parent's
ended launch turn, BB completion notice, second dispatch by that parent, distinct
children, effective model evidence and independently checked fixture outputs. A
human tool approval in either parent or child counts as an intervention, including
an approval with no follow-up message. Provider interaction events may establish
an automatic resolution. Unresolved attribution is unknown. A catalog selection
alone does not prove access or provider-effective reasoning. Missing events,
provider access, usage or attribution must stay explicit. A behavioral failure is
an observed result only after the required access and event evidence exists.
