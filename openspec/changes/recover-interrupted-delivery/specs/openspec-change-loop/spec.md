# Spec Delta

## MODIFIED Requirements

### Requirement: Run control and recovery
The owning parent SHALL control inspection, stop and explicit resume through the trusted BB CLI on owner instruction. Loop SHALL use stock BB Workflows for execution, status, stop, history, retries, notification and terminal-run resume. New delivery authorization SHALL cover bounded recovery within scope. Resume SHALL preserve decisions, verify current inputs before reuse and prove full settlement before any resume mutation or submission.

#### Scenario: Inspect a running or paused change
- **WHEN** the owner requests status
- **THEN** the result identifies the change, phase, attempt, responsible child, latest outcome, and any blocker or pending decision

#### Scenario: Stop while work is active
- **WHEN** the owner stops a run
- **THEN** the parent requests stock workflow cancellation and reports the recorded outcome
- **AND** the workspace remains claimed until all loop-owned work is confirmed quiescent, and an unresolved archive intent continues to protect the shared main-spec root during inspection

#### Scenario: A worker or another parent attempts to control the run
- **WHEN** a worker or another parent attempts an owner-only Loop control operation
- **THEN** Loop rejects the operation and preserves the handoff and its write authority

#### Scenario: Direct stock cancellation and resume

- **WHEN** another project thread cancels the bound workflow with stock controls and independently resumes it in the same environment
- **THEN** Loop treats cancellation as an external interruption, preserves unresolved intent and exposes the observed workflow status
- **AND** the separately resumed run has no Loop write authority, even with copied arguments and cached results. Only a newly bound owner-authorized submission can continue Loop writes

#### Scenario: Reload or duplicate completion
- **WHEN** the plugin reloads with an active child, or a delayed or duplicate result arrives
- **THEN** the parent consults workflow status and evidence, and each notification of confirmed closeout refers to the same durable handoff outcome, including after loss of a delivery acknowledgement
- **AND** repeated notifications may repeat the report and issue zero additional Archive commands
- **AND** uncertain execution is surfaced before retrying a write or starting a second worker for it

#### Scenario: A writer turn is delivered again or out of order
- **WHEN** a queued, resent, or retried writer turn begins
- **THEN** it checks the scope and current inputs of the workflow assignment before editing
- **AND** uncertain earlier work requires inspection before a fresh write

#### Scenario: A writer reports while background work is active
- **WHEN** a writer reports completion and its turn settles while a known write-capable subprocess remains live or uncertain
- **THEN** the loop retains the workspace claim and waits for the work to settle before advancing or releasing ownership

#### Scenario: An idle bound worker still has work

- **GIVEN** stock reports the bound run as terminal and a worker appears idle
- **WHEN** the owner requests ordinary resume while the worker has queued delivery or retry, an interaction pending or resolving, active background work, or an unsettled foreground command
- **THEN** Loop identifies the blocking run, call, worker, and available activity details
- **AND** Loop preserves the handoff and its claims, records no scope decision or attempt reservation, and submits zero stock runs

#### Scenario: An older or replaced worker remains unsettled

- **GIVEN** the attached worker is settled and an earlier worker is attributable to the bound run or a stock predecessor, including a hidden or archived replacement
- **WHEN** the owner requests ordinary resume and the earlier worker or a process it previously reported is still live or cannot be proven settled on the pinned host
- **THEN** Loop reports the implicated run, call, worker, and available process or activity evidence, retains the claims, and makes no resume mutation or submission

#### Scenario: Ordinary resume cannot establish complete execution coverage

- **WHEN** ordinary resume encounters an incomplete, conflicting, or nonterminal stock history, uncertain worker inventory, missing call, worker or retry provenance, or missing prior writer or process evidence
- **THEN** Loop identifies the gap and the implicated run, call, or worker when known, retains the claims and saved evidence, and makes no resume mutation or submission

#### Scenario: Stock reports a failed worker whose execution is still uncertain

- **GIVEN** an attached worker's stock call is terminal and the worker reports `error/error`, even after BB archives the worker or reports that a stop completed
- **WHEN** the owner requests ordinary resume without independent proof that the worker and its work have settled
- **THEN** Loop identifies the worker and the settlement blocker, preserves the claims, and makes no resume mutation or submission
- **WHEN** the worker later appears idle and a foreground command from the failed turn still lacks settlement evidence
- **THEN** Loop reports the unmatched foreground operation and still makes no resume mutation or submission
- **AND** settlement inspection leaves worker and task control to the owner

#### Scenario: A previously failed worker later settles

- **GIVEN** complete evidence accounts for the exact bound terminal attempt, all stock resume predecessors, their calls and workers, and proves all their work and processes settled
- **WHEN** the owner explicitly requests ordinary resume and the other submission checks pass
- **THEN** the winning reservation can submit once through the eligible ordinary or direct Verify route and retains the original failed call in its ancestry
- **AND** the preserved failure remains inspectable when a later clean verification and settled native archive allow the checkout to be released and reused

#### Scenario: Resume uses status for a handoff outside ordinary submission

- **WHEN** the owner requests resume of an unbound or closed handoff or a handoff with archive intent
- **THEN** Loop uses the existing owner status or archive reconciliation path and submits zero stock runs

