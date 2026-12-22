# Spec Delta

## MODIFIED Requirements

### Requirement: Independent plan review
The loop SHALL give the plan reviser and the read-only reviewer distinct workflow calls in the pinned workspace. Review SHALL accept a clean verdict only with zero findings, including when consuming a saved result. The reviewer SHALL independently assess the complete plan against applicable canonical requirements and scenarios and for consistency among its own artifacts. Loop SHALL provide the canonical requirements and the proposed change as Review evidence.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports actionable findings against the current artifacts
- **THEN** a revision call receives each finding with its location, evidence and expected correction, and a fresh independent Review reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer explicitly clears that version

#### Scenario: First Review of a handed-off plan
- **WHEN** the first Review assesses a handed-off plan
- **THEN** the reviewer measures the proposal, design, spec deltas and tasks against applicable canonical requirements and scenarios and against each other
- **AND** an owner constraint counts only where the plan states it

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply begins, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding

- **WHEN** the reviewer submits a clean verdict with a finding, or the coordinator encounters that combination in an unconsumed saved Review result after restart
- **THEN** Apply remains ineligible and the reviewer can correct the result for the current inputs
- **AND** a clean Review with zero findings can clear the plan without a verification check list

#### Scenario: A modified requirement omits a retained scenario

- **WHEN** a MODIFIED block omits a scenario from the matching canonical requirement that the plan intends to retain, even when strict change validation passes
- **THEN** Review identifies the delta path, requirement and missing scenario, and returns the plan for revision before Apply
- **AND** the next Review compares the complete revised block against the canonical requirement and assesses the full plan again
- **AND** Loop provides the canonical and proposed requirements for that judgment without inferring the meaning of scenario headings

#### Scenario: Review receives current native clearance evidence
- **WHEN** Loop provides the current Review call with its native assessment at clearance
- **THEN** the reviewer uses that assessment for strict validation and isolated native archive and addresses any clearance findings while independently reviewing the full plan
- **AND** the reviewer performs any agreed additional check whose expected result the clearance assessment does not establish
- **AND** Loop rechecks input freshness and repeats its native assessment when recording a non-blocked Review result
- **AND** a failed native prerequisite remains a separate blocker even when Review found the plan clean

#### Scenario: Native reassessment fails after a clean Review
- **GIVEN** Review submits a valid clean verdict on current inputs
- **WHEN** Loop's native reassessment at result recording fails
- **THEN** Loop saves the clean verdict and its evidence unchanged with zero reviewer findings and records the native failure separately
- **AND** the native failure keeps Apply ineligible and does not route the run to Revise as reviewer findings

#### Scenario: A clean Review identifies a revision that needs new authority
- **WHEN** Review submits clean on a revised plan and classifies it as beyond-scope with a reason, and no recorded answer authorizes that revision
- **THEN** Loop preserves the clean verdict, classification and reason unchanged
- **AND** the existing human scope decision quotes the reason and keeps Apply ineligible until the decision is answered and fresh independent Review clears the plan

#### Scenario: An authorized change removes a criterion

- **WHEN** a proposed change removes a canonical criterion with authority under the approved scope
- **THEN** Review uses the canonical requirement, proposed change and relevant scope evidence to judge the removal
- **AND** a missing heading alone does not force revision, and strict validation and isolated archive checks still apply

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings, both at submission and when a saved verdict is consumed. Verify SHALL run and report all agreed final checks on the final candidate before reporting clean. Its free-text checks are notes that Loop SHALL NOT parse or require.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement
- **THEN** a repair call receives the finding and an independent verifier checks the resulting work before Archive can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its verdict is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** a requirement, design decision, or task meaning changes after Apply starts, even if the affected tasks are already checked
- **THEN** the loop reopens plan review through Revise and a fresh independent Review, and brings the change to the owner only when Review finds it beyond-scope or the automatic revision limit is reached
- **AND** the implementer revisits the affected completed tasks under the revised and independently cleared plan before the verifier checks the result

#### Scenario: Verify submits an invalid clean verdict

- **WHEN** the verifier reports clean with a finding
- **THEN** Loop returns the validation error to the same worker in the same call before accepting any verdict, and Archive stays ineligible until a valid clean submission and its prerequisites

#### Scenario: An invalid saved Verify verdict survives restart

- **WHEN** the coordinator recovers a pending clean Verify result with findings
- **THEN** the loop withholds Archive and returns the verdict to the verifier for correction
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with zero findings can advance once the freshness checks pass

#### Scenario: The project declares test prerequisites
- **WHEN** Apply, Repair, or Verify prepares to run repository tests in a project that declares a runtime pin or dependency prerequisites
- **THEN** its assignment directs the worker to select and verify the declared runtime when pinned and check that required dependencies are usable in the actual test environment before testing

#### Scenario: A focused check can expose a defect before the matrix
- **WHEN** Apply, Repair, or Verify is preparing an expensive test matrix and a relevant lower-cost check can expose a candidate defect
- **THEN** its assignment directs the worker to run the focused check first

