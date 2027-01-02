# Spec Delta

## MODIFIED Requirements

### Requirement: Repeatable scripted delivery

The default trials SHALL exercise the packaged Loop through BB with deterministic workers and no paid model calls. The scripted greeting, brief and revision cases SHALL follow Loop's exact completion and settlement rules and distinguish genuine completion from injected controls. The trials SHALL distinguish fixture telemetry from visible parent messages and delivery previews.

#### Scenario: Deliver JSON greetings
- **WHEN** the default trial runs on the greeting fixture
- **THEN** the driver invokes the resulting CLI and checks both the original text output and the requested JSON output
- **AND** it checks that native archive ran once, the change reached its archive destination, the canonical greeting specification includes the change, and Loop released the checkout

#### Scenario: An ordinary delivery stays quiet
- **WHEN** the scripted parent receives the winning admission reply and follows a clean change through release with no request for updates
- **THEN** the trial observes one admission directive, one matching standalone preview in assistant messages, no routine successor announcements and one final disposition
- **AND** independent evidence accounts for each exact execution, genuine completion notice and parent advance separately from repeated or injected controls

#### Scenario: The initial response is lost
- **WHEN** a control drops the initial reply after reservation
- **THEN** the trial proves discovery of that same delivery after reload without another dispatch or preview instruction
- **AND** separate preflight, concurrent start, replay and successor controls show no instruction before reservation and exactly one for the winning start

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
- **THEN** it accounts for both outcomes regardless of order, retains command failures and emits one final fixture report for that notice independently of user-facing chat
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
- **WHEN** a Loop-origin completion and matching parent report identify an unanswered plan decision requiring human direction, including after a lost Apply reply with failed execution status
- **THEN** the scripted owner control may answer once only if the handoff, run, attempt and decision still match, then request exact resume with the chosen operation only once every governing decision is answered and identified
- **AND** a stale control cannot answer a later decision or trigger resume
- **AND** if the authorized resume is refused, the driver reports the refusal and the recorded answer without repeating either action

#### Scenario: Archive is confirmed before release
- **WHEN** Loop confirms the archive while the checkout remains held
- **THEN** the trial rechecks only matching `settling` progress and ends on a `settlement` blocker with the checkout held
- **AND** the trial never invokes native archive a second time
- **AND** success requires a genuine report for the expected Archive run with both `confirmed-archive` and `checkoutReleased: true`

#### Scenario: An owner resume fails before worker clearance
- **WHEN** a parent reports a failed run after resume and saved attempt records and BB evidence link it directly to the answered run, handoff and owning parent
- **THEN** the driver surfaces the failure without waiting for worker clearance
- **AND** an unrelated run cannot satisfy or interrupt the wait

#### Scenario: Interruption, denial and explicit resume

- **WHEN** the scripted cases exercise permission denial, interruption, reload or host restart, and competing stop and resume controls
- **THEN** the harness checks the exact attempt and worker, the saved stop or denial and held claims, and one fresh spawn only after an eligible explicit resume
- **AND** an unresolved dispatch, missing settlement evidence or a stale control cannot authorize launch or release

#### Scenario: An Archive reply is lost

- **WHEN** the reply is lost after the native helper may have run
- **THEN** independent invocation and disk evidence establish one invocation for the intent and either confirmed archive with safe release or a held observation for inspection
- **AND** no replay, resume or notification repeats that native invocation

#### Scenario: Regression coverage survives the cutover

- **WHEN** the hosted cases and contributor trials are updated for Loop-owned execution
- **THEN** the aggregate verification still tests the existing delivery, model, content, permission, ownership, retention, recovery, native closeout, failure reporting and cleanup guarantees
- **AND** the carry-forward checks retain mixed hidden and archived worker coverage, attribution and pagination negative controls and one successor under overlapping advances
- **AND** cases whose premise was stock transport, corrective sends or Workflows retention exercise the corresponding Loop boundary or its proven absence

#### Scenario: An in-scope Apply reply is lost
- **WHEN** the worker reply is lost after Loop accepts a routine plan request and the parent receives the genuine completion
- **THEN** the scripted parent inspects that acceptance, records one in-scope resolution and requests one qualified revision without a scripted owner answer or human input
- **AND** the trial checks the failed execution independently from the saved verdict and confirms the fixture's original and requested behavior
- **AND** delivered replies and beyond-scope requests retain separate controls, including a later second decision and refusal of stale answers

#### Scenario: Verify discovers a plan omission with unfinished findings
- **WHEN** Verify reproduces a defect and discovers a plan flaw on the same candidate
- **THEN** the trial checks a prompt escalation after command settlement with every established located finding and no intervening automatic repair
- **AND** the trial demonstrates a single authorized Revise, fresh independent Review, Apply revisiting completed work and fresh independent Verify
- **AND** exact call evidence links the findings through the detour and earlier checks cannot authorize closeout