#### Scenario: An archived failure has no verdict

- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, with no result
- **WHEN** a unique accepted request and terminal failed turn explain the stock failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for retry clearance, resume, advancement and release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** a missing, conflicting or changing witness, an unresolved replacement worker or a possible later dispatch still blocks

#### Scenario: Recovery continues after sleep or restart

- **GIVEN** a newly admitted delivery whose parent receives no usable completion notice
- **WHEN** the plugin loads or a scheduled check runs after missed checks
- **THEN** Loop reconciles the current attempt with stock and the pinned host without waiting for a parent turn
- **AND** worker events prompt checks, missed intervals coalesce into one overdue check per handoff, and queued, running or retrying stock work gets no concurrent successor
- **AND** after settlement Loop advances a qualifying saved revision, resumes an eligible infrastructure interruption under the retry budget or reconciles archive intent using its existing proof
- **AND** an unavailable host or transport leaves a visible reason and next check, with no paid probe, workspace mutation or release

#### Scenario: Recovery authority is absent or withdrawn

- **WHEN** a preparation, older handoff without automatic delivery authority, stopped or cancelled run, inactive owner, unresolved decision, incompatible frozen selection, changed scope or non-transient failure is observed
- **THEN** Loop issues no new background delivery submission for it and reports the applicable reason and operator action
- **AND** existing accepted revision and explicit owner recovery paths remain available under their own guards
- **AND** an upgrade alone grants no new execution authority and a read never accepts a risk exception

#### Scenario: A stop competes with recovery

- **WHEN** the owner stops during a check, submission or outage, even with a peer archive hold
- **THEN** Loop persists the stop before requesting cancellation, blocks further clearance and automatic launches and reconciles outstanding cancellation when stock is reachable
- **AND** a late binding is recorded for inspection and cancellation only, and only explicit eligible owner resume can restart delivery

#### Scenario: Work stopped partway through edits

- **WHEN** an eligible infrastructure interruption leaves Revise, Apply or Repair without a reusable result
- **THEN** after full settlement Loop preserves partial edits and outstanding findings, compares the live plan, task state and implementation with the last trusted inputs and routes through fresh independent Review or required Revise and Review
- **AND** the next writer accounts for partial work before editing, with changes outside authority or uncertain effects held for inspection
- **AND** a checkbox alone never proves implementation or authorizes archive

### Requirement: Stock workflow execution

Loop SHALL submit to stock BB Workflows in the originating owner and project context. Binding and clearance SHALL require the pinned environment and exact submission identity. Each call SHALL receive phase, change, pinned paths, applicable decisions and prior findings. Workers SHALL use normal plugin context, inherited permissions and the handoff’s saved selection for each phase. Launch SHALL preserve supported payloads. Discovery SHALL prove retention and listing coverage.

#### Scenario: Workflows is available

- **WHEN** the parent hands off an eligible change
- **THEN** if stock dispatches a first worker, its assignment is Review
- **AND** when Loop verifies the acknowledgement and binds the run, the parent receives its inspectable workflow run ID and progress
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection

#### Scenario: The reservation winner receives a stock acknowledgement

- **WHEN** the trusted Loop command that reserved a start or resume receives the successful stock response to its single dispatch
- **THEN** Loop binds that run ID only to the same open unbound attempt after authoritative stock evidence verifies its exact owner, project, pinned environment, source, arguments including attempt, and predecessor
- **AND** the worker still requires an exact live match before clearance
- **AND** a run ID passed in a later status request is only a discovery hint

#### Scenario: The parent moves during start

- **GIVEN** Loop reserved an initial attempt in one environment and stock cannot enforce an expected environment at run creation
- **WHEN** the parent moves before creation and the acknowledged run belongs to the new environment
- **THEN** Loop keeps the original attempt unbound and reports the acknowledged ID and both environments as a diagnostic, with zero Loop clearance for that run
- **AND** exact replay inspects the same reservation without submitting, and eligible exact owner abandonment remains available

#### Scenario: The parent moves during resume

- **WHEN** the trusted dispatch receives authoritative evidence that stock rejected the exact resume before creating a run because the parent's environment differs from the predecessor's
- **THEN** Loop restores the predecessor binding, attempt and evidence only against the unchanged open unbound resume reservation, preserves the checkout and any archive hold, and reports the rejection without resubmitting
- **AND** a later explicit resume from the pinned environment can go through normal eligibility checks
- **WHEN** the rejection is lost or the response cannot prove that stock created no run
- **THEN** Loop keeps that resume unbound on the inspection path with no restoration, abandonment or resubmission

#### Scenario: An accepted payload exceeds process argument limits

- **WHEN** a resume carries supported quote-heavy saved evidence or owner answers large enough to exceed a process argument limit
- **THEN** the trusted reserving invocation submits the exact source, arguments and optional predecessor through a transport that preserves supported sizes across platforms
- **AND** if the invocation verifies the response to its single dispatch, it binds the returned ID only to the same open unbound attempt

#### Scenario: Workflows is unavailable

- **WHEN** the stock workflow entry point cannot validate or start the supplied source
- **THEN** the parent receives the failure before any phase edits the workspace