#### Scenario: Verify reproduces a defect before final checks finish
- **WHEN** Verify reproduces a defect in the current candidate that prevents acceptance
- **THEN** the verifier promptly submits located evidence and the expected correction as findings once its commands settle, without starting remaining expensive checks on that candidate
- **AND** the result takes the existing repair route and a fresh independent Verify checks the repaired candidate

#### Scenario: A test prerequisite prevents verification
- **WHEN** an unmet test prerequisite prevents Verify from establishing that the candidate is acceptable or reproducing a candidate defect
- **THEN** the verifier reports a blocked result identifying the prerequisite and the affected checks

#### Scenario: The final candidate is ready for its agreed checks
- **WHEN** Verify finds the current candidate eligible for final validation
- **THEN** its assignment directs the verifier to run all agreed final checks on that candidate, even if an earlier worker ran them, and to report them in its checks before reporting clean
- **AND** Loop does not run the agreed project checks or infer their outcome from the notes, and accepts a clean result with zero findings whatever its checks say, including an empty list
- **AND** Loop establishes its own facts and enforces the separate native prerequisites before Archive

#### Scenario: A check depends on the canonical specs that archive changes
- **WHEN** a repository has a check whose result depends on the canonical specs that archive changes, such as documentation coverage of spec requirements
- **THEN** no Apply, Repair or Verify assignment carries a direction specific to that check, such as running it on an archived scratch copy
- **AND** the repository's own agreed checks and contributor guidance cover it, and Verify runs it like any other agreed final check

### Requirement: Decisions in the change thread

The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption. An outstanding Apply decision SHALL retain its ID and original evidence and block Apply until a fresh owner-authorized bound attempt receives the answer. Material changes SHALL also require Revise and independent Review.

#### Scenario: Worker needs fresh authorization
- **WHEN** a worker needs a new external write, additional permission, or a material scope decision
- **THEN** the parent identifies the requested action, why it is needed, and how the owner can answer
- **AND** a scope answer applies only to the exact pending run, attempt, and decision

#### Scenario: BB presents a native question
- **WHEN** a worker is waiting on a question presented through BB's native interaction flow
- **THEN** the parent links to the original interaction and the loop waits for BB's recorded resolution
- **AND** BB delivers the owner's answer to the waiting worker turn

#### Scenario: BB presents a permission interaction
- **WHEN** BB presents a native approval for a worker action
- **THEN** BB presents the approval in the original worker and the operation waits for BB's resolution
- **AND** stock call history identifies that worker. The human uses the original interaction to approve or deny the action, and a Loop scope answer cannot resolve it.

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** a checker in a new receipt-based workflow still reports findings after repair against the same checked workspace fingerprint, even with entirely different wording, or the bounded review budget is exhausted
- **THEN** the parent receives the outstanding findings and can decide whether to continue, change direction, or stop

#### Scenario: Apply retries while a decision is outstanding
- **GIVEN** Loop recorded an Apply decision during a clearance request or when accepting a result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance and an earlier skill delivery cannot authorize new Apply work
- **AND** for a valid result submitted under an existing clearance, Loop preserves the submitted verdict and any valid process reports, records the blocker separately, and records zero new applied snapshots

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** after the existing resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: Stock Workflows receives the accepted Apply block
- **WHEN** an Apply or Repair worker forwards Loop's issued opaque receipt
- **THEN** a terminal block or a coordinator observation that requires a stop, such as a pending Apply decision or a revision requiring owner action, stops the workflow at that call with no subsequent Verify in the attempt
- **AND** a first eligible retryable block follows the one fresh retry of that step, with no Verify before it
- **AND** an automatic revision recorded for a validated plan-revision request or observed plan or relevant main-spec drift routes a capable workflow through Revise and fresh independent Review in the same attempt, before Apply and Verify can proceed on the reviewed plan
- **AND** the receipt binds the unchanged accepted verdict and the separate route. An automatic revision opens no owner decision and starts no block retry or Verify against the stale plan

#### Scenario: An Apply or Repair completion has plan drift
- **WHEN** Apply or Repair submits a valid `done` result and Loop observes drift in planning content other than checkbox state or in relevant main specs against the reviewed inputs
- **THEN** Loop preserves the accepted `done` and records the observed difference separately
- **AND** with an automatic revision left and no outstanding decision, Loop routes the difference to Revise and fresh independent Review under the existing automatic revision rule, without opening an owner decision, starting a block retry or advancing to Verify on the stale plan
- **AND** at the revision limit the existing owner decision applies, and Verify remains ineligible

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict in kind, findings, or evidence and a Verify worker requests clearance
- **THEN** Loop rejects that clearance on the conflicting evidence

#### Scenario: Apply retries a transient block
- **WHEN** Apply explicitly requests a retryable block, Loop proves settlement and no owner decision or other eligibility blocker remains
- **THEN** Apply can retry and complete under the normal clearance and result checks

#### Scenario: An automatic revision is not an outstanding Apply decision
Loop records automatic revision progress separately from owner decisions.
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** Revise and a fresh independent Review have handled that revision's ID and Review cleared it
- **THEN** Apply clearance and retryability recognize the reviewed revision without any owner answer
- **AND** before that Review, Apply stays blocked on the unreviewed revision

