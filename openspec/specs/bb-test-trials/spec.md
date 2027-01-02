# bb-test-trials Specification

## Purpose

Let contributors run reproducible trials on a disposable BB instance and inspect evidence of what the parent and its child threads did after handoff.

## Requirements

### Requirement: Disposable trial environment

A contributor SHALL select a Loop package source and run a trial on a private BB server, host and fixture checkout. The default packaged delivery SHALL run with Workflows unavailable and detect attempts to use it. Trial teardown SHALL stop its services and report whether their ports closed.

#### Scenario: Compare two package sources
- **WHEN** a contributor runs the same scripted scenario against each of two selected package sources
- **THEN** each run starts from the same fixture contents in its own checkout and installs its selected package in its own BB data directory
- **AND** all trial commands and workers target the disposable instance and project

#### Scenario: Failure after starting a service
- **WHEN** a later setup step or a trial assertion fails
- **THEN** the runner tears down the started services and reports both the failure and the cleanup outcome

#### Scenario: Workflows is unavailable to the packaged plugin

- **WHEN** the delivery matrix runs on the pinned packaged BB version
- **THEN** the harness proves that Workflows has no running tool, CLI or RPC route and fails any attempt by Loop to invoke a stock runtime path
- **AND** fresh delivery reaches confirmed native Archive and checkout release

### Requirement: Repeatable scripted delivery

The default trials SHALL exercise the packaged Loop through BB with deterministic workers and no paid model calls. The scripted greeting, brief and revision cases SHALL follow Loop's exact completion and settlement rules and distinguish genuine completion from injected controls. The trials SHALL distinguish fixture telemetry from visible parent messages and delivery previews.

#### Scenario: Deliver JSON greetings
- **WHEN** the default trial runs on the greeting fixture
- **THEN** the driver invokes the resulting CLI and checks both the original text output and the requested JSON output
- **AND** it checks that native archive ran once, the change reached its archive destination, the canonical greeting specification includes the change, and Loop released the checkout

#### Scenario: An ordinary delivery stays quiet
- **WHEN** the scripted parent receives the winning admission reply and follows a clean change through release with no request for updates
- **THEN** the trial observes one admission directive, one matching standalone preview in assistant messages, no routine successor announcements and one final disposition
- **AND** independent evidence accounts for each exact execution, delegated transition, genuine completion notice and parent advance separately from repeated or injected controls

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

#### Scenario: Exercise decision recovery without human input
- **WHEN** a packaged scripted parent asks about a material choice on the current Verify attempt
- **THEN** the controls exercise selection and custom response separately, cancellation, delayed replay and loss of the acknowledgement across reload
- **AND** waiting, cancellation and stale controls produce no successor, archive or release, and a valid response permits one resolution and one eligible scoped resumption
- **AND** the driver checks saved decisions and actual worker activity and labels every simulated answer as a control
- **AND** the clean delivery and combined in-scope repair remain free of human forms

#### Scenario: An unblocked complete delivery uses its grant
- **WHEN** the packaged greeting and a promoted brief each run with a single complete delivery commission and continuation granted at start
- **THEN** each shows four distinct verified workers in Review, Apply, Verify and Archive order, three proven delegated transitions, zero intermediate parent advances, one exact parent closeout and zero unrequested inputs or approvals
- **AND** independent observation verifies the resulting behavior, canonical content, archived files, one native invocation and release of the checkout and archive claims

#### Scenario: Explicit advance remains available
- **WHEN** an equivalent clean delivery starts without the grant
- **THEN** the driver observes zero event-driven launches and one successor per eligible exact parent advance, including all three ordinary transitions
- **AND** the same closeout and visible outcome checks apply

#### Scenario: A full delivery revisits a phase under delegation
- **WHEN** packaged revision controls exercise a Review correction, an accepted in-scope plan exception with a lost reply and repeated Verify repairs
- **THEN** the driver verifies the source of each launch, the explicit parent resolution and qualified continuation for the exception, and a fresh independent checker after every correction
- **AND** replay, inspection and reload cannot supply a missing authority or add an answer, successor or archive invocation
- **AND** a delegated decision control separately demonstrates no progress until scoped parent resumption and fresh checks on the amended plan