#### Scenario: Concurrent preparation and a lost launch acknowledgement

- **WHEN** two parent invocations prepare the same handoff and the stock launch acknowledgement to the winning invocation is lost
- **THEN** only that invocation submits to Workflows, and the duplicate inspects the pending handoff
- **AND** the first worker waits for the unique matching stock run to be bound and for its own BB thread to match that run's live call before editing
- **AND** binding requires sufficient stock history coverage and exact owner, project, environment, source, arguments including attempt, and predecessor identity. A run hint does not replace coverage or uniqueness
- **AND** missing, ambiguous, expired or delayed evidence leaves the handoff pending with zero further submissions or automatic release

#### Scenario: A surviving match lacks retention coverage

- **GIVEN** stock no longer proves that every run from the reservation through discovery would still be retained, and one exact match survives after another exact match expires
- **WHEN** Loop sees the surviving match on a list below its limit or on a full list whose oldest surviving row precedes the reservation, with or without a hint for the surviving run
- **THEN** the handoff remains pending with an explicit retention coverage blocker and no binding, further submission or automatic release occurs

#### Scenario: A clock correction hides a pruning sweep

- **GIVEN** stock prunes a matching terminal run during a wall-clock advance, the clock is corrected, and a second matching run appears within the apparent minimum retention age of the reservation
- **WHEN** the public stock evidence cannot establish continuous retention coverage from the reservation through discovery, including across clock changes or server restarts
- **THEN** Loop reports the retention coverage blocker, keeps the handoff pending, and performs zero binds, further submissions or automatic releases even if the surviving run is the only listed match

#### Scenario: A clock rollback backdates a run without pruning

- **GIVEN** stock independently proves retention, an exact run accepted after reservation is timestamped before it during a wall-clock rollback, and a second exact run appears after clock correction
- **WHEN** a complete list includes both runs
- **THEN** discovery remains pending for ambiguity after checking both identities
- **WHEN** a truncated list omits the backdated run and stock cannot exclude an omitted match
- **THEN** discovery remains pending with a listing coverage blocker, even when the oldest visible timestamp predates the reservation
- **AND** neither result permits binding, further submission or automatic release

#### Scenario: Discovery evaluates a covered stock list

- **GIVEN** stock independently proves retention
- **WHEN** stock supplies a complete untruncated list
- **THEN** Loop checks every identity-eligible row regardless of creation timestamp
- **WHEN** stock supplies a truncated list
- **THEN** Loop can use it only if stock proves no omitted row can match, including across clock changes

#### Scenario: A parent uses a different model or provider

- **WHEN** an eligible parent hands off a change with no phase overrides and stock accepts the full inherited selection explicitly in the pinned environment
- **THEN** live Review, Revise, Apply, Verify and Archive calls use the effective provider, model and reasoning level stock BB would inherit from the starting thread in the pinned environment at handoff, including repair and retry calls
- **AND** the parent keeps its own selection and BB applies the inherited effective permission policy to workers
- **AND** Loop prepares each required skill from sources available to that phase’s worker provider

#### Scenario: BB normalizes the starting thread’s reasoning level

- **GIVEN** stock BB resolves an omitted selection to the model’s default reasoning level because the starting thread’s requested level is unsupported
- **AND** stock accepts the resulting full explicit selection in the pinned environment
- **WHEN** an eligible parent hands off a change with an inherited phase
- **THEN** Loop freezes the resolved reasoning level for that phase and uses it on dispatch and later attempts

#### Scenario: BB accepts the exact default for known empty reasoning support

- **GIVEN** the selected model has known reasoning discovery and advertises no reasoning levels
- **WHEN** an inherited phase resolves to the model’s exact default and stock accepts the full explicit selection in the pinned environment
- **THEN** Loop freezes and dispatches that selection

#### Scenario: An inherited ACP reasoning level can only be used implicitly

- **GIVEN** a new handoff has inherited phases using an ACP model with unknown reasoning discovery and no advertised reasoning levels
- **WHEN** stock resolves implicit inheritance to the catalog default and rejects the same level in the full explicit selection
- **THEN** Loop identifies every affected phase and reports that BB could not verify its reasoning level for explicit dispatch
- **AND** the diagnostic explains how to retry when BB can verify the selection or choose a supported override for each affected phase
- **AND** Loop creates no reservation or stock submission

#### Scenario: The selected model is unavailable

- **WHEN** the execution environment rejects an applicable provider, model or reasoning level during start or owner-authorized resume
- **THEN** the parent receives the affected phase, selection and reason before Loop reserves an attempt or dispatches a worker, and any predecessor remains bound
- **WHEN** the catalog changes after validation and rejects the selection at dispatch
- **THEN** stock Workflows records the rejected phase and selection error on the failed run in stock history
- **AND** stock Workflows creates no call record or worker for the rejected dispatch

#### Scenario: The current inherited permission mode is incompatible on resume

- **GIVEN** a bound handoff has a frozen inherited provider for a phase the attempt can dispatch
- **WHEN** the owner requests resume after changing the parent provider or permission mode and the mode stock would inherit for the new run is unsupported by that worker provider
- **THEN** Loop reports the phase, selection and incompatible mode before any new reservation or submission and retains the predecessor binding