#### Scenario: The rerouted Revise and Review are cleared
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** the rerouted Revise or Review requests clearance
- **THEN** Loop compares the call against the handoff's current automatic revision ID, not the attempt's `revisionId`, and grants clearance

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports findings under the new full-run protocol
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or revision continuation
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid clean result remains eligible on the same inputs

### Requirement: Native verified archive

Loop SHALL authorize native OpenSpec to merge deltas and archive the named change in one live command only after all tracked tasks are complete and independent Verify has cleared current inputs. Before invocation it SHALL record the verification checks, verified inputs, expected archive path and expected main-spec result. Loop SHALL run the standalone OpenSpec binary resolved by the BB host from a private copy whose digest it records before the authorized process runs it.

#### Scenario: Successful native closeout

- **WHEN** the current task tracker is complete, the clean verdict and baseline still match, and the destination is free
- **THEN** native Archive runs once with validation and spec updates enabled at the pinned root, including for a valid change with an explicit spec omission
- **AND** after confirming the resulting archive and specs, the parent receives the archive path, checks, main-spec outcome and outstanding Git edits

#### Scenario: A task remains unchecked

- **WHEN** the tracker contains an incomplete task even if Verify reports clean
- **THEN** status identifies the task as a separate prerequisite failure and Loop withholds the live Archive command
- **AND** completing the work requires independent verification of the resulting candidate

#### Scenario: Verification evidence is stale or incomplete

- **WHEN** required evidence is unavailable, verified inputs have changed, or the expected destination already exists before first invocation
- **THEN** Loop reports the discrepancy and withholds Archive

#### Scenario: Shared registration changes before native Archive

- **WHEN** a store ID is remapped to a different root with a same-named change after the final root check and before native Archive resolves its target
- **THEN** the native process can merge and move only the change under the verified physical root and the other tree remains byte-identical
- **AND** a missing required store identity at setup blocks invocation without recreating that identity

#### Scenario: Archive uses a standalone executable

- **WHEN** the Archive worker runs on macOS or Linux and all native archive gates pass
- **THEN** the helper uses the OpenSpec binary path the BB host resolved, regardless of the worker's own PATH
- **AND** Loop records the archive intent, planning-root hold and PID of the process that will run OpenSpec before it can modify specs or move the change
- **AND** the recorded process runs the exact authorized command once from the private copy whose digest was recorded

#### Scenario: A newer OpenSpec release is installed

- **WHEN** the host-resolved binary reports a version newer than 2.3.0
- **THEN** Archive qualifies it without a plugin update

#### Scenario: The standalone launcher is interrupted before release

- **WHEN** the standalone launcher exits or loses its authorization response before releasing the process to run the archive command
- **THEN** the waiting process exits without modifying specs or moving the change
- **AND** if clearance was already recorded, Loop retains the intent and follows the existing observation and settlement rules

#### Scenario: The standalone launcher is interrupted after release

- **WHEN** the standalone launcher exits after releasing the authorized archive process
- **THEN** Loop continues tracking that process and holds the checkout and planning root while its settlement is unproven
- **AND** after settlement, Loop reconciles the recorded intent against the actual archive and specs without launching Archive a second time

#### Scenario: The selected CLI cannot be launched safely

- **WHEN** the host-resolved OpenSpec is missing, is a script, reports an unsupported version, changes before the authorized process runs it, or its private copy cannot run
- **THEN** Loop withholds the live archive command and reports the executable or resolution failure with the official installer command

#### Scenario: A native prerequisite fails after clean Verify

- **WHEN** Verify submits a valid clean result and Loop cannot establish a native prerequisite, including when a required tool is missing
- **THEN** the saved Verify verdict and checks remain unchanged and owner status reports the prerequisite and applicable action
- **AND** Loop preserves the checkout hold, withholds Archive and does not send the plan for revision because a prerequisite failed

### Requirement: Failure attribution in parent status

For a bound run, ordinary Loop status and the originating parent’s completion report SHALL identify the stock run phase and any reported run error. They SHALL attribute any relevant call error, verdict and worker to the call that produced them. The owner SHALL receive available failure evidence while the handoff is open. Loop SHALL preserve exact stock errors and report a separate provider cause only with stock evidence of which turn caused the call's terminal failure.

#### Scenario: A worker fails inside Verify

- **WHEN** stock reports a provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the existing recovery controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** stock history records a clean Verify call followed by failure entering Archive before creation of an Archive call or worker
- **THEN** status and the completion report identify Archive as the failed phase, give the stock dispatch error and identify that no Archive worker started
- **AND** the prior verdict and worker are attributed to Verify and a null run result does not hide the failed dispatch
- **WHEN** the same dispatch failure occurs before the first call of the run
- **THEN** the parent reports the failed phase and stock error with no worker or prior verdict attributed to it

#### Scenario: Outcome and execution have different meanings

- **WHEN** stock succeeds with a blocked Loop verdict, or an owner-closed handoff’s stock history later becomes unavailable
- **THEN** status preserves the Loop disposition, blocked verdict or recorded closure evidence and reports stock status separately
- **AND** the parent attributes a provider failure only when supported by the evidence for that attempt