#### Scenario: Combined repair on one delivery
- **WHEN** Review finds a missing acceptance case, Apply later identifies an in-scope omission and Verify then reproduces a candidate defect repairable under the reviewed plan and existing authority
- **THEN** the trial observes Review, Revise, Review, Apply with a lost reply after acceptance, parent resolution, Revise, Review, Apply, Verify, Repair, Verify and Archive on one settled chain
- **AND** a stale notice, reload during repair and inspection of the original attempt leave the saved outcomes intact and cause no duplicate side effects
- **AND** each checker is independent, each authorized correction has one Revise and no human input is requested
- **AND** the trial checks observable fixture output, one native invocation, disk confirmation and checkout release

#### Scenario: A second defect remains after repair
- **WHEN** all fixture tasks are checked and a reproducible assertion still fails after the first repair within the same plan and authority
- **THEN** the trial proves two successive repairs with fresh independent checks and a clean result on the final candidate
- **AND** contrasting controls stop an unchanged repair and an eighth finding, preserve checker counts through reload and a revision and permit an eligible clean result on unchanged inputs

### Requirement: Settlement blockers in focused delivery cases
The packaged delivery runner SHALL end the Archive waits in `archive-dispatch` and `apply-drift` when a genuine report shows an unresolved hard settlement blocker on the current run in the case's verified lineage. The runner SHALL preserve each case's expected outcome and SHALL issue no corrective command in response to a blocker.

#### Scenario: Verify cannot dispatch Archive
- **WHEN** `archive-dispatch` expects failed Archive dispatch and its linked Verify has a successful execution but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Verify and retains failed Archive dispatch as the expected outcome

#### Scenario: The resumed attempt cannot progress past Revise
- **WHEN** `apply-drift` resumes the answered Apply run and its linked Revise has a successful execution but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Revise and retains confirmed Archive with checkout release as the expected outcome

#### Scenario: Progress or an unrelated report appears during a wait
- **WHEN** the runner observes `settling` progress, a transient worker gate error, an injected or unrelated report, or a blocker superseded by a proven successor in the expected lineage
- **THEN** those observations alone neither fail nor satisfy the wait, and the original deadline remains in effect
- **AND** a successor can supersede a blocker only with a matching Loop binding, its own attempt and the exact recorded direct predecessor
- **AND** incomplete or conflicting lineage cannot satisfy the wait, and optional evidence failure cannot replace a known blocker
- **AND** a partial trace can establish a blocker, but success requires a complete read within the trace size limit

#### Scenario: The focused delivery controls reach their expected outcomes
- **WHEN** the case reaches its expected outcome on the verified run chain
- **THEN** `archive-dispatch` requires `failedDispatch`, the distinct reserved Archive run ID with its exact rejection diagnostic in owner status, a matching typed rejection in delivery history, zero live Archive worker calls, zero native invocations and a held checkout before explicit close
- **AND** one explicit ordinary owner close after full settlement records `owner-closed` and releases the checkout with no workspace writes or additional dispatch, and that rejected run remains inspectable
- **AND** `apply-drift` requires a genuine successful Archive report after the explicit resume with archive confirmation, checkout release and one native archive invocation
- **AND** a held Archive reporting `settling` can reach success through a later release report for the same run and attempt
- **AND** `close-archive` requires the saved Archive escalation for the current accepted call and bound run before the fixture move, then successful owner closure and release before any idempotent close control

#### Scenario: Uncertainty or predecessor activity blocks ordinary close

- **WHEN** a contrasting packaged control loses the Archive launch reply without proof of rejection or attachment, or a proved rejection still has an unsettled predecessor
- **THEN** the report and saved delivery evidence retain the exact attempt ID, owner inspection identifies the unresolved launch or predecessor evidence, and ordinary close leaves the checkout held
- **AND** an uncertain launch has no worker controls, cannot resume or advance to another phase, and remains held across reload without another dispatch, release or native invocation

#### Scenario: A decision overlaps competing controls
- **WHEN** a packaged case overlaps an answer, Stop, duplicate advance or scoped resume with inspection
- **THEN** the trial checks every governing decision, exact attempt chain, actual BB calls and retained claims
- **AND** stopped, unsettled, uncertain, unbound or unanswered work and partial decision lists permit no new dispatch through those controls
- **AND** a fresh eligible resume after settlement produces at most one successor, and conflicting evidence remains available after reload

#### Scenario: A launch or answer reply disappears
- **WHEN** a reply is lost after an answer or reservation may have committed
- **THEN** the driver inspects that exact lineage after restart without repeating the action
- **AND** only a matching eligible explicit recovery can dispatch a proven never-sent expired reservation, and an uncertain dispatch never causes another spawn

### Requirement: Focused delivery failure evidence
For a failed focused delivery case, the runner SHALL preserve the first failure and emit a compact, allowlisted summary with the cleanup result. Evidence collection SHALL use bounded, passive observations and keep evidence at failure distinct from later observations.