#### Scenario: An owner resumes a bound handoff with an archive intent

- **WHEN** the owning parent requests resume for a bound handoff with an existing archive intent
- **THEN** Loop reconciles through owner status under the existing closeout proof requirements with no phase skill selection, zero new stock runs and zero new native archive invocations
- **AND** that rule applies when settlement is blocked, when status confirms the archive and when status reports inspection
- **AND** an Archive worker already assigned to the intent remains observe-only

#### Scenario: A crash separates reservation from launch

- **WHEN** Loop recovers a reservation proven never to have entered dispatch
- **THEN** it retains the exact predecessor and checkpoint and can complete that reserved launch once after revalidating authority, inputs and any predecessor
- **AND** if dispatch may have begun, absence from a recent run list or elapsed time never authorizes another launch or restoration of the predecessor

#### Scenario: The run ID was acknowledged but validation was interrupted

- **WHEN** Loop has durably saved the original launch acknowledgement for the same attempt and can read matching authoritative stock history
- **THEN** it completes binding under the original identity checks without another launch
- **AND** an untrusted ID hint, conflicting evidence or a stale acknowledgement confers no clearance

#### Scenario: An uncertain resume survives reload

- **WHEN** no authoritative response or exact matching terminal notice establishes the outcome of an in-flight resume
- **THEN** Loop retains the predecessor, quarantines the attempt with the missing evidence and a recheck action, and refuses resubmission, abandonment and clearance
- **AND** an exact matching terminal notice can reconcile the same reservation once, subject to owner stop and quarantine

#### Scenario: Multiple recovery triggers see a completed attempt

- **WHEN** the schedule, a worker event, completion replay and manual resume overlap
- **THEN** at most one successor is reserved and dispatched for that transition, and a delayed trigger cannot advance a newer run or overwrite its evidence

### Requirement: Interrupted native archive

After an uncertain closeout Loop SHALL inspect recorded evidence and disk before any further write. It SHALL recognize a proven completed archive and leave ambiguous, partial or conflicting files in place for owner inspection.

#### Scenario: Successful command response is lost

- **WHEN** the prior invocation and earlier writers have settled, the active path is absent, and the expected archive, main-spec result and verified implementation match a fresh disk observation
- **THEN** Loop reports success from that evidence with zero additional Archive invocations, even when workflow replay schedules a fresh call

#### Scenario: A partial or conflicting result remains

- **WHEN** only some main-spec changes are present, both active and archive paths exist, a path or digest disagrees outside the allowed Purpose-spacing variation, or earlier execution cannot be established
- **THEN** Loop reports the change, concrete active, archive and affected spec paths, the last known action and discrepancies for owner inspection
- **AND** recovery performs zero writes to those paths and zero further Archive invocations

#### Scenario: A second handoff uses the partially written store

- **WHEN** an interrupted closeout leaves partial or uncertain effects and another handoff targets the same physical main-spec root after stop, process settlement or reload
- **THEN** the unresolved intent prevents that handoff from accepting the partial baseline or writing main specs or an archive there
- **AND** the hold survives until confirmed archive or exact inspected owner resolution and the checkout release settlement requirements are met

#### Scenario: Archive has provably not started

- **WHEN** workflow evidence proves no live invocation was issued, inputs still match Verify, the destination is free and the same handoff is authorized
- **THEN** the live Archive call can proceed after rechecking the task and verification gates

#### Scenario: Delivery ends at archive

- **WHEN** native closeout is confirmed
- **THEN** Loop reports the result to the parent and leaves repository publication and plugin installation to the owner

#### Scenario: Sleep changed the archive date

- **WHEN** a live Archive assignment reaches its gate on a different date before any authorization or live invocation
- **THEN** Loop can refresh the dated assessment only after repeating all destination, task, input, identity and verification checks
- **AND** once intent is recorded Loop never retargets it or invokes Archive again

#### Scenario: History expires with a protected archive

- **GIVEN** an existing owner, a saved intent and a definitive unknown run in the handoff's stock history
- **WHEN** the owning parent requests inspection
- **THEN** Loop applies full history checks to each reachable run and the history-free proof to the missing portion, including current worker, terminal, process and detached-process checks
- **AND** only complete native proof, verification evidence and fresh matching disk observation permit confirmation, with settlement rechecked before release
- **AND** a stable discrepancy can be closed only by exact inspected owner resolution after renewed settlement and matching re-observation, without claiming verified delivery
- **AND** timeout, missing mandatory proof, deleted owner, conflicting identity or uncertain activity retains the holds and exposes a specific blocker, without another archive invocation

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

#### Scenario: A handoff is quarantined

- **WHEN** dispatch remains ambiguous after reconciliation, execution evidence conflicts or essential evidence is irretrievable
- **THEN** Loop withholds further clearance and automatic submissions, names the unresolved evidence and preserves the handoff, checkout, change and any archive hold across restart
- **AND** the same parent can prepare or start one unrelated delivery only on a proven independent checkout, change directory and physical planning root
- **AND** aliasing, overlap or unknown identity denies the new admission, and an exact replay still identifies the original handoff