#### Scenario: A generic stock failure has an attributable provider cause

- **GIVEN** retained evidence ties the exact failed stock run and call to its attached worker, the request and turn that produced the call's terminal failure, and that turn's provider error
- **WHEN** Loop reports status, the parent reports completion, or an ordinary resume refusal attributes that worker's failure
- **THEN** the report includes the provider cause with the failed run, call, and worker, alongside the exact stock run and call errors

#### Scenario: A provider error belongs to another or unproven turn

- **WHEN** a provider event comes from a replacement or unrelated worker, a different turn, or an origin request whose link to the failed call is missing or ambiguous
- **THEN** the report preserves the available stock run and call errors and omits the unproven provider cause

#### Scenario: Two turns on the same worker fail for the same call

- **GIVEN** the original request and a stock retry handed off to the same worker fail with distinct provider errors
- **WHEN** stock evidence identifies the retry turn as the cause of the bound call's terminal failure
- **THEN** the report preserves the exact stock run and call errors and adds the retry turn's provider cause
- **WHEN** either failed turn could have produced the terminal call error
- **THEN** the report preserves the exact stock run and call errors and omits the extra provider cause

#### Scenario: The owner compares accepted checker rounds

- **WHEN** the owner inspects a delivery after Verify, Repair and Verify
- **THEN** status derives accepted rounds from existing evidence with phase, attempt, worker, call, verdict, reported finding locations and any stop reason
- **AND** sameWorkspace describes whether comparable checker fingerprints match and is null when that comparison is unavailable
- **AND** the display does not change routing, stored records or worker inputs, and a worker's reported location remains a claim

### Requirement: Handoff model selection across attempts

Loop SHALL freeze each phase’s BB worker preference at handoff only after selected-model lookup and stock acceptance of the full explicit provider, model and reasoning selection in the pinned environment. Live calls SHALL reuse it through rechecks, retries, restarts and owner-authorized resumes. Before reserving an attempt that can dispatch workers, Loop SHALL check the current inherited permission mode against every provider the attempt can dispatch.

#### Scenario: Different providers perform related work

- **GIVEN** Apply and Verify have different effective providers
- **WHEN** Verify reports findings and Loop dispatches Repair and an independent Verify recheck
- **THEN** the repair uses Apply’s selection and skill, and the recheck uses Verify’s selection and skill
- **AND** Revise uses its own selection, any dispatched Inspect uses Archive’s selection, and a retried worker uses the same phase selection as the original call
- **WHEN** a required skill cannot be resolved for its selected provider at admission
- **THEN** the owner receives the affected phase, provider and skill before Loop reserves a submission

#### Scenario: Preferences and the parent change during a handoff

- **GIVEN** a handoff has both inherited and overridden phase selections
- **WHEN** the owner changes the starting thread’s model and edits or clears a saved override after admission
- **THEN** later calls in that handoff, including after reload and explicit resume, use the original selections for each phase
- **AND** repeating the original start returns the existing handoff, and a new handoff uses the current selections

#### Scenario: The owner inspects frozen selections

- **WHEN** the owning parent reads start, status or resume output
- **THEN** the report shows the handoff's frozen phase selections separately from evidence of actual execution
- **AND** reopening status after an override changes reports the same frozen selections for that handoff and a new handoff reports its own selections

### Requirement: Automatic retry of a failed worker call
Loop SHALL repeat a failed call at most once after settlement and only with positive machine proof of no information and unchanged assignment and inputs. Otherwise it SHALL report a typed stop, subject to delayed infrastructure recovery for an eligible initial call. A saved result or revision grants no repeat write authority. A failed replacement gets neither a repeat nor delayed recovery. Pending scope or permission decisions and Archive or reconcile Inspect failures get no automatic repeat.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends without a valid result
- **THEN** only positive machine proof of an information-free failure with unchanged assignment and inputs permits one repeat after settlement
- **AND** absent that proof, Loop reports a typed stop reason, preserves the failure and the hold, and dispatches no immediate replacement
- **AND** native permission or scope decisions preserve the applicable owner action, and a classified infrastructure failure follows the pinned delayed policy only when eligible

#### Scenario: The failed worker is still settling
- **WHEN** a failed call otherwise qualifies for a repeat and less than 10 minutes have passed since it ended in stock but settlement is still unproven
- **THEN** status reports settling, and the repeat cannot proceed until settlement is proven

#### Scenario: The failed worker cannot be proven settled
- **WHEN** the otherwise eligible failed worker's settlement is not proven 10 minutes after the failed call ended in stock
- **THEN** clearance is denied, no fresh worker starts and the attempt stops with the settlement blocker and the failure

#### Scenario: Archive and Inspect are not retried
- **WHEN** an Archive or reconcile Inspect call fails
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt ends and reports both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry or delayed infrastructure successor for that replacement failure. Any later initial call must qualify independently under the pinned policy