#### Scenario: Explicit close encounters a process scan denial
- **WHEN** `close-archive` records the expected Archive escalation and its explicit close fails with an `EACCES` denial reading a Linux process's working-directory link during settlement
- **THEN** the runner reports the command failure with the checkout held and the Archive escalation as prior progress
- **AND** it preserves the nonzero result and never repeats close in response to the failure

#### Scenario: A delivery case fails with incomplete evidence
- **WHEN** a focused case fails and some trace or history observations are incomplete, unavailable or arrive after failure
- **THEN** the summary gives the case, wait or command, expected result, last attributable phase and execution status, checkout release state, failure category and cleanup status
- **AND** an unreadable poll preserves the last verified progress and marks the current trace unavailable
- **AND** a timeout names the wait that expired, and a fixture move failure retains the preceding Archive escalation
- **AND** it reports absence only where coverage is complete and keeps secondary collection and teardown errors from replacing the first failure
- **AND** legacy procfs denials and structured Linux process coverage errors supply only optional allowlisted operation and error-code context
- **AND** neither output stream contains raw diagnostics, transcripts, credentials, local paths, PIDs or private identifiers, including when a setup subprocess fails

#### Scenario: A revisit cannot establish its prerequisites
- **WHEN** a focused decision case cannot prove the binding, applicable input, settlement or independent check
- **THEN** the runner preserves the first failed action, expected transition, held state and known side-effect counts separately from later observations
- **AND** it attempts no fallback resume or cleanup of partial work to obtain a pass, and the sanitized failure report omits questions, answers and private evidence

### Requirement: Local trial reports
The runner SHALL retain a compact local report outside the disposable instance on success, failure and blocked execution. The report SHALL distinguish BB notifications, parent actions, visible messages, rendered views and driver or human interventions, and identify unavailable evidence explicitly. For failed scripted deliveries reaching reporting, the runner SHALL identify the last observed progress and expose a sanitized summary in the CI log.

#### Scenario: Interpret a completed or interrupted trial
- **WHEN** the contributor reads the report after teardown
- **THEN** it identifies the scenario, fixture baseline, package under test, BB version, observed parent turns and wake-ups, child dispatches, selected and observed models, elapsed time, assertions, intervention count and cleanup result
- **AND** provider usage is included when available and marked unavailable otherwise
- **AND** the report omits credentials and raw provider transcripts

#### Scenario: Interpret preview counts
- **WHEN** the trial reports receipt, assistant directive, rendered delivery and final disposition observations
- **THEN** it counts them independently of worker launches, fixture reports and remounts, separating ordinary delivery from fault controls
- **AND** unavailable transcript or rendering evidence remains unknown, and sanitized summaries contain no private payloads or identifiers

#### Scenario: Identify where a scripted delivery stopped
- **WHEN** a scripted delivery wait expires or the trial encounters a blocker
- **THEN** the report and CI summary identify the scenario and variant, named wait, last observed phase, execution status, failure category and cleanup outcome
- **AND** they distinguish a genuine request, accepted input, fixture report, reply delivery and direct successor binding for the relevant run, separately from injected controls
- **AND** they mark evidence as observed, absent only after a complete read, or unavailable when inconclusive

#### Scenario: Observations disagree
- **WHEN** only an injected report exists, a genuine request lacks an accepted input, or an accepted input lacks a matching report
- **THEN** the trial identifies each missing observation independently without inferring delivery from fixture output
- **AND** a successor established by saved Loop attempt lineage and BB evidence remains observable even when its advance receipt is missing

#### Scenario: Preserve the failure without exposing private data
- **WHEN** a scripted trial fails on a disposable CI runner and reaches reporting
- **THEN** it preserves the failure and evidence boundary before releasing fixture holds, collects evidence passively and distinguishes any later progress
- **AND** partial traces, unavailable history or cleanup failures cannot replace the original failure
- **AND** the command exits nonzero and leaves a readable summary after teardown without raw diagnostics, transcripts, credentials, local paths or private identifiers

#### Scenario: An execution lookup fails during a transition
- **WHEN** a receipt names a new binding but the exact attempt or BB evidence lookup times out or fails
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

#### Scenario: A scripted decision is attributed
- **WHEN** a trial reports a revision or a combined repair
- **THEN** the report distinguishes routine parent resolutions, scripted owner controls, injected notices, actual human inputs and native interactions using attributable evidence
- **AND** an unproven count remains unknown, and scripted controls establish neither a real human response nor independent model judgment

#### Scenario: Verify spans multiple repairs
- **WHEN** the trial reports verification timing
- **THEN** it measures from the first independent Verify start to the first accepted actionable finding and separately to clean acceptance after final checks
- **AND** it distinguishes absent findings, clean acceptance not reached and unavailable timestamps and reports individual command times and overlap separately