#### Scenario: The parent has multiple open records

- **WHEN** the parent requests status without an identifier and multiple records are open
- **THEN** Loop identifies each record and its state without selecting an arbitrary recovery target
- **AND** controls require the exact target, rechecking cannot itself submit, and explicit resume of a quarantined handoff requires restored proof and no competing active delivery

### Requirement: Parent returns after a bound workflow launch

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. On completion the parent SHALL advance or recognize an already advanced eligible revision and report its successor. Other terminal runs and unproven bindings use existing status and recovery paths.

#### Scenario: An active run is bound

- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent promptly reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the receipt says that BB will wake the originating thread when the workflow finishes and that the parent will report archive confirmation and checkout release or the blocker shown by Loop
- **AND** the parent surfaces the stock preview for that run when available
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while Workflows continues independently

#### Scenario: The owner requests monitoring or status

- **WHEN** the owner explicitly requests ongoing updates in chat while the run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the existing stock status and bounded history interfaces
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome

- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent issues the launch receipt and goes idle while Workflows continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** when BB delivers the matching completion notice, the parent advances any eligible accepted revision using the completed run ID and yields again after a successor launch, or reports the archive and checkout outcome or concrete blocker

#### Scenario: The bound run is already terminal

- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: Submission is still unproven

- **WHEN** start or owner-authorized resume leaves the submission pending, including after a lost acknowledgement
- **THEN** the parent inspects the same handoff using existing recovery and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run

#### Scenario: An automatic successor overtakes the notice

- **WHEN** a completion arrives after Loop has already recovered that attempt
- **THEN** the parent reports the saved successor or final disposition, keeps original failures attributable and makes no additional launch
- **AND** the receipt for new deliveries explains automatic recovery, its bound and the owner's stop control

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume or eligible automatic recovery to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

#### Scenario: An interrupted Verify qualifies for direct entry

- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock attempt ended in a failed live Verify before Loop accepted a verdict for that call
- **AND** stock's preceding successful live Apply matches Loop's accepted `done` by attempt, call, worker, exact result, and full snapshot fingerprint
- **AND** the current full snapshot matches the checkpoint, the workspace and change directory match their pinned identities, and the same owner answers are in force with no outstanding decision, revision, or Review finding
- **WHEN** the owner requests ordinary resume or resume with `--verify-only` and the full settlement proof passes
- **THEN** the winning reservation submits one new stock attempt with the bound run as predecessor and a fresh live Verify as its first call
- **AND** if the current attempt itself started at Verify, Loop can use the same accepted Apply only when the intervening attempts form a proven chain of direct Verify entries for that checkpoint with no intervening accepted Verify or Apply

#### Scenario: The settled handoff is ineligible for direct Verify

- **WHEN** the settlement proof passes but the checkpoint, inputs, identity, answers, or prior Verify disposition do not qualify for direct entry
- **THEN** ordinary resume follows its existing routing, including independent Review and Apply for an existing implementation where allowed and required owner decision or revision gates
- **AND** an explicit `--verify-only` request reports the mismatch and preserves the handoff, accepted evidence, and claims with zero new reservations or submissions

#### Scenario: The first Verify requests clearance

- **WHEN** the live child of a bound direct Verify attempt requests its first clearance
- **THEN** Loop revalidates the exact failed predecessor, stock Apply against Loop's accepted result, the current full snapshot and pinned identity, and the same owner answers
- **AND** conflicting or missing evidence blocks clearance and Archive, preserves the claims, and starts no other route from the worker call
- **AND** checkpoint revalidation applies only to that first clearance; later calls in the attempt (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks, which use the canonical equivalence rather than byte-equality

#### Scenario: A failed Verify retry keeps direct entry

- **GIVEN** an attempt ran Apply, then a live Verify that failed, then that Verify's automatic retry, which also failed
- **WHEN** Loop evaluates direct Verify eligibility and status builds the recovery action
- **THEN** the attempt still qualifies from the same accepted Apply, status offers the `--verify-only` action, and resume submits a direct Verify
- **AND** a direct Verify attempt whose Verify failed and was retried can itself be followed by another direct Verify from that Apply

#### Scenario: A direct Verify repairs in the same attempt

- **WHEN** a direct Verify attempt accepts findings and takes the repair route
- **THEN** the attempt resolves the Apply skill and phase-model selections the repair needs, and Loop clears the repair Apply and the re-Verify as the phase sequence Verify, Apply, Verify and then Archive, including a Verify retry
- **AND** Loop's resume-ancestry and settlement checks accept such a run, including after a reload

#### Scenario: Fresh Verify returns a verdict

- **WHEN** direct Verify checks the candidate
- **THEN** the fresh independent worker receives the outstanding accepted Verify findings and repair evidence
- **AND** an accepted findings verdict takes the existing repair route in the same attempt: a repair call receives the findings and a fresh independent Verify checks the repaired candidate, under the existing round and progress limits
- **AND** the attempt stops and reports its outcome when those limits are reached, when a repair or Verify block is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision, or it is the block of a retry call), or when a call's automatic retry fails or is denied clearance, with no Archive on that attempt
- **AND** a repair block that requests a plan revision stops a direct Verify attempt, which has no Revise or Review calls, even when Loop recorded it as an automatic revision; Loop records no owner decision, and the next ordinary resume routes the revision through entry `revise` with no owner decision, then Review, Apply and Verify
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the other supported entries and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

