# bb-test-trials Specification

## Purpose

Let contributors run reproducible trials on a disposable BB instance and inspect evidence of what the parent and its child threads did after handoff.

## Requirements

### Requirement: Disposable trial environment
A contributor SHALL be able to select a Loop package source and run a trial on a fresh fixture checkout with a private BB server, host, project and plugin installation. Trial teardown SHALL stop the services it started and report whether their ports closed.

#### Scenario: Compare two package sources
- **WHEN** a contributor runs the same scripted scenario against each of two selected package sources
- **THEN** each run starts from the same fixture contents in its own checkout and installs its selected package in its own BB data directory
- **AND** all trial commands and workers target the disposable instance and project

#### Scenario: Failure after starting a service
- **WHEN** a later setup step or a trial assertion fails
- **THEN** the runner tears down the started services and reports both the failure and the cleanup outcome

### Requirement: Repeatable scripted delivery
The default trial SHALL exercise a prepared OpenSpec change using scripted BB workers without paid model calls. The existing stock case selections and default matrix SHALL continue to use their scripted provider. The scripted greeting, brief delivery and revision trials SHALL follow Loop's completion and settlement rules for the exact completed run and distinguish genuine notifications from injected controls.

#### Scenario: Deliver JSON greetings
- **WHEN** the default trial runs on the greeting fixture
- **THEN** the driver invokes the resulting CLI and checks both the original text output and the requested JSON output
- **AND** it checks that native archive ran once, the change reached its archive destination, the canonical greeting specification includes the change, and Loop released the checkout

#### Scenario: A worker is finishing when the parent receives completion
- **WHEN** a genuine notice yields only matching `settling` progress for the current completed run
- **THEN** the scripted parent waits briefly and rechecks `advance` serially with that exact completion ID within both the remaining settlement window and the driver budget
- **AND** once the worker settles and all gates pass, an eligible transition starts exactly one successor, including when a previous owner answer was carried into the current attempt

#### Scenario: A completion arrives between observations
- **WHEN** BB can complete work before the driver enters its next named wait
- **THEN** a bounded deadline is already in effect and consecutive observations until the next driver action share it
- **AND** neither a recheck nor an injected replay extends the deadline

#### Scenario: A deadline expires or a call hangs
- **WHEN** a sleep or CLI call reaches the applicable deadline
- **THEN** the parent stops rechecking, cleans up outstanding calls and reports the supported timeout category without resending an uncertain command
- **AND** a `settlement` diagnostic alone cannot establish that Loop's window expired

#### Scenario: A predecessor blocks a later wait
- **WHEN** the driver awaits Apply acceptance and Review reports an unresolved `settlement` blocker, such as conflicting worker inventories or an unavailable process scan
- **THEN** the trial promptly identifies the blocked transition and held checkout without automatic advance, resume or release
- **AND** a stale blocker already superseded by a proven Apply successor cannot fail that wait

#### Scenario: Concurrent advances disagree
- **WHEN** the scripted parent receives concurrent outcomes for the same completed run
- **THEN** it accounts for both outcomes regardless of order, retains command failures and emits one final report for that notice
- **AND** a proven direct successor or released archive ends handling even if a sibling reports stale progress or a command error
- **AND** without proven progress a blocker or command error stops rechecks and surfaces to the driver

#### Scenario: A binding is pending or points to another run
- **WHEN** one response reports `settling` and another shows a pending or changed binding
- **THEN** the parent neither resubmits nor advances a newer run from this notice
- **AND** only evidence linking the same handoff and direct predecessor can establish the successor

#### Scenario: An injected duplicate arrives while a response is held
- **WHEN** the revision driver waits for an injected replay before releasing a worker reply
- **THEN** the parent reports the initial bounded batch without a settlement recheck, even if it observes `settling`
- **AND** that report cannot satisfy the genuine completion wait, authorize an owner answer or establish closeout

#### Scenario: An injected replay arrives after closeout
- **WHEN** the delivery deadline has passed and the driver replays an old notice
- **THEN** the driver and parent use the replay's own acknowledgement deadline for its single batch without extending the delivery deadline
- **AND** a missing or expired replay deadline produces a control timing failure without any new call