### Requirement: Opt-in live completion probe

A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real Loop phase workers. A positive result SHALL require that BB woke the original parent after its first turn ended, and that the parent used the exact completion to dispatch the next authorized phase without a nudge.

Launch SHALL require verified project-local phase skills, successful separate project saves for Review and Apply, and time remaining before the original probe deadline.

#### Scenario: A clean checkout supplies all skills required at admission
- **GIVEN** the stock `--live` probe has no user-installed OpenSpec skills
- **WHEN** it prepares the disposable Codex checkout
- **THEN** it generates native OpenSpec skills for Revise (`openspec-update-change`), Apply (`openspec-apply-change`) and Verify (`openspec-verify-change`) and verifies that Codex can resolve and read all three from that checkout before parent launch
- **AND** provisioning leaves the greeting plan, operator settings and installed user skills unchanged
- **AND** the single parent assignment still authorizes only Review and its first Apply successor, with the same Review barrier and wake-up evidence requirements

#### Scenario: Native skill setup fails
- **WHEN** generation fails or any required skill is missing or unreadable in the disposable checkout, even if a user copy exists
- **THEN** the probe starts no parent or workers and uses no substitute skill or provider
- **AND** the report identifies the failed setup step and the affected phase and skill when known, records zero parent turns and child dispatches, and leaves wake-up untested with an inconclusive outcome
- **AND** ordinary teardown removes temporary generation output and the checkout, and the report excludes raw diagnostics, private paths and identifiers

#### Scenario: Both worker preferences are saved
- **GIVEN** preflight succeeds and the disposable fixture is ready
- **WHEN** the probe configures the project
- **THEN** it saves the selected provider, model and reasoning level once for Review and then once for Apply
- **AND** other phase preferences and all-project settings remain unchanged
- **AND** when the remaining setup succeeds and time remains at launch, the probe launches the parent once after both saves succeed

#### Scenario: Setup consumes the observation window
- **GIVEN** skill checks, both preference saves and environment creation succeeded
- **WHEN** the probe checks the original deadline immediately before parent launch and finds no time remaining
- **THEN** it launches no parent or workers and reports an inconclusive setup timeout with zero parent turns and child dispatches
- **AND** wake-up remains untested and the runner performs ordinary teardown

#### Scenario: A preference save fails
- **WHEN** the Review or Apply save fails
- **THEN** the probe makes no further preference writes and launches no parent or substitute
- **AND** the report identifies `configure-loop` as the last operation and records an inconclusive outcome without raw diagnostics or private identifiers
- **AND** the runner performs ordinary teardown, including when the Review save already succeeded

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first phase finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent exact-ID advance and dispatch, distinct child identities, actual model selections and the observable result of both steps
- **AND** dispatch counts inside the exact advance only within the paired command start and completion for the same item on the same parent turn. Dispatch after that command completes does not count even if the turn is still active

#### Scenario: Continuation cannot be established
- **WHEN** the first step finishes but continuation needs a nudge, the event order cannot be established, or a run limit is reached
- **THEN** the report identifies the missing evidence or intervention and the probe cannot pass

#### Scenario: Requested model unavailable
- **WHEN** the disposable environment cannot authenticate or resolve a selected provider, model and reasoning level
- **THEN** the trial reports the affected selection as blocked and dispatches no substitute model

#### Scenario: An intervention or access failure lacks structured attribution
- **WHEN** a trial assesses completion delivery, an additional input, an interaction, or a provider access failure
- **THEN** it uses structured origin, actor or error facts correlated to the relevant request, turn or interaction
- **AND** a live notice requires a structured link from the exact completion send to the accepted BB request, and plugin origin, event order and an advance command cannot substitute for that link
- **AND** a provider access refusal requires the ordered request, turn start, acceptance, structured error and failed completion for the same execution
- **AND** the failed completion is unique for that turn and agrees with any saved execution outcome required for attribution. A contradictory terminal event leaves the cause unknown
- **AND** message text cannot exempt an input, establish actor identity or turn an unknown failure into a provider access failure
- **AND** missing or ambiguous attribution is reported as unknown and cannot establish unattended continuation or a model-specific access refusal
- **AND** the persisted summary contains only safe classifications, counts and role aliases, with raw events, private identifiers and diagnostics excluded