#### Scenario: A replaced earlier worker still has queued work
- **GIVEN** a call otherwise eligible for a repeat whose recorded worker is settled, and an earlier archived or hidden worker of the same call that a stock restart replaced, with no provider retry attempts counted
- **WHEN** that earlier worker has a queued retry or is otherwise not proven settled
- **THEN** the repeat stays pending within the 10-minute window and is denied after it, the diagnostic names the run, call and unsettled worker, and no write starts
- **WHEN** every worker stock attributes to the earlier call is proven settled
- **THEN** the retry worker receives clearance

#### Scenario: A retry inherits the first writer's baseline
- **GIVEN** an Apply or Repair call that edited the workspace before an accepted explicit retryable block, and its eligible retry in the same stock run
- **WHEN** the retry receives clearance
- **THEN** Loop keeps the inputs from before the first writer's first write as the step's baseline, while the retry's own input checks use its fresh clearance inputs
- **AND** a resume after the retry is also interrupted records that baseline as the trusted inputs, and the edits are not trusted

#### Scenario: Revise continues after an interrupted revision
- **GIVEN** a Revise call was interrupted after editing the workspace without a reusable result, and the owner resumes after full settlement through the existing route that requires Revise
- **WHEN** the continuation submits its revision
- **THEN** Loop enforces Revise's write scope against the inputs from before the interrupted Revise's first write, with fresh clearance inputs for the continuation's own input checks
- **AND** under existing authority, Loop withholds clearance or result acceptance when either Revise call leaves unauthorized implementation or canonical-spec edits relative to the pre-Revise inputs, and accepts an otherwise valid continuation that leaves only authorized plan edits relative to those inputs

#### Scenario: An interrupted revision follows an interrupted implementation retry
- **GIVEN** a settled owner resume requires Revise after an Apply or Repair block retry was interrupted with partial implementation work, and that Revise call is itself interrupted after clearance
- **WHEN** the owner resumes again after full settlement through the route that requires Revise
- **THEN** Loop retains the original trusted inputs from before the first Apply or Repair write for later Review and Apply, and the earlier implementation work stays untrusted
- **AND** Loop checks both Revise calls against the separate inputs from before the interrupted Revise first wrote, which already include that partial work. An otherwise valid continuation that changes only authorized plan files relative to those inputs can be accepted while the partial work remains present
- **AND** implementation or canonical-spec edits introduced by either Revise call are refused under the existing write-scope rules

#### Scenario: Recovery policy is pinned at admission
- **WHEN** Loop admits a new delivery
- **THEN** it pins a versioned recovery policy on the handoff
- **AND** a handoff admitted without one keeps owner-controlled recovery, and an upgrade, read or resume never adds the policy

#### Scenario: A transport failure is deferred
- **GIVEN** a delivery with a pinned recovery policy
- **WHEN** the initial Review, Revise, Apply, Repair or Verify call for a step fails before Loop accepts a result for the call
- **THEN** Loop uses stock history and matching saved evidence to establish that this is the initial call for the step, and uses worker settlement evidence from the exact worker, call and terminal failed turn to establish infrastructure eligibility. The workflow does not classify transport failures from stock errors
- **AND** only an eligible attributed initial failure uses delayed recovery, without consuming a finding round or revision allowance. Missing or conflicting attribution leaves the failure held and visible
- **AND** a failure on the fresh replacement of an accepted retryable block is ineligible for deferral even when the provider failure is fully attributed

#### Scenario: Failure classification is narrow
- **WHEN** Loop classifies a failed call
- **THEN** only structured provider or host facts, or without structured metadata a narrow transport signature such as `ENOTFOUND` in the matched terminal provider error, qualify as temporary infrastructure
- **AND** stock exception text, model text, test or tool output, authentication refusals, owner cancellation, checker failures, code failures and unexplained timeouts never qualify
- **AND** an explicit authentication or permission refusal overrides incidental transport tokens and conflicting structured facts

#### Scenario: A transport failure warrants backoff
- **WHEN** a delivery with a pinned recovery policy ended an attempt on a deferred infrastructure failure and its owning parent advances the completed run
- **THEN** after terminal settlement Loop allows at most three automatic infrastructure successor submissions per handoff, waiting at least one, five and thirty minutes respectively after each failure and respecting a longer structured provider delay
- **AND** reload, repeated notices, explicit resume and progress do not replenish this budget, a slot is consumed on entering dispatch even if the outcome is ambiguous, observation costs nothing, and no outage consumes a finding round or revision allowance by itself
- **AND** before the successor is due, status reports a scheduled recovery with its due time and the exact advance command, and exhaustion requests owner action while preserving explicit resume, the accepted evidence and the original failures

#### Scenario: Recovery eligibility is rechecked from live evidence
- **WHEN** Loop decides whether a recovery successor is eligible, and again when it enters dispatch
- **THEN** it re-evaluates the exact worker, call and failed turn and the shared settlement proof, and a cached confirmation alone never qualifies
- **AND** evidence unavailable at first and restored after reload yields exactly one eligible recovery, while evidence that changes or conflicts after confirmation yields no launch and keeps a single audit entry
- **AND** a refusal at dispatch launches nothing, restores the predecessor's binding and budget without the unspent slot, and leaves ordinary owner resume available
- **AND** a stop, cancellation, pending decision, closed or archive-intent handoff, or a handoff without the policy gets no recovery successor

