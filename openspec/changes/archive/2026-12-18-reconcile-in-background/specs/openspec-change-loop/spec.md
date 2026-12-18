## MODIFIED Requirements

### Requirement: Run control and recovery
The owner SHALL be able to inspect, stop, and explicitly resume their run through the trusted BB CLI in the parent thread. The parent skill SHALL invoke mutating controls on the owner's instruction. Loop SHALL use stock BB Workflows for execution, status, stop, history, retries, completion notification and terminal-run resume. Recovery SHALL preserve decisions and verify current inputs before relying on cached results. Ordinary resume SHALL prove full settlement before mutating or submitting.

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

- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, with no stock result and no saved continuation acceptance
- **WHEN** a unique accepted request and terminal failed turn explain the stock failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for retry clearance, explicit owner resume and checkout release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** a missing, conflicting or changing witness, an unresolved earlier or replacement worker or a possible later dispatch still blocks

#### Scenario: Recovery continues after sleep or restart
- **GIVEN** a delivery with a pinned recovery policy whose parent receives no usable completion notice
- **WHEN** the plugin loads, a scheduled check runs after missed checks or a worker or parent lifecycle event arrives
- **THEN** Loop reconciles the current attempt with stock and the pinned host without waiting for a parent turn, through the same advance and status paths the parent uses
- **AND** missed intervals coalesce into one pass, overlapping triggers share one pass, and queued, running or retrying stock work gets no concurrent successor
- **AND** after settlement Loop advances a qualifying saved revision, starts a due infrastructure recovery under the retry budget or reconciles archive intent using its existing proof
- **AND** an unavailable host, stock read or transport, or an operation that exceeds its bounded time, leaves a visible reason and next check, keeps all claims, and makes no paid probe, workspace mutation or release

#### Scenario: Recovery authority is absent or withdrawn
- **WHEN** a preparation, a handoff without the pinned recovery policy, a stopped or cancelled run, an archived, deleted or unverifiable owning parent, an unresolved decision, an incompatible frozen selection, changed scope or a non-transient failure is observed in the background
- **THEN** Loop issues no background delivery submission for it, and status keeps naming the applicable owner action
- **AND** existing accepted revision and explicit owner recovery paths remain available under their own guards
- **AND** an upgrade alone grants no new execution authority and a read never accepts a risk exception

#### Scenario: A stop competes with recovery
- **WHEN** the owner stops during a check, submission or outage, even with a peer archive hold
- **THEN** Loop persists the stop before requesting cancellation, blocks further clearance and automatic launches and reconciles outstanding cancellation when stock is reachable
- **AND** a late binding is recorded for inspection and cancellation only, and only explicit eligible owner resume can restart delivery
- **AND** a cancellation that fails or cannot reach stock leaves the stop in force, is recorded with its error and the command that retries it, and is cleared once stock shows the run cancelled or terminal
- **AND** a cancellation request is recorded as pending under a bounded claim before it is sent and as acknowledged only when stock answers, so a request interrupted by a crash, hang or reload is rechecked against stock after its claim expires and re-sent only for the same still-running run of the stopped handoff, concurrent checks send it at most once, an acknowledged request is not resent, and a late response cannot overwrite newer state
- **AND** the claim and clear transactions recheck the stopped state, the target run and attempt and the cancellation record observed before the stock read, so a delayed stale read never re-sends a cancellation to an earlier run, replaces a newer run's cancellation or deletes it
- **AND** status reports the cancellation as pending or acknowledged and offers the retry command only while the request is pending without an active claim

#### Scenario: Work stopped partway through edits

- **WHEN** an interrupted Review, Revise, Apply or Repair leaves no reusable result and the owner resumes after full settlement
- **THEN** Loop preserves partial edits and outstanding findings, compares the live plan, task state and implementation with the last trusted inputs and routes through fresh independent Review or required Revise and Review
- **AND** the next writer accounts for partial work before editing, with changes outside authority or uncertain effects held as an owner decision
- **AND** a checkbox alone never proves implementation or authorizes archive
- **AND** a result saved before stock lost its reply is reused only through the exact accepted-result protocol, and otherwise a fresh independent assessment runs

#### Scenario: Reassessment is interrupted again