#### Scenario: An exact parent advance lacks successful command evidence
- **WHEN** a native revision or brief-delivery trial assesses the owner's advance or Archive confirmation
- **THEN** it requires a completed command for the exact run with an explicit zero exit code and no error
- **AND** owner Archive confirmation also requires the matching confirmation and release receipt

#### Scenario: An earlier failed advance precedes a confirmed release

- **GIVEN** a revision trial has an earlier failed advance and a later exact parent advance with a matching Archive confirmation and checkout release receipt
- **WHEN** the trial assesses terminal settlement
- **THEN** it uses the latest attributable command outcome and retains the earlier failure as history
- **AND** a current attributable blocker still prevents settlement, and an unrelated or ambiguous command or receipt cannot establish current release

#### Scenario: A live trial attributes a completion to an accepted request
- **WHEN** the stock, revision or brief-delivery trial assesses a completed run with a sent notice and a recorded sequence
- **THEN** it attributes delivery only if that sequence identifies one original Loop notice request on the owning parent and its request ID identifies one acceptance on a specific parent turn
- **AND** each request accounts for at most one completion and only matched requests are exempt from additional input counts
- **AND** acceptance during an active turn can establish delivery but cannot establish an idle wake-up

#### Scenario: Review wakes the parent and the stock probe passes
- **GIVEN** the parent ended its launch turn before the Review barrier was released and Review then completed
- **WHEN** the matched Review request starts the next parent turn and the parent accepts it before issuing the exact Review advance on that turn
- **AND** the structured parent request and acceptance history uniquely identifies Review as the starting input
- **AND** that command succeeds and dispatches exactly one Apply successor within its observed command interval
- **AND** the parent accepts the separately matched Apply notice during that same second turn or in a new third turn
- **AND** there are no other follow-up inputs or interventions and all other probe checks pass
- **THEN** the stock probe ends observation when the turn that accepted Apply ends, without waiting for another turn
- **AND** it reports attributed Review wake-up, zero interventions and a passing verdict in both cases

#### Scenario: A command cannot establish which input woke the parent
- **WHEN** the parent advances Review before accepting its notice or on a different turn, or the notice steers an active turn
- **THEN** the stock probe preserves independent command and dispatch evidence and cannot pass the idle wake-up check

#### Scenario: Another input starts the advancing turn
- **WHEN** another request starts the next parent turn, or the structured history leaves its starting input ambiguous, and the parent accepts Review on that turn before a successful exact Review advance dispatches Apply
- **THEN** the stock probe preserves independent command and dispatch evidence and withholds Review wake-up attribution

#### Scenario: An extra input remains unexplained
- **WHEN** the Review wake-up is proven but the Apply request lacks a unique receipt or acceptance, or another input has unknown origin
- **THEN** the stock probe retains the Review evidence and reports an unknown intervention count and an inconclusive verdict
- **AND** an absent or ambiguous Apply match makes the total unknown even if no unmatched request appears in the event history
- **AND** any independently identified human input or approval remains visible in the intervention counts

#### Scenario: A detached tool result appears among parent inputs
- **WHEN** an assessor encounters a decision interaction or a later tool result alongside completion notices
- **THEN** it distinguishes those events from a matched notice and preserves the exact completion and successful advance requirements
- **AND** an answer remains an intervention, an active steer proves no idle wake-up and missing links cannot establish unattended progress or exempt unmatched inputs

#### Scenario: A complete delivery intentionally omits an intermediate notice
- **WHEN** revision or brief-delivery evidence identifies an intentionally omitted notice
- **THEN** only an exact active grant, qualified settled predecessor, saved delegated transition and actual directly linked dispatch can establish that the ordinary notice and parent advance were inapplicable
- **AND** this proves no wake-up, excuses no unmatched input and cannot replace evidence of parent commands, exception notices or final confirmation