#### Scenario: Both archived Verify workers failed during an outage

- **GIVEN** a matching Apply checkpoint, two archived Verify provider failures without a verdict, matching declines of further retries, complete command exits in the first worker and no commands in the second
- **WHEN** the shared proof passes and an authorized recovery is due
- **THEN** Loop starts one fresh independent Verify from Apply without repeating Review or Apply first, contacting the former workers or discarding their failures
- **AND** the same proof supports explicit resume of a handoff created before automatic recovery
- **AND** changed inputs, answers or identity invalidate direct entry and require the applicable review or inspection route

### Requirement: Owner-visible recovery action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the strict recovery action supported by current evidence or the blocker that prevents it. Assessing recovery SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

#### Scenario: Proven settlement and matching Apply

- **WHEN** the owner requests status and the shared settlement proof and strict Verify-only checkpoint checks pass
- **THEN** status identifies the matching accepted Apply and shows `bb openspec-loop resume <handoff> --verify-only --json` with the actual handoff ID
- **AND** the checkout remains held and status distinguishes an eligible scheduled recovery from a required owner action

#### Scenario: One missing exit requires the owner's decision

- **WHEN** one exact interrupted local command in the bound failed Verify meets the existing exception criteria and every other settlement and strict checkpoint check passes
- **THEN** status identifies the failed run, call, archived worker, pinned host, command ID, command line, cwd, linked stopped task and execution family
- **AND** it says termination of the full process family and the end of write activity remain unproven
- **AND** it shows the existing Verify-only command with the actual handoff, failed-run and command IDs and an empty `--risk-acceptance ''` value, with instructions for the owner to supply their own rationale
- **AND** running the displayed template unchanged is rejected without recording an audit or submitting work
- **AND** the original missing exit and stock errors remain visible, with no acceptance recorded

#### Scenario: Another blocker takes precedence

- **WHEN** a known writer or retry remains, evidence is incomplete or ambiguous, or the accepted checkpoint no longer matches
- **THEN** status reports the relevant blocker and withholds both strict recovery actions
- **AND** a known writer retains its available run, call, worker and task or process details so the owner can settle it and recheck
- **AND** a settled input mismatch directs the owner to the applicable ordinary resume or decision path

#### Scenario: Known writer and unavailable exception witness

- **WHEN** a known writer remains and the interrupted command witness is absent or ambiguous
- **THEN** status identifies the implicated run, call, worker and available task, terminal session or process details even if ordinary settlement stops at a worker state error
- **AND** status withholds both strict recovery actions

#### Scenario: Inspection preserves the decision boundary

- **WHEN** the owner inspects an eligible handoff repeatedly with unchanged evidence
- **THEN** status reports the same action and leaves the attempt, claims, recorded exception and submission count unchanged
- **AND** any later resume checks the evidence again and requires the owner's explicit text for a new exception

#### Scenario: Durable handoff evidence changes during inspection

- **WHEN** the durable handoff evidence changes during assessment, including closure, intent, decisions or audit, while the bound run and attempt remain the same
- **THEN** status withholds the recovery advice computed from the earlier evidence and shows recovery advice only if a fresh assessment supports it

### Requirement: Automatic retry of a failed worker call
For a failed or refused Review, Revise, Apply, Repair or Verify call, Loop SHALL allow one fresh retry per round after writer settlement unless deferred for infrastructure recovery. A retry following a saved revision or accepted single-phase result SHALL receive no further write clearance for that result. A failed retry SHALL stop the attempt. Eligible infrastructure recovery SHALL use a separate bounded successor. Archive and reconcile Inspect SHALL have no automatic retry.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends failed, including a provider refusal, and Loop proves the failed worker settled
- **THEN** unless deferred for infrastructure recovery, a fresh worker receives the same assignment, the same prior evidence and the failure's stock error
- **AND** Loop records the retry or deferral in status

#### Scenario: The failed worker is still settling
- **WHEN** the retry worker requests clearance while the failed worker is not yet proven settled and less than 10 minutes have passed since the failed call ended in stock
- **THEN** clearance is pending, the retry worker waits read-only and requests clearance again, and no write starts until settlement is proven

#### Scenario: The failed worker cannot be proven settled
- **WHEN** the failed worker's settlement is not proven 10 minutes after the failed call ended in stock
- **THEN** clearance is denied, no fresh worker starts and the attempt stops with the settlement blocker and the failure

#### Scenario: Archive and Inspect are not retried
- **WHEN** an Archive or reconcile Inspect call fails
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt ends and reports both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call

#### Scenario: A transport failure warrants backoff

- **WHEN** a new delivery has a proven temporary network, host, rate-limit or infrastructure timeout failure during Review, Revise, Apply, Repair or Verify
- **THEN** Loop defers its own fresh retry when the failure is identifiable at dispatch time and waits for stock and provider retry paths to finish
- **AND** after terminal settlement Loop allows at most three automatic infrastructure successor submissions per handoff, waiting at least one, five and thirty minutes respectively after each failure and respecting a longer provider delay
- **AND** reload, repeated notices, manual resume and progress do not replenish this automatic budget, and no outage consumes a finding round or revision allowance by itself
- **AND** exhaustion requests owner action while preserving explicit resume, the accepted evidence and the original failures