#### Scenario: Stock rejects a dispatched recovery
- **WHEN** stock definitively rejects a dispatched recovery successor and Loop restores the completed predecessor with its slot charged
- **THEN** that completed run gets no further automatic recovery dispatch, and replaying its notice, a repeated advance, a reload or a status read launches nothing and charges no slot
- **AND** status reports owner action with the retained rejection diagnostic and the explicit resume command, not a scheduled or due recovery
- **AND** explicit owner resume follows ordinary routing without charging the recovery budget, and a later deferred failure on an actual successor run gets its own deadline from that run's failure and may use the remaining budget

#### Scenario: A delay expires while the laptop sleeps
- **WHEN** more than ten minutes or a stock run deadline has passed
- **THEN** Loop retains the existing clearance deadline and rechecks actual activity before taking any recovery action
- **AND** mere age never qualifies as transient infrastructure evidence

### Requirement: One fresh retry before a block reaches the owner
Loop SHALL allow one settled fresh retry when a first Apply, Repair or Verify block explicitly requests it. Drift, a pending decision, a plan revision, or a scope or permission blocker SHALL prevent retry. Loop SHALL identify retries from stock history and matching saved evidence and preserve the original request. A terminal replacement block or failure SHALL surface a decision only for an outstanding request that governs the next action.

#### Scenario: A worker submits a retry request or decision
- **WHEN** a worker reports a block
- **THEN** the phase-result contract accepts an explicit `retryable: true` and requires a typed `decision.kind` for an accompanying decision request
- **AND** worker guidance reserves the retry flag for a replacement that can make progress under the same assignment and authority. It uses `routine` for a question within existing authority that a replacement may resolve, `scope` for a proposed plan revision or a request for new authority outside the native permission flow, and `permission` for an action requiring BB's native permission flow
- **AND** the existing `planRevision` flag continues to route proposed revisions and requires `decision.kind` to be `scope`. Loop returns invalid submissions, such as a retry flag on a non-blocked verdict or a plan revision marked routine, to the same worker for correction

#### Scenario: A worker cannot complete a check
- **WHEN** Apply, Repair or Verify explicitly submits a retryable blocked result that stock history shows is not a retry, with no pending decision, drift, plan revision or required permission or scope decision
- **THEN** after Loop proves settlement within 10 minutes of accepting the first block, a fresh worker receives clearance for the same assignment with the original blocked report as prior evidence
- **AND** Loop records the automatic retry in status
- **AND** a routine question submitted with the eligible block stays in the accepted evidence without opening an owner decision while the retry can resolve it. A successful replacement leaves no decision from that question

#### Scenario: A blocked call's workers are still settling
- **GIVEN** an eligible accepted block and a replacement requesting clearance
- **WHEN** Loop has yet to prove settlement of the earlier call, including every worker stock attributes to that call, even an archived or hidden worker replaced by stock
- **THEN** within 10 minutes of the first block's acceptance, clearance stays pending, the replacement waits read-only and rechecks, and Loop grants no write authority
- **AND** if proof remains missing when the window expires, Loop denies clearance and stops the attempt with a visible settlement blocker that identifies the run, call and any worker whose settlement remains unproven. The accepted block and holds remain, and the replacement cannot write

#### Scenario: A retry worker misstates what it retries
- **GIVEN** stock history identifies the replacement in the same run and step, and the original call's stock receipt matches Loop's saved acceptance for that run, attempt, call and worker
- **WHEN** the replacement submits an explicit retry request as if it were the first worker blocked on that step
- **THEN** Loop uses that provenance alone to identify the retry and preserve the matching first report. The phase result carries no retry identity
- **AND** Loop starts no further retry. For a terminal block with no applicable revision route, Loop records a decision only for an outstanding request that governs the next action, with both reports as evidence

#### Scenario: A later round blocks after an earlier retry
- **GIVEN** an earlier step in the attempt was retried
- **WHEN** a later Repair or Verify call in another round reports its first eligible explicit retryable block
- **THEN** that call also receives one fresh retry

#### Scenario: A pending decision forces the block
- **GIVEN** an Apply decision is already pending on the handoff or Loop detects drift to which no plan-revision route applies
- **WHEN** a worker under existing clearance submits a valid verdict
- **THEN** Loop preserves the verdict, records the blocker separately, dispatches no retry, and follows the existing stop or decision route

#### Scenario: The fresh worker blocks too
- **WHEN** the fresh worker for that step also reports blocked with no applicable revision route
- **THEN** the attempt stops without another block retry and Loop preserves both reports
- **AND** absent a controlling native permission blocker or an existing owner decision, Loop surfaces the replacement's requested decision if present, or the first block's still-outstanding question if present

#### Scenario: Only the first block asked a question
- **GIVEN** the first block explicitly requested an eligible retry and carried an outstanding routine question
- **WHEN** the replacement reports a terminal block without its own request and neither an existing owner decision nor a native permission blocker controls the action
- **THEN** the first block's decision reaches the owner with both reports as evidence

