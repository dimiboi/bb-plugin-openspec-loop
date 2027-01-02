# Disposable contributor trials

Run commands from the repository root after [setting up the test environment](../CONTRIBUTING.md#test-environment). Use the [packaged controls](#packaged-review-and-archive) for this candidate. The [optional Codex trials](#optional-codex-trials) require local access and can incur charges.

[`tests/bb_test_instance.py`](../tests/bb_test_instance.py) owns private instance setup,
scoped CLI calls, source copies and teardown. It starts a server and host with private ports, HOME and BB
storage. It copies only the installed build toolchain cache. Provider logins and BB
settings are not copied. Use the pinned Node on PATH and the contributor dependency checks.

## Packaged Review and Archive

Run the packaged control with the full BB 0.52.0 package. Each case uses a private instance with Workflows disabled.

```sh
sh tests/pinned-node.sh python3 tests/review-integration.py --case review
sh tests/pinned-node.sh python3 tests/review-integration.py --case lost-admission
sh tests/pinned-node.sh python3 tests/review-integration.py --case matching
sh tests/pinned-node.sh python3 tests/review-integration.py --case conflict
sh tests/pinned-node.sh python3 tests/review-integration.py --case stop
```

The Review case checks a direct named start, the standalone handoff directive in the launch turn and the worker’s environment, selection and inherited permissions. It verifies that the exact completion notice woke the parent and compares the selected delivery entry with the accepted Review. It then promotes a preparation whose plan omits one criterion. The deterministic worker supplies a located finding and requests authority to change a different criterion twice. The driver records scripted human direction and requests exact revision resume for each question. It restarts the disposable BB server and host daemon after the first answer. It checks the original brief, ordered answers, the repaired plan and the evolved evidence through first Apply clearance. It checks actual BB dispatch input, clearance, diagnostics and delivery reports for the brief boundary and preservation of the worker’s paraphrased evidence.

The `lost-admission` control discards the first start command’s output before the parent can read it. The driver restarts the server and host after Review and finds the original handoff in the composer’s saved list. It compares the delivery view with owner status, confirms one dispatch and checks that BB recorded no assistant preview. This control never resends start.

The Archive cases drop the helper reply and verify one invocation, the disposition and whether settlement permits release. All cases check service and worker shutdown, closed ports and scratch removal.

## Packaged delivery matrix

Run the [17 cases](../tests/stock-integration.py) serially with the same pinned runtime and full BB package. To run one case, append `-- --case <name>` to the npm command.

```sh
sh tests/pinned-node.sh npm run test:stock
```

The matrix installs Loop from the checkout in a private BB server and host for each control. It verifies Workflows is disabled and checks for attempted CLI, RPC and worker dispatch access. It compares retained Loop attempts with BB spawn requests, worker events and independent native invocation counts. Each case prints a JSON result with its observed progress and teardown status. The [hosted job runner](../.github/verify.sh) also runs the packaged Review, lost admission and lost Archive reply controls under the existing job names.

For a focused check use `sh tests/pinned-node.sh npm run test:stock -- --case decision-race --control expired`. Omit `--control` to exercise all four variants. Compare the saved attempts and decisions with actual BB requests, workers, grants and claims after restart.

| Case or control | Expected observation |
| --- | --- |
| `decision-race` with `expired` | Overlap an answer and duplicate advances, drop the answer reply and introduce separate plan drift. A partial set and a stale resume racing Stop cannot dispatch. After explicit restart, lose the reservation reply. Recover the proven never-sent reservation once with both answers and the same operation. |
| `decision-race` with `conflict` or `denied` | A competing input or late permission denial stays attributable after restart. The claims remain held and the decision cannot authorize dispatch. |
| `decision-race` with `rejected` | A proved workerless rejection remains inspectable. Compatible inspection allows one fresh reservation and delivery of the original answer to Revise. |
| `decision-uncertain` | A lost spawn reply leaves dispatch uncertain. Keep the claim through restart with no resend. |

These focused controls stop at the specified evidence boundary. They make no native Archive invocation. If re-entry fails, preserve the first failure and the held state. Never substitute a generic resume or discard partial work to obtain a pass.

## Packaged recovery across BB restarts

The [restart trials](../openspec/specs/bb-test-trials/spec.md#requirement-packaged-recovery-across-bb-restarts) use a private BB instance with Workflows disabled and a scripted parent that stays passive. The driver reads BB events, the Loop journal, parent notices and worker launches directly, then records the outcome before it issues a command that can reconcile a handoff. Even a `status` call can recover a missed completion and mask a failed recovery on plugin load. The fixture parent holds its notice (`hold-notice`), and every pause has a bounded limit and fails the case when it is missed or never released.

```sh
sh tests/pinned-node.sh python3 tests/restart-integration.py --case callback-loss --restart orderly
sh tests/pinned-node.sh python3 tests/restart-integration.py --case callback-loss --restart forced
sh tests/pinned-node.sh python3 tests/restart-integration.py --case interrupted-review
sh tests/pinned-node.sh python3 tests/restart-integration.py --case owner-stop
sh tests/pinned-node.sh python3 tests/restart-integration.py --case review-control
sh tests/pinned-node.sh python3 tests/restart-integration.py --case callback-control
```

| Case | Observation |
| --- | --- |
| `callback-loss` | A granted Review succeeds in BB and the driver pauses Loop's read of the worker before it records the result. The driver verifies BB's saved turn and acceptance and the empty completion, then stops only the server by orderly shutdown or forced termination. The journal still has the gap after the process exits. After restart, with no parent command, Loop records the original completion and sends one parent notice. The checkout stays held and nothing launches. The driver then advances exactly once. The grant delegates Verify and Archive, for four launches, one native archive and the separate parent confirmation. |
| `interrupted-review` | The driver restarts the host daemon and server during a cleared Review. It checks the structured restart reason, the preserved interrupted completion, the suspended grant, one notice and zero successors. It records BB's actual retirement and provider-retry evidence. An explicit resume starts one replacement Review and its success delegates the remaining phases, with five launches. Add `--restart reproduce` to observe only. Against a package without this change it reports the refused resume (`worker is not settled (error/error)`). |
| `owner-stop` | Owner Stop on the same Review revokes the grant. Nothing launches by itself, and progress after explicit resume needs another parent advance. |
| `review-control`, `callback-control` | The same pauses end without a restart. Each control shows four launches, three delegated transitions and only the Archive notice. |

Every case asserts closed ports, stopped services and workers, and removal of the scratch directory on success and on failure. Add `--delay-notice` to `callback-loss` to hold the passive parent's handling of the notice until the driver has seen BB accept it unhandled. That proves the driver waits for the parent instead of reading its log early. Use `--source <directory>` to install another copy of the package, for example an earlier revision for a baseline.

## Deterministic trials

The delivery trials install the selected Loop package with Workflows disabled and fail if it attempts to use a Workflows route. A separate [browser control](#rendered-deliveries) enables Workflows to check coexistence. Use the pinned Node version and a full BB app package as described in the [test environment](../CONTRIBUTING.md#test-environment).

```sh
sh tests/pinned-node.sh npm run test:harness
sh tests/pinned-node.sh npm run test:trial -- --source . --report /var/tmp/loop-greeting.json
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-explicit.json --explicit
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-repair.json --repair
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-uncertain.json --uncertain-apply
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-brief.json --brief-delivery
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-guidance.json --brief-guidance-control
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-revision.json --revision within
sh tests/pinned-node.sh npm run test:trial -- --report /var/tmp/loop-validation.json --same-call-validation
```

### Greeting and harness

The default trial uses deterministic ACP workers, the versioned greeting fixture and
an agreed JSON flag plan. It makes no paid model calls. Reports must be outside the
disposable root. Choose a different filename when retaining several comparisons.

`--source` selects the package bytes to copy and install, including local edits.
Reports fingerprint the fixture, source and installed copy, record external CLI
assertions, native archive count, canonical specification update, checkout release,
BB version and service teardown. The greeting trial compares the installed Review
assignment with the actual BB spawn input and records a digest of its Review
directions. It checks each delegated edge against the predecessor and verified
worker launch. For each actual send, it matches the saved sequence to the
parent request and acceptance alongside the fixture payload checks.
Scratch repositories and logs are removed even on
failure. The report retains compact partial evidence without provider transcripts,
credentials or local filesystem paths. A failure returns exit code 1. Blocked or
inconclusive execution returns 2. Usage that BB cannot establish is `unavailable`.

### Compare a transcript with the delivery

The ordinary greeting and brief controls expect two visible assistant messages. The first includes the one winning start directive on a line of its own. The last reports confirmed archive and checkout release. The default greeting grants continuation at start. Review, Apply and Verify each lead to one delegated successor without a routine notice. The parent handles the final Archive notice and confirms release. Compare with `--explicit`, where each phase has its own notice and exact parent advance. The parent records each handling decision in a private fixture trace and ends routine turns quietly. The `fresh` stock case separately requests one status report and ongoing chat updates.

Use `--repair` to exercise a longer delivery without intervention. The first Apply writes the wrong JSON key. Verify runs the CLI, reports that finding and requests repair. A new Apply fixes the key and an independent Verify checks both output modes before Archive. The hosted `trial-greeting` check runs the granted, explicit and granted repair variants with separate reports.

The same hosted check runs `--uncertain-apply`. The fixture drops the successful BB spawn reply for the delegated Apply worker. The parent must receive the launch hold and inspect the exact successor with `status`. After restarting BB, the driver checks that the original claim remains held and that no second dispatch or native archive occurred. It never waits for a completion on an unverified worker.

Read `deliveryCounts` in the local report or the sanitized command summary. The counts come from independent observations.

| Count | Evidence |
| --- | --- |
| `receivedDirectives` | Preview instructions in parent command receipts, including any unexpected extra instructions. |
| `assistantMessages`, `assistantDirectives`, `finalDispositions` | Completed BB assistant messages, directive occurrences and final messages. The driver checks the exact handoff, matching notice turn and expected message text. |
| `renderedPreviews` | Requires an independent browser observation. CLI-only runs leave this `unavailable`. |
| `continuationGrants`, `grantRenewals` | Saved admission and grants carried by explicit resumes. |
| `savedOutcomes`, `workerLaunches` | Accepted results and independently verified worker requests. |
| `delegatedTransitions`, `parentTransitions` | Direct successors by trigger. Count settling inspections separately. |
| `omittedNotices`, `noticeAttempts` | Proven delegated links and recorded sends on the scripted success paths. Missing evidence alone cannot establish delegation. |
| `nativeInvocations`, `archiveReleases`, `parentCloseouts` | Native boundary observations, checkout release and final parent closeout. |
| `fixtureReports`, `advanceReceipts`, `advanceFailures`, `settlementRechecks` | Genuine notice handling records and actual CLI outcomes. A concurrent batch can have two outcomes for one notice. Further calls must be serial checks of the same settling run. |
| `workerlessHolds`, `holdReceipts` | Attempts without a verified attachment and the separate hold notices matched to a BB request and parent acceptance in the lost-reply control. |
| `acceptedNotices`, `parentWakeUps`, `workerTurns` | Saved Loop completion sends linked to BB requests and acceptances, notices proven to start a parent turn, and completed worker turns. A notice accepted during an active turn counts only as delivery. |
| `parentResolutions` | Routine answers followed by a parent-sourced resume receipt. |
| `scriptedOwnerInputs`, `ownerResumes` | Accepted scripted owner instructions and matching human-sourced resume receipts. A scripted instruction can exercise the human gate. It establishes no actual human response. |
| `injectedNoticeInputs`, `injectedReports`, `injectedAdvances` | Accepted replay inputs and their tagged reports and advance calls. Count these separately from genuine completion. |
| `humanInputs`, `nativeInteractions` | Additional inputs attributed to a human and resolved BB interactions, including automated resolutions. Inspect attribution separately for permission decisions. |
| `interventionCount` | Attributed interventions plus scripted owner inputs for revision trials. A scripted answer and resume from one input count once. Routine parent resolutions and replay controls add none. |

Missing transcript or rendering evidence stays `unavailable`. Deterministic ACP verifies the scripted protocol. It cannot establish how a native model would behave.

### Rendered deliveries

The hosted [renderer](../tests/bb_rendered_decision.py) joins the saved runs, calls, attempts and typed outcomes in memory and compares them with the rendered Review, Apply, Verify and Archive rows before and after reload. It checks each row's task label and state, the order within its heading, and which rows have a worker link. It also checks that no identifier reaches the page. It checks one preview in the owning conversation, follows an earlier row's worker link to the matching worker thread and returns to the same rows. Reports carry counts, not identifiers. CLI observations alone leave the rendered count unavailable.

- `trial-greeting` checks the granted clean, uncertain-Apply and repair paths. The uncertain-Apply control restarts BB, reloads the conversation and checks that the held Apply row has no verified attachment, worker link or Stop while the Review row still links its worker. The clean and repair paths run through archive and release. A separate disposable instance runs `--coexist` with Workflows enabled. It opens both panels, follows each to its own worker, stops the Loop worker and verifies that the independent workflow can still finish.
- `trial-revision-within` checks the combined path at a running repair and after release. The same session keeps the failed attempt's row and link visible under Verify as the repair completes, then follows that link after reload.
- `trial-decisions` also exercises the [idle composer](#composer-decisions) and scoped continuation.

For optional post-merge observation, use a private BB instance with the packaged plugin and [follow the delivery](guides/follow-progress.md). Count distinct previews in the original conversation, once per handoff across remounts. Open the same delivery from chat and above the composer. Expand an earlier heading, let a successor run, reload, and compare the phase rows and verified worker links with exact owner status. Check that the open list still finds the delivery in a long conversation and after a lost reply. Repeat alongside ordinary Workflows, checking separate tabs, workers and Stop targets. Record observed and unavailable checks and teardown separately. Never infer a rendered view from an RPC response.

### Verification timing

For greeting and revision runs that reach timing collection, read `verifyTiming` in the local report or the successful scripted command summary. The summary includes only timing values, Verify indices, known command labels and exit codes. Both intervals start at the first independent Verify turn, across all intervening work.

- `firstFindingMs` ends at the first accepted Verify result with findings, including an escalation. A complete record without findings shows `absent`.
- `cleanAcceptanceMs` ends at the last clean, unblocked Verify acceptance after final checks. A complete record without one shows `not-reached`.
- Missing or invalid timing evidence yields `unavailable`. If collection never ran, report the missing measurements. Keep per-command `commands` entries with Verify index, command label, exit code and `elapsedMs` separate from `commandOverlapMs` and both end-to-end intervals.

### Diagnose a stalled delivery

The greeting, scripted brief delivery and revision trials use `--timeout` (180 seconds by default) for each stretch of work between driver actions. The clock starts before spawning the parent, releasing a worker hold or sending an owner instruction. Consecutive observations share the remaining time. For example, waiting for submission and then for Apply to accept a revision uses one budget. An injected duplicate has its own acknowledgement deadline and cannot extend delivery.

When a trial fails and reaches reporting, the command prints a sanitized JSON summary after teardown. The local report stays at the requested `--report` path. Start with the scenario, variant and `delivery.wait`. Check the phase and `executionState` separately from the failure category. A blocked Review can explain a timeout waiting for Apply. The `timeout` category also covers a driver operation that timed out while spawning the parent, sending a replay or reading thread events.

| Observation | Interpretation |
| --- | --- |
| `notice` and `accepted` | BB requested a genuine completion turn and the parent accepted its input. An injected replay is counted separately under `injected`. |
| `fixtureReport` and `reply` | The fixture recorded its decision and BB recorded a parent reply. A trace alone cannot establish reply delivery. A quiet successor normally has no reply. |
| `successor` | The saved execution chain links a new run to this exact predecessor and handoff, even if a command reply was lost. Look at that next run before diagnosing a dispatch stall. |
| `successorPhase`, `successorStatus` and `successorClearance` | These describe the linked worker separately from the completed run. The last observed clearance was pending, the command failed (`gate-error`), or the worker cleared. A command error alone cannot identify its cause. |
| `category` and `checkoutReleased` | A `settlement` blocker ends the trial with the checkout held. Only `settling` progress permits a brief same-ID recheck within the remaining budget and Loop's ten-minute window. Successful closeout requires both `confirmed-archive` and release. |
| `cleanup` and `secondaryFailures` | Check service shutdown, closed ports and temporary directory removal separately from the original failure. |

Evidence fields use `observed` for a witnessed event, `absent` for a complete read with no match, and `unavailable` if the trial cannot tell. A partial final trace record leaves earlier complete reports usable. The driver captures the failed wait before releasing worker holds. A subsequent event during teardown cannot turn that wait into a success. The summary omits questions, answers, private evidence, transcripts, diagnostics, private IDs, credentials and local paths. A terminated runner may leave no summary.

If the wait is `submission`, check whether the parent reported the reserved Loop run. In greeting and brief delivery, `archive-release` starts as soon as submission succeeds. A timeout there can still show Review running while the first worker waits for clearance.

After an owner resume, a linked run can fail before its worker receives clearance. The `revise-clearance` wait accepts only the direct successor of the answered Apply run on the same handoff and parent thread. An unavailable exact-run lookup leaves the relationship unverified. Keep the completed run's phase and status separate from the new binding when reading that notice.

### Diagnose packaged settlement failures

The `archive-dispatch` case expects `failedDispatch` in Archive on its own reserved run, a matching rejection in delivery history, zero Archive worker launches, zero native invocations and a held checkout. Once the full predecessor chain settles, one explicit ordinary close releases the checkout. The uncertain dispatch and unsettled predecessor controls keep it held. The `apply-drift` case expects one native Archive invocation and a released checkout on the chain started by the explicit resume. Both waits follow the exact predecessor and per-phase attempt from Loop's binding reports. A matching hard `settlement` report ends the wait promptly. `settling` still allows a later confirmation and release for the same run within the original deadline.

Both waits require a complete trace for success. A partial append can finish within the original deadline. A blocker in the readable prefix still ends the wait. If the trace exceeds 1 MiB and no earlier failure is established, the case fails with `trace-oversize`. An unreadable poll leaves `trace` unavailable and preserves the last verified progress.

For `apply-drift`, `initial-apply` identifies the wait for Apply completion. A timeout there shows the last verified execution. A failure at `answer` or `resume` retains the verified Apply result. The `close-archive` case records `priorProgress` as `archive-escalation` once it verifies the saved acceptance for the bound run. The fixture move is `native-archive` and the explicit owner command is `close`. A failure at either step stops the case. Idempotence controls run only after owner closure and release.

These cases print a sanitized JSON failure summary after teardown. Read `operation` and `expected` alongside the observed `phase`, `state` and `checkoutReleased`. For example, `archive-dispatch` can report a `settlement` category at a completed Verify run while the expected outcome is `failed-archive-dispatch`. For an explicit Close refusal, `processCoverage` can report an allowlisted operation and errno such as `cwd` and `EACCES`. An incomplete trace or history read leaves the corresponding evidence `unavailable`. The first failure keeps its observations. `afterFailure` contains bounded, passive counts from complete reads made during teardown. `cleanup` and `cleanupFailed` describe teardown separately.

### Brief preparation and delivery

The brief-delivery controls start with a working greeting CLI and its canonical spec, with no active plan. The scripted control exercises the public preparation commands, interrupted planning, conflicting ownership and ordinary delivery. The guidance control inspects the actual ACP input for a fresh parent before seeding the plan for an independent Review. It checks that only the parent receives the delivery instruction and that the Review leaves the checkout unchanged.

### Composer decisions

Run `bash .github/verify.sh trial-decisions` with the same environment as the other trial jobs. For one control, pass `--decision idle`, `--decision active`, `--decision cancel` or `--decision lost` to the scripted trial instead of a revision variant. Use a separate report for each run.

The scripted parent calls the actual decision tool on a material Verify choice. The driver checks the held attempt, invokes BB's interaction API and compares the saved receipt with the exact resolution and successor. The controls exercise a custom answer while idle, an option while active in a non-root owning thread, cancellation and inspected reopening, and recovery without using the returned acknowledgement. Inspect the amended greeting, fresh workers, archive, release and rejection of stale actions. Treat all scripted inputs as controls, including when a browser submits them.

The hosted `trial-decisions` job follows those four controls with a [rendered idle trial](../tests/bb_rendered_decision.py). It reloads the owning conversation, checks one preview and the matching Answer guidance, then enters the exact custom answer in the composer. It closes the browser after submission and uses a fresh session to check archive confirmation and checkout release. Both views must show the saved attempts in order with matching worker links. The same driver checks the resulting files and rejects stale replays after release and during a later delivery of the same change.

All rendered trials require the [isolated verification wrapper](../.github/verify-isolated.sh) with its private Linux PID namespace, matching `/proc` mount and `docker-init` as PID 1. They run with the normal Chrome sandbox and require compatible `google-chrome` and `chromedriver` on PATH. The ordinary local command runs only the four API controls.

ChromeDriver uses loopback and disposable browser profiles. Teardown checks the private browser session even if the driver has exited. Namespace shutdown also removes detached processes. Missing tools, failed startup or missing UI evidence fail the check. A timeout in a held decision, running repair or released view appears under `rendered-decision`, `rendered-repair` or `rendered-release` respectively. This scripted observation covers the idle composer only. Human input and active-turn rendering require separate observations.

A detached result has its own system request. Match the exact JSON reference, acceptance and turn. An active steer establishes delivery into a running turn. An idle wake also needs an unambiguous starter. A missing link leaves attribution unknown. Neither event qualifies as a phase completion. A response remains an intervention. The decision report gives separate response, cancellation and permission approval counts. Its `approvals` field counts observed grants independently of who approved them. Missing evidence can leave counts unknown. The nested revision intervention breakdown covers additional events after accounting for the scripted controls and the verified decision.

For optional human testing after merge, arrange consent and a private disposable session first. Run the idle and active paths separately. Use the `run_scripted_revision` driver with `variant="verify"` and `decision="manual-idle"` or `decision="manual-active"`. Supply the trial instance with an `observe_widget(stage, attempts)` hook returning the observed preview count at the decision and at release. Use `observe_decision_form(interaction)` to check the exact rendered opening separately from preview counts. Return true only after matching the question and delivery to the displayed form. Its `submit_decision(mode, interaction, value)` hook must wait for the person, observe the submission independently and return their exact custom phrase in memory. Do not send an API answer from that hook. Observe the person locating the form from the same widget after reload and submitting a custom greeting. Confirm that the saved words match, the revised criterion and earlier criteria hold, and one delivery history reaches release without a manual command or nudge. Retain only sanitized observations and counts. Keep human, rendering and model behavior evidence open wherever unobserved.

### Plan revision

Use `--revision <variant>` with a separate private report per run. Use `--cli-mode text` to exercise formatted advance receipts. The hosted checks keep their existing job names and run additional variants with `--timeout 300`. For example, run the combined control from the repository root.

```sh
sh tests/pinned-node.sh npm run test:trial -- --source . --report /var/tmp/loop-combined.json --revision combined --timeout 300
```

| Hosted job | Variant | Evidence to check |
| --- | --- | --- |
| `trial-revision-within` | `within` | The scripted owner resolves the original Apply request after a lost reply. |
| `trial-revision-beyond` | `beyond` | After the lost Apply reply and first answer, independent Review escalates a changed criterion. A second owner answer leads through fresh Revise and Review. |
| `trial-revision-delivered` | `delivered` | Apply's reply arrives. The scripted owner still supplies the answer. |
| `trial-revision-within` | `combined` | Review finds a missing JSON case. After Revise and fresh Review, Apply requests a missing plain-output test and loses its reply after acceptance. The parent resolves it without owner input. Revise, Review and Apply revisit the patch. Verify reproduces a defect, Repair fixes it and fresh Verify clears it. Inspect the old attempt and replay its stale notice during repair. |
| `trial-revision-within` | `verify` | Verify escalates a reproduced defect and plan omission together. The parent authorizes revision before any repair. Check both findings through Revise, fresh Review, Apply revisiting checked work and independent Verify. |
| `trial-revision-beyond` | `twice` | All tasks are checked. The first repair leaves a second assertion failure. Two repairs each receive an independent recheck. |
| `trial-revision-beyond` | `unchanged` | An unchanged repair with repeated findings stops and holds the checkout. |
| `trial-revision-beyond` | `clean` | A deliberately mistaken first finding leaves correct inputs unchanged. A valid clean Verify can proceed. |
| `trial-revision-delivered` | `eighth` | A restart and scripted owner decision during repair lead through revision. The eighth Verify finding stops despite changed inputs. |

Check the saved destination and BB completion separately for each run. A lost Apply reply leaves a failed turn with an accepted escalation. The report checks terminal error and provider cause attribution without exposing diagnostic text. Follow the exact predecessor chain, original calls, received answers, findings and fresh independent workers. Completed cases check plain and JSON outputs, one native archive and release. Stopped cases require zero native invocations.

A genuine completion and matching parent report must precede a scripted owner instruction. The parent checks the current handoff, run, attempt and unanswered decision. If resume is refused, check `delivery.answerRecorded`. An acknowledged answer stays `true` even if resume fails. A lost acknowledgement can leave it `unavailable`. Never repeat an uncertain command. An injected replay gets one batch of calls and never polls a worker whose reply the driver is holding.

For `combined`, record the browser reload and original attempt selection during repair separately when a browser observer is available. CLI evidence alone leaves rendering and browser reload unverified. These controls demonstrate the scripted protocol. Whether real agents correctly distinguish an omitted test from a change of behavior remains open until an ordinary delivery exercises that choice.

### Same-call validation

The Review worker receives a validation error, corrects the result in the same phase call and completes the same BB turn. The control checks the saved acceptance, one worker request and zero corrective turns.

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

Run `--revision-retry-control enabled` and `--revision-retry-control disabled` separately. Both check local native login and model availability, then use deterministic ACP for every role. Compare whether explicit resume can proceed with and without a recorded decline for the exact failed request.

### Brief delivery

The `--live-brief-delivery` trial gives the agreed brief to the parent, observes the artifacts at first Review, then follows the ordinary delivery through independent Codex Verify and archive.

### Revision at the owner gate

To exercise the installed parent skill on a lost Apply reply, use `--live-revision` with local Codex login.

The native Codex parent receives one request to deliver the prepared greeting change. Deterministic workers inject the lost response after Apply requests a plan revision. The trial can observe the unanswered owner gate in the exact parent advance receipt even when the wake-up evidence is inconclusive. It checks parent commands, exact attempt ancestry, effective selections and interventions. A successful advance requires a completed command for the exact run with an explicit zero exit code. Owner Archive confirmation also requires the matching confirmation and release receipt. Current settlement uses the latest attributable outcome and keeps earlier failures in the trial history. Loop workers inherit the parent's `accept-edits` permission mode. Use the scripted cases to exercise owner answers and resumed delivery.

### Completion notices

Use `--live` for the parent wake-up probe. The intended selection is Codex `gpt-6-luna`, medium reasoning for the parent and
low reasoning for two children, with ordinary service. The single assignment
authorizes one Review and its first Apply successor. It requests the initial Review
preview once, quiet advance with the completed Review run ID and the Apply
outcome without another advance. The verdict still measures wake-up and
continuation. A bounded fixture barrier
releases the Review check only after the parent ends its launch turn and BB observes the worker start the check. The driver sends one initial parent assignment. The driver stops excess dispatches or a timed-out trial.
`--timeout` accepts 10–300 seconds. These work limits are not a monetary ceiling.

Loop resolves skills for Revise, Apply and Verify before admitting Review.
The probe uses the standalone OpenSpec CLI with a private custom profile to
generate all three skills. It copies them into the disposable checkout's
`.agents/skills/` and checks that each `SKILL.md` is readable there. This leaves
the greeting plan and your installed skills and settings alone.

If generation fails, the report shows `live.lastOperation` as `generate-skills`.
If a skill cannot be copied or read, it shows `provision-skills` and identifies
the affected `live.failedPhase` and `live.failedSkill`. Immediately before
launch, the driver checks the original deadline. If time has run out,
`live.lastOperation` is `check-launch-deadline` and `live.stopReason` is
`setup-timeout`. In each case the result is inconclusive, with zero parent
turns and child dispatches. Wake-up remains untested and teardown runs as usual.

Before launching the parent, the driver saves the child selection for Review and
then for Apply in two separate saves scoped to the disposable project. If either
save fails, the report is inconclusive with `live.lastOperation` set to
`configure-loop` and zero parent turns and child dispatches. Wake-up is untested
in that case. The runner tears down the disposable instance even if Review was
already saved.

Interpret a positive result only with the full event chain: the original parent's
ended launch turn, BB completion notice, second dispatch by that parent, distinct
children, effective model evidence and independently checked fixture outputs. A
human tool approval in either parent or child counts as an intervention, including
an approval with no follow-up message. Provider interaction events may establish
an automatic resolution. Live notice attribution requires a structured link
between the exact completion send and the accepted BB request. Each saved send
sequence must identify one original Loop request with a unique acceptance on
the owning parent. The request must be recorded at or after both the attempt's
completion and its send claim. The revision and brief-delivery trials use these matches to
classify delivery and exempt only the matched inputs from intervention counts.
An accepted steer establishes delivery during an active turn. These trials
keep observing within the original deadline while Loop saves a send receipt
or the last completed parent turn predates the newest saved request.
Owner decisions and Archive release still require their own
command and receipt evidence.

The stock probe requires Review to be the unique starting input of the next turn
after the parent yields. The exact Review advance must start on that turn after
acceptance, succeed with exit code zero and no error, and dispatch Apply within
the paired command start and completion. The probe ends observation when the
turn that accepted the matched Apply notice ends and both workers have been
observed. If the thread inventory lags behind the notice, the probe checks it
again within the original deadline. Apply can steer the Review turn or
supply the unique starting input of a third turn. A steer into an unexplained
third turn leaves the total intervention count unknown and the verdict
inconclusive. A competing or ambiguous starting input for Review leaves
Review wake-up unknown while command and dispatch observations remain visible.
When Review wake-up is proven but Apply has no unique match, the verdict is
inconclusive and the total intervention count is unknown. Independently
identified human inputs, approvals and pending interactions still appear.

An access refusal
requires an ordered request, turn start, acceptance, structured error and a
unique failed completion consistent with the recorded outcome. Contradictory
terminal evidence leaves attribution unknown.
Deterministic controls check the expected fixture payload after checking BB
origin and acceptance. The persisted summaries omit event sequences, raw events,
diagnostics and private identifiers.

A catalog selection alone does not prove access or provider-effective reasoning.
Missing events, provider access, usage or attribution stay explicit. A behavioral
failure is an observed result only after the required access and event evidence
exists.

## Spec

- [Disposable trial environment](../openspec/specs/bb-test-trials/spec.md#requirement-disposable-trial-environment)
- [Packaged Review and UI evidence](../openspec/specs/bb-test-trials/spec.md#requirement-packaged-review-and-ui-evidence)
- [Settlement blockers in focused delivery cases](../openspec/specs/bb-test-trials/spec.md#requirement-settlement-blockers-in-focused-delivery-cases)
- [Focused delivery failure evidence](../openspec/specs/bb-test-trials/spec.md#requirement-focused-delivery-failure-evidence)
- [Local trial reports](../openspec/specs/bb-test-trials/spec.md#requirement-local-trial-reports)
- [Repeatable scripted delivery](../openspec/specs/bb-test-trials/spec.md#requirement-repeatable-scripted-delivery)
- [Opt-in live completion probe](../openspec/specs/bb-test-trials/spec.md#requirement-opt-in-live-completion-probe)