#### Scenario: A delay expires while the laptop sleeps

- **WHEN** more than ten minutes or a stock run deadline has passed
- **THEN** Loop retains the existing clearance deadline and rechecks actual activity before taking any recovery action
- **AND** mere age, ambiguous errors, authentication refusals, owner cancellation and code failures never qualify as transient infrastructure evidence

### Requirement: Automatic recovery steps in status
Loop SHALL record each automatic retry and re-route with its kind, reason, time and available run, call and worker identifiers, and show the record in status. The parent SHALL report these steps as progress and SHALL NOT ask the owner to act on them.

#### Scenario: Loop retried a worker on its own
- **WHEN** Loop started a fresh worker after a failed call or a first block, or routed direct Verify findings to repair
- **THEN** status lists the step with its kind, reason, run, call, worker and time
- **AND** the parent's next report mentions it as progress, with no owner question

#### Scenario: A replacement fails before clearance

- **WHEN** stock records a retry dispatch but the worker never obtains clearance
- **THEN** Loop reports that dispatch once with its failure and distinguishes dispatched, cleared and completed work, including after reload
- **AND** status distinguishes provider retries, stock replacements, Loop retries and recovery successors without charging one dispatch twice

#### Scenario: Delivery is interrupted

- **WHEN** an owner inspects an open handoff
- **THEN** status reports the recovery state, cause, last trusted checkpoint, automatic budget used and remaining, next check or required action and protected resources separately from stock status, disposition and checkout release
- **AND** a missing observation is identified as unavailable and never reported as a successful check

### Requirement: Owner closeout card

Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held. Loop SHALL hide the card when the thread owns none.

#### Scenario: An owner decision is pending

- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer and was not pre-answered automatically
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as waiting for an owner decision and shows the decision's question

#### Scenario: Hold reasons follow a fixed precedence

- **GIVEN** an open handoff matches more than one hold reason
- **WHEN** the card lists it
- **THEN** it shows the first reason that applies, in this order:
  1. a pending owner decision;
  2. archive confirmed while the checkout is still held for writer settlement;
  3. inspection required, with the first recorded difference;
  4. an archive hold;
  5. a submission not yet proven bound to a stock run;
  6. stopped by the owner;
  7. the checkout held for delivery

#### Scenario: An automatic plan revision is not shown as an owner decision

- **GIVEN** the only recorded decision on an open handoff is an automatic plan revision
- **WHEN** the card lists that handoff
- **THEN** it does not show the handoff as waiting for an owner decision

#### Scenario: A preparation holds the checkout

- **GIVEN** the parent owns an active preparation that is neither released nor promoted to a handoff
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as held for plan preparation

#### Scenario: Nothing is open

- **GIVEN** every handoff the parent owns is closed, including archived, owner-resolved, owner-closed and stale-released handoffs, and it owns no active preparation
- **WHEN** the parent thread's composer is shown
- **THEN** Loop shows no card

#### Scenario: Recovery continues without a parent turn

- **WHEN** a saved recovery state changes
- **THEN** the owner's read-only card refreshes and shows waiting, scheduled recovery, owner intervention or quarantine with the cause, checkpoint and next check or action when available
- **AND** this detail is extra information shown under the card's single hold reason and never adds or reorders a reason
- **AND** a quarantined, scheduled or intervention-needing handoff shows the first reason in the fixed precedence that applies, so a quarantine for an ambiguous dispatch shows reason 5 and one that needs inspection shows reason 3
- **AND** the card requires no stock or host call and the detail vanishes on closure

### Requirement: Completion-driven revision recovery

After accepting an automatic Apply revision, Loop SHALL let the owning parent or the server coordinator advance the bound stock run using its saved decision once writers settle, through one transition keyed by the completed run. Each subsequent revision phase SHALL have its own stock run. Replays, or a parent and the coordinator together, SHALL produce at most one successor per run. Earlier-protocol handoffs SHALL retain their inspection and recovery paths.

#### Scenario: An accepted revision loses its stock response
- **WHEN** Apply records a revision within the automatic limit, its final stock response is lost, and the owning parent receives completion or the coordinator observes the completed run
- **THEN** after confirming settlement Loop sends the saved revision to one Revise worker, then an independent Review worker
- **AND** a within-scope revision returns to Apply and independent Verify, reaches one verified native archive and releases the checkout without a human message or approval

#### Scenario: Notices overlap or the submission acknowledgement is lost
- **WHEN** early, simultaneous or repeated notices identify the same completed run, including after the parent's first submission loses its acknowledgement
- **THEN** the outstanding reservation is reused and can bind only to matching stock evidence, with no second dispatch and no advancement of an unrelated or later run