#### Scenario: A genuine completion requires an owner decision
- **WHEN** a Workflows-origin completion and matching parent report identify an unanswered plan decision, including after a lost Apply reply with failed stock status
- **THEN** the scripted owner control may answer once only if the handoff, run, attempt and decision still match
- **AND** a stale control cannot answer a later decision or trigger resume
- **AND** if the authorized resume is refused, the driver reports the refusal and the recorded answer without repeating either action

#### Scenario: Archive is confirmed before release
- **WHEN** Loop confirms the archive while the checkout remains held
- **THEN** the trial rechecks only matching `settling` progress and ends on a `settlement` blocker with the checkout held
- **AND** the trial never invokes native archive a second time
- **AND** success requires a genuine report for the expected Archive run with both `confirmed-archive` and `checkoutReleased: true`

#### Scenario: An owner resume fails before worker clearance
- **WHEN** a parent reports a failed run after resume and stock history links it directly to the answered run, handoff and owning parent
- **THEN** the driver surfaces the failure without waiting for worker clearance
- **AND** an unrelated run cannot satisfy or interrupt the wait

### Requirement: Opt-in live completion probe
A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real BB workflow children. A positive result SHALL require that BB woke the original parent after its first turn ended, and that this parent dispatched the second child in response and obtained the expected fixture result without further instruction.

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first child finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent parent dispatch, distinct child identities, actual model selections and the observable result of both steps

#### Scenario: Continuation cannot be established
- **WHEN** the first step finishes but continuation needs a nudge, the event order cannot be established, or a run limit is reached
- **THEN** the report identifies the missing evidence or intervention and the probe cannot pass

#### Scenario: Requested model unavailable
- **WHEN** the disposable environment cannot authenticate or resolve a selected provider, model and reasoning level
- **THEN** the trial reports the affected selection as blocked and dispatches no substitute model

### Requirement: Local trial evidence
The runner SHALL retain a compact local report outside the disposable instance on success, failure and blocked execution. The report SHALL distinguish BB notifications, parent actions and driver or human interventions, and identify unavailable evidence explicitly. For failed scripted deliveries reaching reporting, the runner SHALL identify the last observed progress and expose a sanitized summary in the CI log.

#### Scenario: Interpret a completed or interrupted trial
- **WHEN** the contributor reads the report after teardown
- **THEN** it identifies the scenario, fixture baseline, package under test, BB version, observed parent turns and wake-ups, child dispatches, selected and observed models, elapsed time, assertions, intervention count and cleanup result
- **AND** provider usage is included when available and marked unavailable otherwise
- **AND** the report omits credentials and raw provider transcripts

#### Scenario: Identify where a scripted delivery stopped
- **WHEN** a scripted delivery wait expires or the trial encounters a blocker
- **THEN** the report and CI summary identify the scenario and variant, named wait, last observed phase, stock status, failure category and cleanup outcome
- **AND** they distinguish a genuine request, accepted input, fixture report, reply delivery and direct successor binding for the relevant run, separately from injected controls
- **AND** they mark evidence as observed, absent only after a complete read, or unavailable when inconclusive

#### Scenario: Observations disagree
- **WHEN** only an injected report exists, a genuine request lacks an accepted input, or an accepted input lacks a matching report
- **THEN** the trial identifies each missing observation independently without inferring delivery from fixture output
- **AND** a successor established by stock history remains observable even when its advance receipt is missing

#### Scenario: Preserve the failure without exposing private data
- **WHEN** a scripted trial fails on a disposable CI runner and reaches reporting
- **THEN** it preserves the failure and evidence boundary before releasing fixture holds, collects evidence passively and distinguishes any later progress
- **AND** partial traces, unavailable history or cleanup failures cannot replace the original failure
- **AND** the command exits nonzero and leaves a readable summary after teardown without raw diagnostics, transcripts, credentials, local paths or private identifiers

#### Scenario: A stock lookup fails during a transition
- **WHEN** a receipt names a new binding but a stock lookup times out or fails
- **THEN** the driver distinguishes lookup failure from conflicting lineage and keeps the new run's phase and status separate from the predecessor's notice

#### Scenario: A driver operation times out
- **WHEN** spawning the parent, sending a replay or reading thread events times out
- **THEN** the local report and CI summary retain the named wait and classify the failure as `timeout`