#### Scenario: A stock probe still requires explicit parent action
- **WHEN** a contributor separately requests the two-worker stock probe
- **THEN** it starts without delegation and retains its skill setup, selected models, observation budget, intervention checks and verdict
- **AND** Review wake-up requires the ended launch turn, sole eligible original notice starting the next turn and first matching acceptance before the successful paired exact advance on that turn enclosing the one Apply dispatch
- **AND** Apply receipt is accounted for separately, and a delegated successor cannot satisfy this probe

#### Scenario: A claimed notice cannot be linked uniquely
- **WHEN** a trial assesses an attempted completion send
- **THEN** delivery requires a sent non-null message sequence matching one original Loop request by sequence and one matching accepted client request ID and turn
- **AND** retry traffic, ambiguous linkage, missing sequence, queued delivery or lost reply cannot establish attribution or trigger a resend
- **AND** active steering or competing starters cannot establish idle wake-up, and missing evidence never erases earlier failures, approvals or unknown counts

### Requirement: Packaged Review and UI evidence

The contributor trial SHALL demonstrate an actual Review through the standalone packaged Loop on disposable BB 0.52.0. It SHALL exercise the rendered delivery UI with Workflows unavailable and coexistence with Workflows running. Observations SHALL use exact attempts and workers.

#### Scenario: Inspect a real Review with Workflows unavailable

- **WHEN** a configured Review worker runs in explicit mode on the pinned packaged BB release
- **THEN** the evidence shows a completed Review and accepted typed result, with the exact attempt, actual worker, model and inherited permission selection
- **AND** the delivery preview and composer entry open the same details panel, refresh with the worker and navigate to that verified worker after reload
- **AND** BB wakes the original parent with the Loop completion ID after its launch turn, and the standalone build contains the full upstream license notice
- **AND** separate held and failure controls show that panel Stop cancels only the exact active worker and that an execution error is attributed to its own attempt

#### Scenario: Open an ordinary Workflows run alongside Loop

- **WHEN** the disposable instance runs Workflows and Loop together
- **THEN** each plugin's preview, progress and right-panel tab show its own work and verified worker without a picker
- **AND** stopping or reopening a Loop attempt never targets the ordinary Workflows run

#### Scenario: The UI or live provider cannot be exercised

- **WHEN** the trial cannot observe actual rendering, worker execution or the parent wake-up
- **THEN** it reports the unavailable evidence and cannot pass that observation

#### Scenario: An attempt without a worker has an inspectable preview

- **WHEN** a disposable dispatch control produces a proved rejection or an uncertain launch without a verified attachment
- **THEN** the trial matches the reserved run in the CLI receipt to the scoped saved view used by the browser and verifies its rendered phase, position and distinct typed reason after reload
- **AND** neither worker navigation nor Stop is available for that attempt

#### Scenario: Wrong CLI contexts and RPC lookups cross no authority boundary

- **WHEN** the packaged controls use a missing or different normal parent or worker CLI context for an owner command or native helper request, and use valid owner, run or worker IDs through the UI and direct Loop RPC
- **THEN** wrong-context CLI controls fail while the UI and RPC can only read the scoped view or stop an eligible exact attached worker
- **AND** the negative controls record no owner operation, helper authorization, native intent or invocation
- **AND** local view responses omit private evidence including brief, decision content, raw diagnostics and permission details

#### Scenario: A delivery spans multiple attempts
- **WHEN** packaged controls exercise Review, Revise and fresh Review, and Verify, Repair and fresh Verify
- **THEN** in each delivery the rendered widget follows current work and the trial reopens the earlier phase across successor dispatch and reload, verifying that its earlier row matches exact status and opens the original verified worker when available
- **AND** phase expansion reaches all attempts in predecessor order within each heading and the composer restores access in a long conversation or after a lost reply
- **AND** observations distinguish pending and answered decisions, holds, terminal execution, confirmed archive and checkout release

#### Scenario: A stale Stop overlaps progress
- **WHEN** the queued worker starts its turn or a successor replaces the target before Stop can be committed
- **THEN** a stale queue action sends zero BB cancellations and does not retarget
- **AND** separate eligible queue and active turn controls each send one exact cancellation