#### Scenario: BB archives the writer in error after it records the revision
- **WHEN** stock reports a failed Apply call and BB archives its worker in error after Loop saved the accepted revision
- **THEN** Loop can use the matching accepted result, terminal failed turn and complete settlement evidence to advance
- **AND** an unresolved foreground operation, outstanding task, pending interaction or unverified process keeps the checkout held

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** a new single-phase Review, Revise, Apply or Verify worker submits a verdict and Loop accepts it
- **THEN** the worker may return Loop's compact acknowledgement to stock and the coordinator resolves it to the full saved verdict for that exact handoff, run, attempt, phase, call and worker
- **AND** an acknowledgement without a matching committed result grants no clearance, a changed full verdict must still pass canonical equivalence, and all checks from a clean Verify reach archive
- **AND** earlier full-verdict transports, blocked workers without a saved result, retry limits and Archive observations retain their existing handling

#### Scenario: A worker must return only the issued receipt
- **WHEN** Loop accepts a result on an acknowledgement-based step, including an accepted retryable block
- **THEN** the stock result requires one opaque receipt encoding the bound acceptance and retry decision; an omitted or altered receipt cannot advance the handoff

#### Scenario: The revision would drop an acceptance criterion
- **WHEN** independent Review judges an automatic revision beyond the agreed scope
- **THEN** Loop records one unanswered decision and no implementation proceeds
- **AND** one owner answer permits Revise and fresh independent Review before Apply continues, even when the completion is replayed

#### Scenario: Writers cannot yet be proven settled
- **WHEN** a completion arrives before settlement or a required observation is unavailable
- **THEN** the checkout stays held and no successor starts until settlement is proven
- **AND** if bounded observation ends with the blocker still present, the blocker appears in status and on the owner's closeout card, and the parent reports the affected run and blocker for inspection whenever it next acts

#### Scenario: The owner stops the run
- **WHEN** the owner has stopped an attempt or stock has cancelled it
- **THEN** its completion cannot start a successor automatically

#### Scenario: The coordinator advances without a parent completion
- **WHEN** an accepted revision's run has completed, writers are proven settled and no parent has handled the completion, including after sleep or restart
- **THEN** the server coordinator advances the saved revision with the same transition, keyed by the completed run, and records at most one successor
- **AND** a parent completion that arrives later recognizes the saved successor and starts nothing more
- **AND** a blocker found during background observation is recorded and shown in status and on the card with no parent report required

### Requirement: Release of stale claims at start

When another open handoff's claim refuses a start or preparation, Loop SHALL first check whether that blocker is stale. A blocker is stale only when Workflows reports a run in its resume chain as unknown in the handoff's project, or when its owning parent thread has been deleted. No quarantined handoff is stale. Loop SHALL release a stale blocker only when the history-free settlement proof passes, and SHALL then continue the request. No other operation SHALL release another parent's handoff.

#### Scenario: The blocker's run expired from Workflows

- **GIVEN** an open handoff claims a checkout, its bound run finished, and Workflows has since deleted that run
- **WHEN** another parent starts a change in that checkout and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released`, releases its claims, and the start proceeds under its usual checks

#### Scenario: The blocker's owner was deleted

- **GIVEN** an open handoff whose owning parent thread has been deleted, so that every worker it owned is deleted or settled; its runs may still exist
- **WHEN** any parent starts a change that the handoff's claim refuses and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released` and the start proceeds

#### Scenario: The caller's own handoff is stale

- **GIVEN** the starting parent's own open handoff has a run that Workflows reports as unknown
- **WHEN** that parent starts a different change and the history-free settlement proof passes
- **THEN** Loop releases its earlier handoff as `stale-released` and the new start proceeds

#### Scenario: A blocker with an archived owner is not stale

- **GIVEN** an open handoff whose owning parent is archived and whose runs Workflows still reports
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop refuses the start, keeps the claim, and tells the caller to unarchive that parent and close or resume the handoff there

#### Scenario: A stale blocker cannot be proven settled

- **WHEN** a blocker is stale but the history-free settlement proof fails
- **THEN** Loop refuses the start, names the blocking worker, terminal, process or coverage gap, and keeps the blocker and its claims unchanged

#### Scenario: A stale blocker has an archive intent

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

#### Scenario: A blocker is quarantined

- **GIVEN** a quarantined handoff, such as an ambiguous dispatch, whose predecessor run Workflows now reports as unknown or whose owning parent thread was deleted
- **WHEN** any parent, including the owner starting a different change, starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and directs the caller to the quarantine inspection route or the explicit resume of that handoff
- **AND** the history-free settlement proof is not consulted to release it, because it does not cover a possibly created unbound run

#### Scenario: Only a definite unknown-run answer makes a run stale

- **WHEN** reading a run's stock history fails for any reason other than Workflows reporting that run as unknown, such as a timeout or an unavailable server
- **THEN** Loop treats the blocker as not stale and refuses the start with the ordinary conflict

#### Scenario: The blocker changes while the proof runs

- **WHEN** the blocker is resumed, bound, closed or given an archive intent after the proof starts and before the release commits
- **THEN** the release fails, the blocker keeps its newer state, and the start reports the current conflict

#### Scenario: Several stale blockers

- **WHEN** releasing one stale blocker reveals another stale blocker for the same start
- **THEN** Loop applies the same rule to each blocker in turn and stops at the first one it cannot release