#### Scenario: The answer acknowledgement is lost
- **WHEN** an answer may have been saved and the parent cannot establish the outcome
- **THEN** the report marks `answerRecorded` unavailable and the parent never resends the answer
- **AND** an acknowledged answer remains recorded if a later resume fails

#### Scenario: A partial trace follows a complete blocker
- **WHEN** the trace ends with a partial record after a complete unresolved blocker
- **THEN** the driver processes the blocker promptly and keeps inconclusive evidence unavailable

#### Scenario: Startup fails before submission
- **WHEN** the scripted greeting or brief delivery parent fails before acknowledging submission
- **THEN** the report identifies the submission wait and subsequent observations share the existing deadline

#### Scenario: A signal interrupts a revision
- **WHEN** a revision receives a termination or interrupt signal before final evidence collection
- **THEN** cleanup drops both worker holds and preserves the signal exit status

### Requirement: Settlement blockers in focused stock cases
The stock runner SHALL end the Archive waits in `archive-dispatch` and `apply-drift` when a genuine report shows an unresolved hard settlement blocker on the current run in the case's verified lineage. The runner SHALL preserve each case's expected outcome and SHALL issue no corrective command in response to a blocker.

#### Scenario: Verify cannot dispatch Archive
- **WHEN** `archive-dispatch` expects failed Archive dispatch and its linked Verify succeeds in stock but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Verify and retains failed Archive dispatch as the expected outcome

#### Scenario: The resumed attempt cannot progress past Revise
- **WHEN** `apply-drift` resumes the answered Apply run and its linked Revise succeeds in stock but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Revise and retains confirmed Archive with checkout release as the expected outcome

#### Scenario: Progress or an unrelated report appears during a wait
- **WHEN** the runner observes `settling` progress, a transient worker gate error, an injected or unrelated report, or a blocker superseded by a proven successor in the expected lineage
- **THEN** those observations alone neither fail nor satisfy the wait, and the original deadline remains in effect
- **AND** a successor can supersede a blocker only with a matching Loop binding, its own attempt and the exact stock predecessor
- **AND** incomplete or conflicting lineage cannot satisfy the wait, and optional evidence failure cannot replace a known blocker
- **AND** a partial trace can establish a blocker, but success requires a complete read within the trace size limit

#### Scenario: The focused stock controls reach their expected outcomes
- **WHEN** the case reaches its expected outcome on the verified run chain
- **THEN** `archive-dispatch` requires `failedDispatch` with zero Archive calls and a held checkout
- **AND** `apply-drift` requires a genuine successful Archive report after the explicit resume with archive confirmation, checkout release and one native archive invocation
- **AND** a held Archive reporting `settling` can reach success through a later release report for the same run and attempt
- **AND** `close-archive` requires the saved Archive escalation for the current accepted call and bound run before the fixture move, then successful owner closure and release before any idempotent close control

### Requirement: Focused stock failure evidence
For a failed focused stock case, the runner SHALL preserve the first failure and emit a compact, allowlisted summary with the cleanup result. Evidence collection SHALL use bounded, passive observations and keep evidence at failure distinct from later observations.

#### Scenario: Explicit close encounters a process scan denial
- **WHEN** `close-archive` records the expected Archive escalation and its explicit close fails with an `EACCES` denial reading a Linux process's working-directory link during settlement
- **THEN** the runner reports the command failure with the checkout held and the Archive escalation as prior progress
- **AND** it preserves the nonzero result and never repeats close in response to the failure

#### Scenario: A stock case fails with incomplete evidence
- **WHEN** a focused case fails and some trace or history observations are incomplete, unavailable or arrive after failure
- **THEN** the summary gives the case, wait or command, expected result, last attributable phase and stock status, checkout release state, failure category and cleanup status
- **AND** an unreadable poll preserves the last verified progress and marks the current trace unavailable
- **AND** a timeout names the wait that expired, and a fixture move failure retains the preceding Archive escalation
- **AND** it reports absence only where coverage is complete and keeps secondary collection and teardown errors from replacing the first failure
- **AND** legacy procfs denials and structured Linux process coverage errors supply only optional allowlisted operation and error-code context
- **AND** neither output stream contains raw diagnostics, transcripts, credentials, local paths, PIDs or private identifiers, including when a setup subprocess fails