#### Scenario: A scripted custom response changes a criterion during Verify
- **GIVEN** a scripted parent waiting idle on a material Verify choice in disposable packaged BB
- **WHEN** the browser reloads the owning conversation and submits a custom response through the matching composer form, using targeted Answer guidance only if the widget verifies the exact current opening, or neutral composer guidance otherwise
- **THEN** evidence links one scripted submission to the current decision, exact saved response, parent interpretation and scoped resume without a user command, nudge, delivery restart or second widget
- **AND** the rendered phase rows at the hold and at release match the saved attempts in predecessor order within each heading and navigate to the corresponding verified workers
- **AND** the trial verifies amended artifacts, fresh independent Review after Revise, Apply revisiting work, fresh independent Verify, one confirmed native archive and checkout release
- **AND** the trial checks the amended behavior and unaffected criteria and replays the stale response and completion after release and during a later same-name delivery with zero extra effects
- **AND** missing rendering evidence prevents a pass and the report counts the browser submission as scripted

#### Scenario: The scripted parent is active or idle at submission
- **WHEN** separate packaged controls use BB's interaction API to submit a scripted response during a running parent turn and after the asking turn has ended
- **THEN** the trial distinguishes delivery into the active turn from a new turn attributable to the detached result, checking the actual parent action in each
- **AND** a missing or competing starter leaves wake-up unproved, independently of saved receipt, visible rendering and successful continuation
- **AND** the API controls establish neither rendering nor human input

#### Scenario: Observe the delegated delivery on packaged BB
- **WHEN** a real disposable BB server and host exercise a granted delivery with Workflows disabled
- **THEN** the evidence distinguishes actual BB completion, single successor dispatch, restart recovery, failure handoff, parent response delivery and full settlement from simulated events
- **AND** no Workflows route is used or left available to Loop and teardown leaves no owned services
- **AND** a separate coexistence control keeps the two plugins' rendered work and controls distinct

#### Scenario: Follow delegated attempts through reload
- **WHEN** a clean delivery, a repair and a decision detour are observed in rendered packaged BB
- **THEN** a single live delivery widget survives reload in each journey and presents ordered phase rows, current holds and final release
- **AND** phase row order and navigation to actual verified worker threads agree with independent execution evidence across successor dispatch, and that evidence retains the exact attempts and launch triggers without displaying identifiers or triggers in the widget
- **AND** reload and navigation produce no extra launch, answer or directive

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

#### Scenario: A delegated transition stops without a successor worker
- **WHEN** a focused delegated case encounters a hard settlement blocker before reservation, rejection of the successor or uncertainty after reservation
- **THEN** the runner distinguishes the blocked predecessor from a reserved successor by exact lineage and verifies the parent handoff and held checkout without waiting for an impossible worker completion
- **AND** no fallback dispatch, native invocation or automatic release follows, and a confirmed single successor on matching settled evidence remains a separate success control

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

#### Scenario: A delegated wait fails
- **WHEN** a required transition, notice, parent action or rendered view cannot be established within its deadline
- **THEN** the sanitized report names the failed stage, applicable mode and category and preserves prior verified progress, known counts and teardown outcome
- **AND** no missing notice is classified as intentionally omitted from absence alone and further observation cannot silently turn the failure into a pass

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

#### Scenario: Interpret evidence from a decision interaction
- **WHEN** an interaction is presented, submitted, cancelled, repeated or interrupted
- **THEN** the report distinguishes rendered forms, observed human responses, scripted submissions, native approvals, cancellations, saved receipts, parent resolutions, tool result delivery, notices, resumptions and dispatches
- **AND** structured links or direct observation establish only the corresponding facts, with ambiguous counts unknown and unavailable person, rendering, model judgment or wake-up evidence reported independently
- **AND** sanitized evidence omits interaction payloads, private identifiers, questions, response text, interpretations and raw messages on every outcome

#### Scenario: Inspect the source of continuation
- **WHEN** a report summarizes a full delivery
- **THEN** it distinguishes the initial grant, explicit renewals, saved outcomes, delegated and parent transitions, actual worker launches, omitted notices, attempted sends, linked receipts, decisions, scripted responses, human answers, approvals, native invocations and release
- **AND** it preserves unknown counts, unavailable evidence, earlier failures and verification timing independently of the final result