- **GIVEN** an Apply that checked a box and partially edited the implementation, then failed without a verdict
- **WHEN** its retry or the fresh Review is also interrupted before a reusable result and the owner resumes again after a reload
- **THEN** the resumed attempt keeps the original interruption, the inputs last trusted before the first untrusted write and the outstanding findings, and the next writer still inspects the existing diff first
- **AND** the newly checked box is not treated as proof, and a fresh independent Verify remains required before archive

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

#### Scenario: A live reserver holds a reservation

- **GIVEN** a `reserved` record whose reserving invocation's lease is unexpired
- **WHEN** a duplicate start, an exact alias replay, advance or resume runs
- **THEN** only the reserving invocation dispatches, and the others inspect the pending handoff with zero submissions and no revalidation

#### Scenario: A crash separates reservation from launch

- **GIVEN** a `reserved` record whose reserving invocation's lease has expired and which is proven never to have entered dispatch
- **WHEN** the owner resumes, using the same form as the reservation's reason, where `--verify-only` completes only a verify-only reservation and ordinary resume only a non-verify-only one
- **THEN** Loop revalidates the owner, inputs and any predecessor, and completes that launch exactly once with the retained predecessor and checkpoint
- **AND** a failed revalidation or a mismatched resume form leaves the reservation held for the owner
- **AND** a start replay or advance only inspects and never completes an expired reservation
- **AND** if dispatch may have begun, absence from a recent run list or elapsed time never authorizes another launch or restoration of the predecessor, and the reservation stays held for the owner

#### Scenario: The run ID was acknowledged but validation was interrupted

- **WHEN** Loop has durably saved the original launch acknowledgement for the same attempt and can read matching authoritative stock history
- **THEN** it completes binding under the original identity checks without another launch
- **AND** an untrusted ID hint, conflicting evidence or a stale acknowledgement confers no clearance
- **AND** an exact completion notice for a `dispatching` reservation still binds it through the same bind step without resubmitting

#### Scenario: An uncertain resume survives reload

- **WHEN** no authoritative response or exact matching terminal notice establishes the outcome of an in-flight resume
- **THEN** Loop retains the predecessor, holds the attempt with the missing evidence and a recheck action, and refuses resubmission, abandonment and clearance
- **AND** an exact matching terminal notice can reconcile the same reservation once, subject to an owner stop

#### Scenario: Multiple triggers see a completed attempt

- **WHEN** completion replay, a repeated advance, a manual resume, the background schedule and a lifecycle event overlap
- **THEN** at most one successor is reserved and dispatched for that transition, and a delayed trigger cannot advance a newer run or overwrite its evidence

#### Scenario: A never-dispatched reservation meets unsettled predecessor work

- **GIVEN** an expired `reserved` record of an ordinary resume, Verify-only resume or advance, with a retained predecessor
- **WHEN** the owner resumes to complete it and the shared settlement proof for the predecessor's run, calls, workers and processes fails, for example on a queued retry
- **THEN** Loop reports the blocker, leaves the reservation unchanged and submits zero stock runs
- **WHEN** the blocker clears and the other revalidation gates pass
- **THEN** the same reservation dispatches exactly once

### Requirement: Completion-driven revision recovery

After accepting an automatic Apply revision, Loop SHALL let the owning parent or the server coordinator advance the bound stock run using its saved decision once writers settle. Each subsequent revision phase SHALL have its own stock run. Replays and overlapping triggers SHALL produce at most one successor per run. Handoffs created under earlier protocols SHALL retain their available inspection and recovery paths.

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
- **AND** if bounded observation ends with the blocker still present, the blocker appears in status, and the parent reports the affected run and blocker for inspection whenever it next acts

#### Scenario: The owner stops the run
- **WHEN** the owner has stopped an attempt or stock has cancelled it
- **THEN** its completion cannot start a successor automatically

#### Scenario: The coordinator advances without a parent completion
- **WHEN** an accepted revision's run has completed, writers are proven settled and no parent has handled the completion, including after sleep or restart
- **THEN** the server coordinator advances the saved revision with the same transition, keyed by the completed run, and records at most one successor
- **AND** a parent completion that arrives later recognizes the saved successor and starts nothing more
- **AND** a settlement blocker found during background observation leaves the claims held and is shown in status by its live settlement inspection with no parent report required