#### Scenario: The retry of a block fails
- **GIVEN** the first block explicitly requested an eligible retry and carried an outstanding routine question
- **WHEN** the retry call fails in stock with no accepted result, for example from a crash, a clearance refusal or an invalid result after stock's corrective retries, and neither an existing owner decision nor a native permission blocker controls the action
- **THEN** Loop records the first block's requested decision with the first block's report and the retry's stock error as evidence
- **AND** owner status reports that decision for the stopped attempt and Loop starts no further automatic retry

#### Scenario: A native permission blocker controls the replacement stop
- **GIVEN** the first block explicitly requested an eligible retry and carried an outstanding routine question
- **WHEN** attributable BB evidence for the replacement shows that a required permission is unresolved or denied and the replacement blocks without its own decision request or fails in stock with no accepted result
- **THEN** Loop retains the first report and its routine question, along with the replacement's unchanged blocked report or stock error, as evidence
- **AND** owner status shows the original BB interaction or policy as the controlling action. Loop does not promote the earlier routine question to an owner decision or start another retry

#### Scenario: The retry of a block that asked no question fails
- **GIVEN** the first block requested no owner decision and explicitly requested an eligible retry
- **WHEN** the retry call fails in stock
- **THEN** Loop records no decision and the attempt stops for the owner with the first block's report and the retry's stock error, as a failed retry does today
- **AND** an exactly attributed transient provider outage on the replacement leaves the same terminal stop. Loop retains the attribution alongside the report and stock error, records no deferral, and dispatches no further worker or automatic successor
- **AND** for a settled Apply with no other blocker, owner status reports owner action with the exact explicit resume command and no scheduled or due advance

#### Scenario: Neither block asked a question
- **WHEN** the accepted first block and its terminal replacement block request no decision
- **THEN** Loop records no decision and the attempt stops as a transient block does today

#### Scenario: The block requests a plan revision
- **WHEN** Apply or Repair, including a fresh replacement, submits a validated blocked plan-revision request
- **THEN** Loop preserves the block as submitted and starts no block retry or Verify under the stale plan
- **AND** when an automatic revision remains and no existing owner decision or native permission blocker prevents progress, Loop records the automatic revision without opening an owner decision or promoting an earlier routine question, and follows the existing Revise and fresh Review route
- **AND** a direct Verify attempt follows the existing settled successor route for the revision, and a revision past the automatic limit follows the existing owner decision route

#### Scenario: An ordinary block does not request a retry

- **WHEN** a worker reports blocked without an explicit retry request and no revision route applies
- **THEN** the attempt stops and owner status shows the available action without a fresh worker

#### Scenario: A retry request accompanies an authority blocker
- **WHEN** a worker requests a retry and submits a scope or permission decision request, or matching native BB evidence shows that required permission is unresolved or denied even if the worker submitted a routine question or no decision
- **THEN** Loop preserves the accepted report and dispatches no retry
- **AND** native permission evidence controls the permission blocker and available owner action. The original interaction or policy governs, and a Loop decision cannot grant native permission

### Requirement: Accepted evidence across steps and attempts
Loop SHALL keep the latest accepted result of each phase across all attempts of a handoff and give that record to every later worker call, including calls in the same attempt that follow an accepted result, alongside the immediate prior evidence. Each entry SHALL identify its phase, attempt and whether the inputs it was accepted on still match the current inputs.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without serializing workspace or skill metadata, rechecks, prior evidence or owner answers
- **AND** successful begin supplies the workspace, selected skills, rechecks, prior evidence and genuine owner answers once for the call, preserving the order of actual owner answers and distinguishing automatic revisions

#### Scenario: A later attempt follows an Apply block
- **GIVEN** an earlier attempt's accepted Apply result records checks that passed
- **WHEN** a later attempt runs Review, Revise, Apply or Verify
- **THEN** each call receives that result with its phase, attempt and input match
- **AND** the call does not treat the absence of that evidence from planning artifacts as missing evidence

#### Scenario: A later call in the same attempt follows an accepted result
- **GIVEN** Apply result was accepted earlier in the current attempt
- **WHEN** a Repair, Verify or retry call in that attempt requests clearance
- **THEN** the call receives that Apply result in the evidence record with its input match

#### Scenario: Loop restarts between attempts
- **WHEN** Loop reloads a pending handoff
- **THEN** the evidence record is intact and the next attempt receives it

#### Scenario: A retry or continuation needs earlier calls
- **WHEN** Loop reconstructs a retry, owner decision, repair, resume or revision continuation on a receipt-based run after later calls have replaced the latest result
- **THEN** Loop supplies the relevant saved structured verdicts, including scope, reasons, findings and checks, with the original call identities and input matches
- **AND** only a matching committed result supplies accepted evidence, including when a later attempt uses a different transport
- **AND** status distinguishes the raw stock result from the full accepted evidence

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume or an eligible automatic recovery to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

#### Scenario: An interrupted Verify qualifies for direct entry

- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock attempt ended in a failed live Verify before Loop accepted a verdict for that call
- **AND** stock's preceding successful live Apply matches Loop's accepted `done` by attempt, call, worker, exact result under its submitted protocol (including the authenticated receipt where issued), and full snapshot fingerprint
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
- **AND** checkpoint revalidation applies only to that first clearance; calls after that clearance has been granted (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks, which require exact receipt and routing validation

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
- **AND** the attempt stops with no Archive when those limits are reached, when a terminal coordinator blocker or a repair or Verify block has no applicable retry or revision route, or when a call's automatic retry fails or is denied clearance
- **AND** when Loop records an eligible automatic revision in a direct Verify attempt, including from a repair block, the attempt stops because it has no Revise or Review calls. Loop records no owner decision and one settled successor starts at Revise for that revision, followed by independent Review, Apply and Verify
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the other supported entries and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

#### Scenario: Both archived Verify workers failed during an outage

- **GIVEN** a matching accepted Apply checkpoint, two archived Verify provider failures without a verdict, matching declines of further provider retries, complete command exits in the first worker and no commands or clearance in the second
- **WHEN** the shared proof passes and the owner explicitly requests ordinary or `--verify-only` resume
- **THEN** Loop starts one fresh independent Verify from Apply without repeating Review or Apply first, contacting the former workers or discarding their failures
- **AND** the same proof applies to a handoff created before this behavior
- **AND** changed inputs, answers or identity invalidate direct entry and require the applicable review or inspection route
- **AND** an eligible automatic recovery under a pinned recovery policy uses the same direct entry and checkpoint checks before dispatch and at first clearance

#### Scenario: The initial direct Verify call fails before clearance

- **GIVEN** a direct Verify attempt using full-run receipts whose initial worker failed before Loop granted clearance, including after a checkpoint refusal
- **WHEN** a replacement requests the first clearance for that attempt
- **THEN** Loop SHALL revalidate the complete entry checkpoint, including predecessor settlement, the prior Apply under its submitted protocol, inputs, identity and owner answers
- **AND** a missing or conflicting proof keeps the claims held and grants no clearance, while a valid entry still requires the failed worker to settle
- **AND** after the first grant the existing later retry, repair and re-verification rules apply

### Requirement: Receipt-only result transport

For Review, Revise, Apply including Repair, and Verify, a stock result SHALL clear a successor only as the receipt Loop issued for the exact saved acceptance. Loop SHALL use its saved verdict, never a copy from stock, and SHALL NOT compare, normalise or accept a copied verdict.

#### Scenario: A copied verdict refuses

- **WHEN** a worker returns a full verdict to stock instead of Loop's receipt, even one identical to Loop's record
- **THEN** clearance refuses with the existing evidence-mismatch error and no write, archive or release follows

#### Scenario: Full runs route on the committed verdict
- **WHEN** Loop accepts a Review, Revise, Apply including Repair, or Verify result on a newly submitted full workflow
- **THEN** Loop validates and saves the full structured verdict unchanged before issuing a compact receipt bound to its version, handoff, attempt, run, phase, call, worker, checked workspace fingerprint, verdict and routing decisions
- **AND** the worker returns only that single opaque receipt unchanged to stock, without evidence, findings, checks or scope prose
- **AND** decisions about the next phase, retry, revision or checker progress use validated typed fields and Loop-produced observations without parsing, comparing or regenerating worker evidence prose for routing
- **AND** Loop preserves worker evidence prose verbatim for the owner and records its own blockers and routing separately
- **AND** decoding a route grants no authority. The full saved verdict remains authoritative after reload and a lost reply remains recoverable under existing settlement rules

#### Scenario: A receipt or routing field does not match
- **WHEN** a result is missing, altered, substituted from another acceptance, replayed against a different identity, carries altered routing or supplies extra fields
- **THEN** Loop refuses successor clearance on that result, including after reload and a retry of the refused clearance
- **AND** neither a full verdict nor checker correction can replace the missing proof, and no such result enables a write, archive or release

#### Scenario: A worker fails before it can return a receipt refusal

- **GIVEN** a full receipt run where a successor fails after clearance refusal without a stock result
- **WHEN** a separately eligible retry requests clearance
- **THEN** Loop SHALL check the actual predecessor's identity, entire receipt and bound routing against the durable acceptance again, including after reload
- **AND** a missing or mismatched proof leaves the handoff and grants unchanged and cannot authorize a write, Verify, Archive or release
- **AND** a valid predecessor satisfies the receipt gate only. First calls and accepted results whose reply was lost still use their existing proof and settlement rules

#### Scenario: Required history is missing before a receipt grant

- **GIVEN** a receipt run whose current attempt has an accepted predecessor required for clearance
- **WHEN** the worker or a replacement requests clearance and the required call or result is missing at the initial or final live check, or the required evidence for the clearance response cannot be prepared
- **THEN** Loop SHALL refuse before recording authority and leave the handoff, clearance, automatic steps and writer grants unchanged
- **AND** a failed worker cannot turn an incomplete history into proof of a first call
- **AND** valid first calls, existing clearances, recovery of an accepted result with a lost return and direct Verify keep their existing evidence and settlement rules
