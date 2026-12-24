# Spec Delta

## MODIFIED Requirements

### Requirement: Independent plan review
The loop SHALL give the plan reviser and the read-only reviewer distinct workflow calls in the pinned workspace. Review SHALL accept `next` only with zero findings and `iterate` only with one or more findings, including when consuming a saved result. The reviewer SHALL independently assess the complete plan against applicable canonical requirements and scenarios and for consistency among its own artifacts. Loop SHALL provide the canonical requirements and the proposed change as Review evidence.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports findings against the current artifacts with destination `iterate`
- **THEN** a revision call receives each finding with its location, evidence and expected correction, and a fresh independent Review reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer returns `next` with zero findings for that version

#### Scenario: First Review of a handed-off plan
- **WHEN** the first Review assesses a handed-off plan
- **THEN** the reviewer measures the proposal, design, spec deltas and tasks against applicable canonical requirements and scenarios and against each other
- **AND** an owner constraint counts only where the plan states it

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply begins, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding
- **WHEN** the reviewer returns `next` with a finding, or `iterate` with no findings
- **THEN** Loop returns the validation error to the same worker before accepting any result, and Apply remains ineligible
- **WHEN** Loop encounters that combination in a saved Review result
- **THEN** Loop refuses to consume it, reports it to the parent and keeps Apply ineligible
- **AND** a Review `next` with zero findings can clear the plan without a verification check list

#### Scenario: A modified requirement omits a retained scenario
- **WHEN** a MODIFIED block omits a scenario from the matching canonical requirement that the plan intends to retain, even when strict change validation passes
- **THEN** Review identifies the delta path, requirement and missing scenario, and returns `iterate` with the plan finding before Apply
- **AND** the next Review compares the complete revised block against the canonical requirement and assesses the full plan again
- **AND** Loop provides the canonical and proposed requirements for that judgment without inferring the meaning of scenario headings

#### Scenario: Review receives current native clearance evidence
- **WHEN** Loop provides the current Review call with its native assessment at clearance
- **THEN** the reviewer uses that assessment for strict validation and isolated native archive and addresses any clearance findings while independently reviewing the full plan
- **AND** the reviewer performs any agreed additional check whose expected result the clearance assessment does not establish
- **AND** Loop rechecks input freshness and repeats its native assessment when recording a non-escalated Review result
- **AND** a failed native prerequisite remains a separate blocker even when Review returned `next` with zero findings

#### Scenario: Native reassessment fails after a clean Review
- **GIVEN** Review submits a valid `next` result with zero findings on current inputs
- **WHEN** Loop's native reassessment at result recording fails
- **THEN** Loop saves the Review result and its evidence unchanged with zero reviewer findings and records the native failure separately
- **AND** the native failure keeps Apply ineligible and does not create a model finding or automatic revision

#### Scenario: A clean Review identifies a revision that needs new authority
- **WHEN** Review finds a revised plan requires new authority and returns `escalate` with its reason
- **THEN** Loop preserves the reason verbatim and keeps Apply ineligible until the parent/owner resolves the decision and a fresh independent Review returns `next` for the plan

#### Scenario: An authorized change removes a criterion
- **WHEN** a proposed change removes a canonical criterion with authority under the approved scope
- **THEN** Review uses the canonical requirement, proposed change and relevant scope evidence to judge the removal
- **AND** a missing heading alone does not force revision, and strict validation and isolated archive checks still apply

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation and check evidence. A Verify `next` SHALL have zero findings and `iterate` one or more, at submission and when consumed. Verify SHALL run and report all agreed final checks on the final candidate before `next`. Its free-text checks are notes Loop SHALL NOT parse or require.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement
- **THEN** the verifier returns `iterate` with the finding, a repair call receives it, and an independent verifier checks the resulting work before Archive can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its result is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** a requirement, design decision, or task meaning changes after Apply starts, even if the affected tasks are already checked
- **THEN** Loop detects the observed drift and does not advance to Verify or Archive. It records a parent/owner decision and requires Revise and fresh independent Review before Apply continues
- **AND** the implementer revisits the affected completed tasks under the revised and independently cleared plan before the verifier checks the result

#### Scenario: Verify submits an invalid clean verdict
- **WHEN** the verifier returns `next` with a finding, or `iterate` with no findings
- **THEN** Loop returns the validation error to the same worker in the same call before accepting any result, and Archive stays ineligible until a valid submission and its prerequisites

#### Scenario: An invalid saved Verify verdict survives restart
- **WHEN** Loop encounters a saved Verify result whose destination contradicts its findings
- **THEN** Loop withholds Archive and never consumes it as a clean result

#### Scenario: The project declares test prerequisites
- **WHEN** Apply, Repair, or Verify prepares to run repository tests in a project that declares a runtime pin or dependency prerequisites
- **THEN** its assignment directs the worker to select and verify the declared runtime when pinned and check that required dependencies are usable in the actual test environment before testing

#### Scenario: A focused check can expose a defect before the matrix
- **WHEN** Apply, Repair, or Verify is preparing an expensive test matrix and a relevant lower-cost check can expose a candidate defect
- **THEN** its assignment directs the worker to run the focused check first

#### Scenario: Verify reproduces a defect before final checks finish
- **WHEN** Verify reproduces a defect in the current candidate that prevents acceptance
- **THEN** the assignment directs Verify to report all actionable failures already established by that check together, without extending the investigation to collect more findings
- **AND** the verifier promptly submits located evidence with destination `iterate` once its commands settle, without starting remaining expensive checks on that candidate
- **AND** a fresh independent Verify checks the repaired candidate after Apply returns `next`

#### Scenario: A test prerequisite prevents verification
- **WHEN** an unmet test prerequisite prevents Verify from establishing that the candidate is acceptable or reproducing a candidate defect
- **THEN** the verifier reports `escalate` identifying the prerequisite and the affected checks

#### Scenario: The final candidate is ready for its agreed checks
- **WHEN** Verify finds the current candidate eligible for final validation
- **THEN** its assignment directs the verifier to run all agreed final checks on that candidate, even if an earlier worker ran them, and to report them in its checks before returning `next`
- **AND** Loop does not run the agreed project checks or infer their outcome from the notes, and accepts `next` with zero findings whatever its checks say, including an empty list
- **AND** Loop establishes its own facts and enforces the separate native prerequisites before Archive

#### Scenario: A check depends on the canonical specs that archive changes
- **WHEN** a repository has a check whose result depends on the canonical specs that archive changes, such as documentation coverage of spec requirements
- **THEN** no Apply, Repair or Verify assignment carries a direction specific to that check, such as running it on an archived scratch copy
- **AND** the repository's own agreed checks and contributor guidance cover it, and Verify runs it like any other agreed final check

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the implementation repair call and then to a fresh verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Every Apply or Repair prompt SHALL direct the worker to preserve reviewed artifacts except for checking off existing tasks, record notes and checks in its result, and request a plan revision through an `escalate` result before editing the plan.

#### Scenario: All tracked tasks are complete when Verify finds defects

- **WHEN** Verify reports in-scope defects with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the independent verifier receives the findings to recheck

#### Scenario: A repair involves a rule shared by several callers

- **WHEN** Loop issues a Repair assignment during a run or after resume
- **THEN** the prompt directs the worker to reproduce the failure, trace the decision and check direct callers subject to the same rule
- **AND** it directs the worker to fix demonstrated related defects together within the approved scope and verify both failing and normal success paths

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds a remaining or new defect
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Archive becomes eligible only after the verifier independently returns `next` with zero findings for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer returns `escalate` with a typed scope decision before editing the plan, and the coordinator routes it to the owner because a changed acceptance criterion is beyond-scope, then obtains independent review after an owner-directed Revise

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to return `escalate` with a typed scope decision before editing if the work requires a plan change

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and plan-revision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair assignment delivers the outstanding findings through authenticated begin clearance with the same editing, reporting and plan-revision instructions as initial Apply

#### Scenario: A long repair report needs no second copy
- **WHEN** an implementer records a long repair explanation and checks after an independent Verify found defects
- **THEN** Loop saves the full repair explanation and checks once, and stock carries no second copy for the worker to abbreviate or paraphrase
- **AND** the fresh verifier receives the original findings, repair evidence and checks from Loop, even after a reload
- **AND** an independent clean Verify on current inputs supplies the original checks for native archive and confirmed closeout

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

#### Scenario: The owning parent or pinned environment changes before dispatch

- **WHEN** a launch is about to enter dispatch, whether from start, resume, advance or the completion of an expired reservation, and the owning parent is archived, deleted or no longer in the pinned project and environment, or the pinned environment is not ready, belongs to another project or runs on another host
- **THEN** Loop dispatches nothing and keeps the reservation and claims with a diagnostic naming the cause
- **AND** a lookup that fails transiently has the same effect: a kept reservation completes only through an eligible owner resume after its lease expires
- **AND** late acknowledgement reconciliation and cancellation of an already dispatched run remain available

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
- **THEN** live Review, Revise, Apply, Verify and Archive calls use the effective provider, model and reasoning level stock BB would inherit from the starting thread in the pinned environment at handoff, including repair calls and stock provider retries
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

- **WHEN** completion replay, a repeated advance and a manual resume overlap
- **THEN** at most one successor is reserved and dispatched for that transition, and a delayed trigger cannot advance a newer run or overwrite its evidence

#### Scenario: A never-dispatched reservation meets unsettled predecessor work

- **GIVEN** an expired `reserved` record of an ordinary resume, Verify-only resume or advance, with a retained predecessor
- **WHEN** the owner resumes to complete it and the shared settlement proof for the predecessor's run, calls, workers and processes fails, for example on a queued retry
- **THEN** Loop reports the blocker, leaves the reservation unchanged and submits zero stock runs
- **WHEN** the blocker clears and the other revalidation gates pass
- **THEN** the same reservation dispatches exactly once

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action and end the phase without forwarding a model-copied receipt or observation. The existing native authorization, settlement and disk-observation proof requirements SHALL govern execution and reporting.

#### Scenario: Fresh Archive clearance
- **WHEN** the current live Archive worker receives clearance and the handoff has no recorded archive intent
- **THEN** its sole next action is `run-helper`, with instructions to run the installed Loop skill's `archive.mjs` in the foreground with the current handoff and attempt as its two arguments
- **AND** the helper must obtain native authorization against current verified inputs before any live native archive

#### Scenario: Fresh worker calls observe too early
- **WHEN** the same cleared Archive worker calls `observe` before an intent exists
- **THEN** Loop returns the same `run-helper` action and explains that observation requires a recorded intent
- **AND** this response makes zero writes, preserves clearance and lets that worker continue in the same call
- **AND** when the worker follows the correction on eligible inputs, Loop reports a confirmed archive from a settled matching observation after exactly one live native archive invocation

#### Scenario: Archive intent already exists
- **WHEN** an Archive worker receives begin clearance with a recorded intent
- **THEN** its sole next action is `observe`, and the worker issues zero additional native archive invocations
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition
- **WHEN** an Archive worker calls `observe` with a recorded intent after successful helper execution or on an observe-only assignment
- **THEN** the worker ends its turn after the observation; it forwards no receipt and no copied Archive result to stock
- **AND** the owning parent's status and `advance` use fresh disk observation after writer settlement to determine the closeout disposition
- **AND** a model-submitted Archive result can only report an escalation/block, never confirm a successful archive

#### Scenario: The Archive helper fails before intent
- **WHEN** the helper exits nonzero before an archive intent is recorded
- **THEN** the worker reports the exact available helper diagnostic and exit status through the Archive error path and the parent attributes it to the Archive call
- **AND** the call ends without a pending-settlement result, another helper launch or archive confirmation, and the checkout claim remains held

#### Scenario: The Archive helper fails after intent
- **WHEN** the helper exits nonzero after an archive intent is recorded
- **THEN** stock and the parent retain the exact available helper diagnostic and exit status as Archive execution evidence
- **AND** a later status observation reconciles disk after settlement and performs zero further native archive invocations
- **AND** a fresh discrepancy is reported with its exact evidence and both claims remain held, or a fresh matching observation confirms the archive subject to the existing release proof

#### Scenario: The helper cannot report an exit
- **WHEN** an Archive helper is interrupted and its exit is unknown
- **THEN** Loop preserves available diagnostics and requires independent process settlement and native archive proof before confirmation
- **AND** uncertainty retains the applicable holds and an existing intent permits observation only

### Requirement: Interrupted native archive

After an uncertain closeout Loop SHALL inspect recorded evidence and disk before any further write. It SHALL recognize a proven completed archive and leave ambiguous, partial or conflicting files in place for owner inspection.

#### Scenario: Successful command response is lost

- **WHEN** the prior invocation and earlier writers have settled, the active path is absent, and the expected archive, main-spec result and verified implementation match a fresh disk observation
- **THEN** Loop reports success from that evidence with zero additional Archive invocations, even when a repeated call or workflow replay observes the record

#### Scenario: A partial or conflicting result remains

- **WHEN** only some main-spec changes are present, both active and archive paths exist, a path or digest disagrees outside the documented archive canonicalization, or earlier execution cannot be established
- **THEN** Loop reports the change, concrete active, archive and affected spec paths, the last known action and discrepancies for owner inspection
- **AND** later reconciliation performs zero writes to those paths and zero further Archive invocations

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

#### Scenario: A recorded native process ID is reused

- **WHEN** Loop checks the native Archive process it recorded at authorization
- **THEN** it compares the process start time and host boot identity captured at authorization, and treats a different start time or boot identity for the same process ID as exited
- **AND** the same identity, or an identity that is missing or cannot be read, keeps the process treated as running and the holds in place
- **AND** identity reads do not depend on the host time zone or locale, and a start time counts as different only when both the recorded and the current values parse to timestamps and differ, so unparseable or conflicting text never proves exit

#### Scenario: History expires with a protected archive

- **GIVEN** an existing owner, a saved intent and a definitive unknown run in the handoff's stock history
- **WHEN** the owning parent requests inspection through a status request that names the handoff, or resolves its exact inspected intent
- **THEN** Loop applies full history checks to each reachable run and the history-free proof to the missing portion, including current worker, terminal, process and detached-process checks
- **AND** only complete native proof, verification evidence and fresh matching disk observation permit confirmation, with settlement rechecked before release
- **AND** a stable discrepancy can be closed only by exact inspected owner resolution after renewed settlement and matching re-observation, without claiming verified delivery
- **AND** resolution rechecks settlement and a live owner after the matching re-observation and immediately before it is recorded, so a deleted owner or any live worker, terminal or process found then retains the holds and records nothing
- **AND** every other path, including untargeted status, start and its replays, resume and advance, never uses the history-free proof for the missing portion and retains the holds with the blocker, while full-history confirmation stays unchanged on every path
- **AND** timeout, missing mandatory proof, deleted owner, conflicting identity or uncertain activity retains the holds and exposes a specific blocker, without another archive invocation

#### Scenario: Two observers record an identical archive inspection

- **GIVEN** two observers start from the same open handoff and intent with no confirmed outcome
- **WHEN** one records an inspection and the other tries to record the identical inspection while the rest of the handoff is unchanged, ignoring only independently written quarantine records
- **THEN** Loop SHALL atomically recognize the saved inspection, report its discrepancies without a spurious settlement error and retain both holds

#### Scenario: Parent and background settle one archive intent together

- **WHEN** an owner asks for archive settlement while the plugin is idle or reloading
- **THEN** only the explicit request runs settlement and no background observer joins it

#### Scenario: Concurrent owner requests settle one archive intent

- **GIVEN** the owning parent's advance or status, or an owner resolution, settles a handoff's archive intent
- **WHEN** another of them starts settling the same handoff in the same Loop process before the first ends
- **THEN** Loop SHALL settle one at a time, and the caller that waited SHALL re-read the handoff and report a record the other closed or settled as it is, without a spurious settlement error or another observation
- **AND** a caller whose wait ends with the record's disposition unchanged settles it itself and reports its own blocker or error

#### Scenario: Concurrent archive observations conflict

- **WHEN** one observer saves success and the other has an inspection, in either order, or the observers have different inspections
- **THEN** the stale observer SHALL report the conflict, preserve the saved evidence and release neither the checkout nor the physical spec root
- **AND** a concurrent success alone never authorizes the stale observer to release either hold

#### Scenario: An archive observation cannot be saved safely

- **WHEN** the handoff changes beyond the identical inspection, the intent changes, the record closes or an unrelated persistence failure prevents the write
- **THEN** Loop SHALL report the conflict or error without treating any saved observation as a successful retry or releasing either hold through that observer

### Requirement: Main-spec proof across host RPC

Loop SHALL digest ordered path, mode and content values with Verify's encoding regardless of object key order across host RPC or persistence. For fresh and recorded intents, confirmation SHALL require native archive proof and verification evidence from a fresh disk observation after the invocation and all potentially writing activity settle. Release SHALL require full settlement, including any reporting operation that overlapped confirmation. Use the shared proof for both.

#### Scenario: Fresh closeout with a populated canonical tree

- **WHEN** a verified change archives against a populated canonical spec tree, the invocation and earlier writers settle, and a fresh observation matches the recorded archive and expected spec result after the intent crosses host RPC
- **THEN** Loop immediately records a confirmed archive with its checks after exactly one live native archive invocation, then releases the physical main-spec root hold when writer settlement is proven

#### Scenario: A predecessor can still change a matching result

- **GIVEN** the native invocation has settled and a diagnostic read appears to match the verified result while a predecessor command is live or remains uncertain under the shared settlement proof
- **WHEN** archive proof is requested
- **THEN** Loop withholds confirmation, retains the checkout and archive hold, and identifies the earlier execution blocker
- **WHEN** that command changes a verified file and then settles
- **THEN** a fresh disk observation detects the mismatch, preserves the inspection and both claims, and issues zero additional native archive invocations

#### Scenario: An Archive call keeps its child across foreground activity

- **GIVEN** a diagnostic read appears to match and the observed Archive call and child stay the same
- **WHEN** a corrective turn can replace the observing turn, or a foreground command remains live or uncertain even after stock accepts the worker's result
- **THEN** Loop uses no matching diagnostic as confirmation, reports the settlement blocker and retains the checkout and archive hold
- **AND** after full settlement the owning parent's status can confirm from a fresh matching read or report a new discrepancy, with zero repeat Archive invocations

#### Scenario: A recorded intent survives loss of the native response

- **WHEN** the response is lost after the move, prior work has settled, and an already-recorded populated intent with reordered entry keys describes the verified baseline and matching result on disk
- **THEN** recovery confirms the same archive and releases the physical root hold after writer settlement, with exactly one live native archive invocation across the original attempt and recovery
- **AND** repeated observation of that outcome issues zero further archive writes

#### Scenario: Required closeout proof is absent

- **WHEN** the recorded intent lacks required verification evidence, baseline inventory or expected inventory
- **THEN** Loop reports which proof is missing, retains the root hold and issues zero repeat writes

#### Scenario: Recorded baseline disagrees with Verify

- **WHEN** the required proof exists and the recorded baseline inventory produces a digest different from the verified main-spec digest
- **THEN** Loop reports a baseline mismatch with the expected Verify digest and the observed digest of the recorded inventory, retains the root hold and issues zero repeat writes

#### Scenario: A newly generated spec has the known Purpose-spacing variation

- **GIVEN** the expected post-archive inventory computed at assessment time stores a canonical digest computed from raw expected bytes
- **AND** the observed file has the expected mode and its raw bytes become byte-identical to the expected content only after the same documented `## Purpose` spacing canonicalization
- **WHEN** the fresh observation's raw digest differs, but the same documented canonicalization applied to observed bytes gives the stored canonical expected digest
- **THEN** Loop treats that file as matching for post-archive confirmation after all other archive proof and settlement checks pass
- **AND** Loop leaves the observed file on disk and uses its raw bytes for observation consistency and release evidence

#### Scenario: An open recorded inspection is rechecked

- **WHEN** owner status rechecks an open archive intent and the fresh settled observation now satisfies all archive proof under that rule
- **THEN** Loop confirms the archive and releases the checkout and spec-root holds subject to the existing release proof
- **AND** it makes zero additional native archive invocations and zero writes to the archived artifacts or canonical specs

#### Scenario: A canonical file differs from the expected archive result

- **WHEN** content differs from the expected post-archive inventory outside the documented archive canonicalization, or a file's mode differs, including a mode-only change with identical bytes
- **THEN** Loop reports the affected spec path and the differing values, retains the physical root hold and issues zero repeat writes

### Requirement: Owner-visible closeout disposition

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify stock execution status and the release of this handoff's checkout claim separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: Stock finishes with unresolved inspection

- **WHEN** the bound stock run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the stock run status separately and preserve access to the full discrepancies
- **AND** status reports the checkout as held and preserves the archive hold

#### Scenario: A historical Archive result still says it is waiting

- **GIVEN** stock records a historical Archive result or Loop still lists a recorded writer process while the current disposition is `inspection` and current status reports no settlement blocker
- **WHEN** the owning parent reports the outcome or monitors the completed run
- **THEN** the parent reports the current inspection reason and held resources as requiring owner action, and ends automatic settlement polling for that outcome
- **AND** the worker result remains available as historical stock evidence, and a recorded process identifier alone supplies no liveness or settlement conclusion

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the stock execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the stock execution status, with no confirmed archive outcome

#### Scenario: Archive is confirmed before checkout release

- **WHEN** the owning parent inspects and the native invocation, the run, all its predecessors and their work are proven fully settled
- **THEN** Loop takes a fresh disk observation and immediately records the confirmed outcome if it proves the archive, before reporting it or attempting release
- **AND** Loop withholds further workspace write authority and releases the exact checkout claim and archive hold only after full settlement, so the checkout can be reused while the old outcome remains inspectable

#### Scenario: A writer becomes active after confirmation

- **WHEN** the second settlement check finds new writer activity after a matching observation has confirmed the archive
- **THEN** status and the parent report show the durable confirmation, the unreleased checkout and the concrete settlement blocker, and both claims remain held
- **WHEN** a later status check proves settlement and releases both claims
- **THEN** status and the parent report show the same confirmation and the released checkout, with zero further native archive invocations

#### Scenario: Archive confirmation overlaps a read-only reporting operation

- **WHEN** the native invocation has settled and the only unsettled operation is an active read-only reporting operation that BB can positively identify and fence
- **THEN** before observing and again before committing, Loop verifies authoritative evidence tying that exact operation to the run, attempt, call and worker, positive settlement of earlier foreground work in that worker, and an enforced fence against other write-capable activity through the commit
- **AND** if the fresh observation proves the archive and the same operation and fence still hold, Loop immediately records the confirmed outcome before reporting it
- **AND** the operation can finish reporting while status shows the durable outcome and the settlement blocker, the checkout claim and archive hold remain in place, and further workspace write authority is withheld
- **AND** Loop releases the exact checkout claim and archive hold only after full settlement, including settlement of the reporting operation

#### Scenario: Archive awaits writer settlement

- **WHEN** an Archive intent exists and the owning parent cannot yet prove full settlement
- **THEN** status and the parent report show the pending disposition, the settlement blocker when available, the held checkout and the separate stock execution status
- **AND** after settlement, a fresh observation determines whether the archive is confirmed or inspection is required

#### Scenario: Stock completion wakes the origin

- **WHEN** BB delivers a completion notice for the bound run to its idle originating parent
- **THEN** the parent asks Loop to advance the completed run from its saved destination, and reports any launched fixed next phase or the recorded disposition, inspection reason and stock execution status separately
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same bound run
- **THEN** the parent can replay the completed run ID and obtains the existing reservation or its recorded outcome, with no second submission or archive invocation for that completion
- **WHEN** a completion notice cannot be matched to the currently bound run of a Loop handoff owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice

### Requirement: Worker stops on refused clearance

Loop SHALL record a begin refusal at its source. A refused worker SHALL stop without edits or copying the error to stock. The refusal SHALL confer no authority.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops without writing and without submitting a stock result, and no clearance, writer grant or accepted outcome follows from the refusal

### Requirement: Owner closure of a settled handoff

The owning parent SHALL be able to issue `bb openspec-loop close <handoff-or-run>` on explicit owner instruction. Loop SHALL release the parent and workspace claims only for an open handoff whose exactly bound attempt and every predecessor in its stock resume chain are proven settled before archive intent is recorded. This operation SHALL write only handoff metadata and SHALL never release an archive hold.

#### Scenario: Assessed Archive stopped before authorization

- **GIVEN** stock succeeded with an escalated Archive outcome after assessment, all work settled, no intent exists, and the change has since been directly archived and merged
- **WHEN** the owner closes by bound run ID
- **THEN** the same parent can start a different change in the same checkout and close issues zero workspace or spec writes
- **AND** the old handoff records the owner's choice, preserves the assessment and escalation payload, and makes no archive confirmation

#### Scenario: Owner moves on from an unanswered decision

- **GIVEN** stock succeeded with an escalated Apply outcome and an unanswered authentication design decision, all work settled, and the checkout contains partial edits
- **WHEN** the owner closes by handoff ID
- **THEN** the same parent can start a different change in the same checkout with the partial edits intact
- **AND** the original decision remains unanswered and the Apply evidence and blocker remain accessible

#### Scenario: Stop and duplicate start while open

- **WHEN** the owner stops an eligible run and its execution settles
- **THEN** the handoff stays open, duplicate start returns the existing handoff, conflicting starts are refused, and the owner can explicitly resume under the existing resume rules

#### Scenario: Settlement cannot be established

- **WHEN** close encounters a pending or unbound submission or resume, a nonterminal or mismatched run, incomplete or conflicting execution history, or insufficient proof for a call, child, replacement worker or retry
- **THEN** it identifies the failed check and relevant run, call or worker, preserves ownership, and neither binds nor submits work
- **WHEN** any worker is active, pending, starting, stopping, queued for delivery or retry, or of uncertain status, or a known write-capable subprocess is live or cannot be verified settled on the pinned host
- **THEN** the owner receives the specific worker, queue or process blocker and conflicting starts still fail

#### Scenario: A competing control wins

- **WHEN** another parent or a worker attempts close
- **THEN** Loop denies the operation and preserves the handoff
- **WHEN** the owning parent requests close and resume reserves a replacement attempt or native authorization records intent first
- **THEN** the stale close fails and preserves the winning claim
- **AND** an unresolved intent continues to hold the physical spec root across checkouts and reload until ordinary archive proof or exact inspected owner resolution releases it

#### Scenario: A settled handoff shares a root with an intent holder

- **GIVEN** two owners have open handoffs for different changes in separate checkouts sharing one physical planning root, the first handoff settles without intent, and the second then records archive intent
- **WHEN** the first owner closes the settled handoff
- **THEN** its claims are released and its owner can start a different change on a different root
- **AND** after reload the first handoff reports `owner-closed`, close is refused for the second owner’s intent-holding handoff, and that hold blocks a fresh start targeting the shared root from the released checkout

#### Scenario: Late work after close

- **WHEN** close wins and an old stock launch, bind hint, assignment, provider retry, repeated clearance request, worker result, decision answer, resume, archive authorization or release arrives
- **THEN** none can obtain write authority, change either handoff, issue an archive command or submit a replacement

#### Scenario: An earlier worker still has pending work

- **GIVEN** the bound attempt is settled and a worker from any predecessor, including an attributed replacement, has a queued retry or active background work
- **WHEN** the owner requests close
- **THEN** close identifies the blocking run, call, worker, and activity when known and retains the claims
- **AND** a conflicting start is refused
- **WHEN** all relevant workers and previously authorized commands settle and the owner successfully closes the handoff
- **THEN** the same parent can start a different change in the same checkout

#### Scenario: Predecessor settlement evidence is unavailable or conflicts

- **WHEN** close encounters a missing, incomplete, nonterminal, cyclic, or conflicting predecessor chain or insufficient predecessor worker evidence, other than a run that Workflows reports as unknown
- **THEN** close identifies the unavailable or conflicting evidence and relevant run, call, or worker when known and retains the claims

#### Scenario: A run in the chain expired from Workflows

- **GIVEN** the bound run or a predecessor finished and Workflows now reports it as unknown in the handoff's project
- **WHEN** the owning parent requests close
- **THEN** close uses the history-free settlement proof in place of stock history and, if it passes, records `owner-closed` and releases the claims
- **AND** if the proof fails, close names the blocker and retains the claims

#### Scenario: An unresolved archive intent requires inspection

- **WHEN** the owner requests close for a handoff with an unresolved archive intent
- **THEN** close directs the owner to the existing archive inspection route and retains the claims and archive hold

#### Scenario: Terminal work has unconventional historical results
- **WHEN** all current and predecessor executions are positively accounted for and settled, but a historical verdict or phase route would fail a live transition check
- **THEN** ordinary close can release the claim and preserve the original results as evidence

### Requirement: Durable owner-closed reporting

Loop SHALL report `owner-closed` as a distinct disposition and show the stock execution status separately. The original identifiers, attempt, last phase, outcome or escalation payload, decision and evidence SHALL remain available for 30 days after closure, as set by the retention of closed handoffs.

#### Scenario: Inspect after starting new work or reloading

- **WHEN** the parent inspects the old handoff ID or its bound run ID after starting another change or reloading the plugin
- **THEN** status identifies the original change and attempt, last phase, original outcome or escalation payload and decision, including an unanswered decision
- **AND** the parent leads with `owner-closed`, distinguishes it from `confirmed-archive` and `owner-resolved`, and reports stock status separately, including `unavailable` when stock history cannot be read

#### Scenario: Repeat an owner control

- **WHEN** the owning parent repeats close or requests resume of the owner-closed handoff
- **THEN** it receives the same durable disposition with zero new submissions, workspace writes or changes to the recorded evidence

### Requirement: Supported BB runtime

Loop SHALL declare BB 0.52.0 and Plugin SDK 0.6.255 as its minimum supported versions. Before reserving or submitting a new run, Loop SHALL require the detected BB server version to be a release at or above 0.52.0. A prerelease or unreadable version SHALL NOT qualify. The submission gate SHALL apply before any resume scope decision or other resume mutation on that path.

#### Scenario: BB evaluates plugin compatibility

- **WHEN** BB checks the plugin manifest
- **THEN** BB 0.52.0 with SDK 0.6.255 satisfies the declared minimums and BB 0.51.x falls below them
- **AND** newer BB versions meeting the manifest floors can load Loop for inspection

#### Scenario: The BB server version is verified

- **WHEN** an otherwise eligible fresh start or owner resume would submit on a stock BB release 0.52.0 or newer
- **THEN** Loop proceeds through its existing checks and the winning reservation can submit once

#### Scenario: A new submission cannot qualify the server version

- **WHEN** a fresh start or an owner resume on the submission path observes a server version below 0.52.0 or a prerelease, or cannot read the version
- **THEN** Loop refuses the request with the detected version or an explicit unavailable lookup, the minimum supported version, and any claims retained by the affected handoff
- **AND** the refused request creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims

#### Scenario: An owner inspects existing work without submitting

- **WHEN** an owner asks for status, repeats an exact or qualifying alias start, or resumes an unbound, closed or archive-intent handoff
- **THEN** Loop returns the existing status under its normal proof rules, even if the server version is unsupported or unavailable
- **AND** the original saved acceptance or outcome remains available and the inspection makes zero new stock submissions
- **AND** stop remains available under its existing eligibility rules

#### Scenario: Dispatch cannot qualify a moved-environment resume rejection

- **GIVEN** verified admission allowed an owner resume to submit
- **WHEN** stock returns the moved-environment rejection and the dispatch-time check detects an unsupported BB version or cannot read the version
- **THEN** Loop keeps the resume pending and unbound, preserves predecessor evidence, and retains the checkout claim and any archive hold
- **AND** the pending submission diagnostic preserves the stock rejection text and reports the detected version or an explicit unavailable lookup, the minimum supported version, the handoff, its held checkout path, and any archive hold with its planning root

### Requirement: Failure attribution in parent status

For a bound run, ordinary Loop status and the originating parent’s completion report SHALL identify the stock run phase and any reported run error. They SHALL attribute any relevant call error, verdict and worker to the call that produced them. The owner SHALL receive available failure evidence while the handoff is open. Loop SHALL preserve exact stock errors and report a separate provider cause only with stock evidence of which turn caused the call's terminal failure.

#### Scenario: A worker fails inside Verify

- **WHEN** stock reports a provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the explicit resume or close controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** stock history records a clean Verify call followed by failure entering Archive before creation of an Archive call or worker
- **THEN** status and the completion report identify Archive as the failed phase, give the stock dispatch error and identify that no Archive worker started
- **AND** the prior acceptance and worker are attributed to Verify and a null run result does not hide the failed dispatch
- **WHEN** the same dispatch failure occurs before the first call of the run
- **THEN** the parent reports the failed phase and stock error with no worker or prior verdict attributed to it

#### Scenario: Outcome and execution have different meanings

- **WHEN** stock succeeds with an escalated or stopped Loop outcome, or an owner-closed handoff’s stock history later becomes unavailable
- **THEN** status preserves the Loop disposition, escalation payload or recorded closure evidence and reports stock status separately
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
- **THEN** status derives accepted rounds from existing evidence with phase, attempt, worker, call, destination outcome, reported finding locations and any stop reason
- **AND** sameWorkspace describes whether comparable checker fingerprints match and is null when that comparison is unavailable
- **AND** the display does not change routing, stored records or worker inputs, and a worker's reported location remains a claim

### Requirement: Isolated live checks
Apply, Repair and Verify assignments SHALL direct workers not to install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. Workers SHALL make live checks on isolated instances they start and stop themselves, or return `escalate` naming the check.

#### Scenario: A task needs a live check
- **WHEN** a worker needs to observe behavior in a running application
- **THEN** its assignment directs it to an isolated instance it starts and stops itself
- **AND** if no isolated instance can provide the observation, the worker returns `escalate` naming the check and leaves the owner's environment unchanged

### Requirement: Workers report only after their own commands exit

Workers SHALL not end a turn before calling `openspec_loop_phase` with a result. They SHALL split a command that cannot finish within the foreground limit, or wait for it in the same call; otherwise stop it and return `escalate` naming it. When a phase result returns a correction, the worker SHALL follow it and submit again in the same call.

#### Scenario: A check runs longer than the foreground limit

- **WHEN** a worker needs a test suite that runs longer than its foreground command limit
- **THEN** the worker runs it as smaller foreground commands, or runs it in the background and waits for it inside the same call
- **AND** the worker calls `openspec_loop_phase` with its result only after every command it started has exited

#### Scenario: A worker cannot wait for a command

- **WHEN** a command the worker started will not finish in this call
- **THEN** the worker stops it, returns `escalate` and names the stopped command and the checks it leaves unfinished

### Requirement: Phase results wait for the worker's background work

When a worker submits a phase `result` of any kind while BB reports live background tasks for that worker's thread, Loop SHALL refuse it with a correction naming each task by ID and description. Loop SHALL record nothing for a refused result: no outcome, no successor, no owner decision and no handoff change. When BB cannot list the tasks, Loop SHALL accept the result as before.

#### Scenario: A worker reports while its test suite runs in the background

- **GIVEN** an Apply worker has started its full test suite as a background task
- **WHEN** it submits an `escalate` result saying the suite has not finished
- **THEN** Loop refuses the result with a correction naming the running task and telling the worker to wait for it or stop it, then submit again in the same call
- **AND** Loop records no outcome and starts no successor for that call

#### Scenario: The worker submits again after its commands exit

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the task exits and the worker submits a `next` result in the same call
- **THEN** Loop accepts and records the result as it would any other result for that phase

#### Scenario: A worker stops a stuck command and reports blocked

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the worker stops the task and submits an `escalate` result naming it
- **THEN** Loop accepts the escalation and hands it to the parent with no automatic retry

#### Scenario: BB cannot list the worker's background tasks

- **WHEN** a worker submits a result and BB's background-task listing for its thread fails
- **THEN** Loop accepts the result without the background-task check
- **AND** writer settlement still checks that worker's background tasks before releasing the checkout

### Requirement: Settling reported as progress
After a stock run ends, Loop SHALL report a worker whose reporting turn or thread has not yet settled as `settling` in status, not as a blocker, for up to 10 minutes after the run ended. Settling SHALL become a settlement blocker when that window passes or the worker's lifecycle evidence conflicts.

#### Scenario: The run ends before the reporting turn
- **WHEN** stock reports the run terminal while its reporting worker's turn has started without a terminal outcome, or the worker thread is still active with no background task
- **THEN** status reports `settling` with the run, call and worker, and no settlement blocker
- **AND** a later status or `advance` rechecks the worker with no owner action while the window remains open
- **AND** the parent reports settling as progress without asking the owner to act

#### Scenario: Settling exceeds the window
- **WHEN** the worker has not settled 10 minutes after the run ended
- **THEN** status reports the settlement blocker with its existing run, call, worker and task details

#### Scenario: Lifecycle evidence conflicts
- **WHEN** the worker's lifecycle evidence conflicts, such as two terminal outcomes for one turn
- **THEN** status reports the settlement blocker immediately

### Requirement: Closeout card refresh

Loop SHALL refresh an owner's closeout card whenever it saves a handoff or preparation record that the owner holds. The refresh SHALL NOT depend on a timer or on the owner reading status.

#### Scenario: The owner answers a decision

- **GIVEN** the card shows a pending owner decision
- **WHEN** the owner records the answer through the CLI
- **THEN** the card refreshes and no longer shows that decision as pending

#### Scenario: A background step changes a record

- **WHEN** there is no worker tool call or explicit parent or owner command
- **THEN** no background step saves a record or triggers a card refresh

#### Scenario: A worker or archive settlement changes a record

- **WHEN** a phase worker's tool call or an explicit archive settlement saves a record the owner holds
- **THEN** the owner's card refreshes without any action from the owner or the parent agent

#### Scenario: The checkout is released

- **WHEN** Loop closes the owner's last open handoff or releases the owner's last active preparation
- **THEN** the card refreshes and is hidden

### Requirement: Stock dispatch coverage for settlement

For the bound run and its predecessors, the shared proof SHALL use independent stock evidence to account for every dispatch, including repairs, retries, and replacements. It SHALL link each dispatch to the exact run, call, worker, request, and settled turn or prove the worker received no executable work. It SHALL require positive stock proof of no work when no dispatch is recorded. Unqualified coverage gaps or conflicting evidence SHALL block ordinary resume and checkout release.

#### Scenario: An idle worker lacks the original dispatch lifecycle

- **GIVEN** stock identifies the worker for a failed call and retains a complete lifecycle for a later no-op on that idle worker
- **AND** the original dispatch's request, start, and outcome are absent from retained worker history, with no positive stock evidence that the worker never received executable work
- **WHEN** the owner requests ordinary resume
- **THEN** Loop identifies the implicated run, call, and worker and reports the missing dispatch or lifecycle evidence
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs

#### Scenario: A same-worker corrective or retry lifecycle is entirely absent

- **GIVEN** stock identifies the run, call, and idle worker and retains the original spawn and the later no-op lifecycles
- **WHEN** evidence leaves a possible same-worker corrective or retry dispatch unaccounted for
- **THEN** Loop identifies the implicated run, call, and worker and reports the missing coverage
- **AND** ordinary resume preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs
- **AND** the same gap keeps the checkout claim held during release checks

#### Scenario: An invalid result is rejected during the current turn

- **GIVEN** Loop rejects an invalid result in the current turn
- **WHEN** the worker corrects it in that call and all other settlement checks pass
- **THEN** the stock repair count remains zero and settlement is eligible
- **WHEN** stock reports a nonzero repair count, even without a visible additional request
- **THEN** the shared proof reports the run, call, worker and unexpected repair count, keeps the claims held and permits zero resume mutations or submissions

#### Scenario: Stock prunes resolved-item events while retaining settlement evidence

- **GIVEN** supported BB pruning leaves a sequence gap and the pinned retention contract and independent stock evidence account for all dispatches, request acceptances or rejections, turn lifecycles, and operations
- **WHEN** Loop checks settlement and the other settlement checks pass
- **THEN** the sparse history satisfies dispatch and turn coverage for ordinary resume and checkout release

#### Scenario: Sparse worker history lacks a request acceptance

- **GIVEN** a sparse history retains a dispatched request, the turn start and terminal outcome, and operation evidence, but lacks the exact request acceptance or an exact rejection
- **WHEN** Loop checks settlement
- **THEN** Loop identifies the implicated run, call, and worker and reports the missing acceptance evidence
- **AND** Loop preserves the handoff, claims, and accepted evidence, records no scope decision or attempt reservation, submits zero stock runs, and withholds checkout release

## ADDED Requirements

### Requirement: Three-destination phase outcomes
Loop SHALL accept a model phase result only as an object with `destination` equal to `next`, `iterate` or `escalate`, a nonblank `reason`, and optional `findings` and `checks`. Every `next` SHALL have zero findings; checker `iterate` SHALL have one or more; writer `iterate` is invalid. Loop SHALL validate the destination against the live phase, preserve the payload verbatim and use no prose for routing, permission, settlement or classification.

#### Scenario: A checker returns next
- **WHEN** Review or Verify returns `next` with zero findings and all code-owned gates hold
- **THEN** Review advances to Apply and Verify advances to Archive
- **AND** Loop stores the outcome and payload verbatim

#### Scenario: A checker returns iterate
- **WHEN** Review returns `iterate` with findings
- **THEN** Loop runs Revise, whose `next` returns to Review
- **WHEN** Verify returns `iterate` with findings
- **THEN** Loop runs Apply repair, whose `next` returns to Verify

#### Scenario: A writer returns next
- **WHEN** Revise returns `next` with zero findings
- **THEN** Loop runs a fresh independent Review
- **WHEN** Apply returns `next` with zero findings
- **THEN** Loop runs Verify

#### Scenario: A writer returns next with findings
- **WHEN** Revise or Apply returns `next` with a nonempty findings list
- **THEN** Loop returns a validation error to the same worker in the same call and records no result

#### Scenario: A writer tries to iterate
- **WHEN** Revise or Apply returns `iterate`
- **THEN** Loop returns a validation error to the same worker in the same call and records no result
- **AND** no successor phase is started

#### Scenario: A phase escalates
- **WHEN** any phase returns `escalate`
- **THEN** Loop records the outcome and ends the run with no successor
- **AND** the parent can read the complete payload verbatim

#### Scenario: A payload mentions a change without setting the destination
- **WHEN** a result mentions a plan revision or failure only inside `reason` or `findings`, while its `destination` is `next`
- **THEN** the text changes no routing, revision, retry or stop decision

#### Scenario: A contradictory checker result is rejected
- **WHEN** a checker returns `next` with one or more findings, or `iterate` with no findings
- **THEN** Loop returns the validation error to the same worker and records no result

#### Scenario: A worker sends unknown fields or the old verdict shape
- **WHEN** a result contains `kind`, `evidence`, `scope` or another field outside the strict schema
- **THEN** Loop returns a validation error to the same worker and records no result

#### Scenario: A decision or process report accompanies a non-escalation
- **WHEN** a worker sends `decision` or `processes` with `next` or `iterate`
- **THEN** Loop returns a validation error to the same worker and records no result

#### Scenario: Archive has no model destination to confirm success
- **WHEN** an Archive worker runs its helper and calls `observe`
- **THEN** only Loop's native disk observation and settlement proof can confirm the archive
- **AND** a model result from Archive can only report an escalation or block

### Requirement: Loop-owned phase transitions
Loop SHALL run one phase assignment per stock Workflows run and SHALL choose the next assignment from its saved acceptance and the fixed transition table. Workers SHALL NOT be required to copy a Loop-generated receipt or observation into stock.

#### Scenario: A saved acceptance advances despite a missing or altered stock result
- **WHEN** Loop has saved a valid phase acceptance for the exact live call, worker and phase, and the model's later stock result is missing, shortened, reworded or altered
- **THEN** Loop still identifies the saved acceptance from the matched run and starts or reports the phase fixed by the transition table after the normal settlement and input checks
- **AND** no authority is derived from the model's stock result

#### Scenario: Entry to each phase is fixed
- **WHEN** Loop reserves the successor of an accepted phase
- **THEN** Review `next` enters Apply, Review `iterate` enters Revise, Revise `next` enters Review, Apply `next` enters Verify, Verify `iterate` enters Apply repair, and Verify `next` enters Archive
- **AND** the worker assignment names only that fixed phase

#### Scenario: Only the current acceptance for the exact call is used
- **WHEN** a call has several saved acceptances, including superseded ones
- **THEN** `advance` selects the current non-superseded acceptance matching the exact run, attempt, phase, call and child
- **AND** it re-validates the selected result with `checkVerdict` and ignores older superseded entries

#### Scenario: The completed run is not the current binding
- **WHEN** `advance` receives a run ID that does not match the handoff's exact reservation, owner, environment, source, attempt and predecessor
- **THEN** Loop starts nothing and preserves the binding and claims

#### Scenario: A repeated or overlapping advance
- **WHEN** completion handling or `advance` is repeated for the same completed run
- **THEN** at most one successor is reserved and dispatched
- **AND** a delayed notice cannot advance a newer run

#### Scenario: No background mutation
- **WHEN** the plugin loads or a minute passes with an open handoff
- **THEN** Loop does not start, revise, retry, recover, bind or release a handoff in the background
- **AND** status and `advance` remain available when the owning parent invokes them

#### Scenario: Checker progress survives successor attempts
- **WHEN** a checker returns `iterate` and Loop starts the corrective phase as a later attempt
- **THEN** the checker's round count and last checked fingerprint are preserved across that transition
- **AND** eight rounds, or a repeated finding after a repair on the same fingerprint, forces a stop with the findings preserved
#### Scenario: A failed zero-call run does not reuse an earlier acceptance
- **WHEN** a successor stock run fails before creating any call and the handoff still holds an earlier accepted phase from the previous run
- **THEN** `advance` finds no acceptance for that run/attempt/call and starts nothing
- **AND** the owner sees the failure rather than a duplicate dispatch of the earlier destination

#### Scenario: A saved stop or contradictory result cannot advance
- **WHEN** the saved acceptance has a stop, blocker for the proposed destination, pending decision, unchecked revision before Apply, checker-progress stop or invalid destination/findings combination
- **THEN** `advance` reports the blocker and reserves no successor

#### Scenario: A Review finding requires further plan repair
- **WHEN** independent Review returns `iterate` on an owner-authorized revision or a plan with defects reported by native reassessment
- **THEN** after the normal clearance and progress checks Loop routes the finding to Revise and requires independent Review again before Apply
- **AND** an unavailable native reassessment stops the run even on `iterate`

#### Scenario: Archive intent is reconciled before a transition
- **WHEN** the completed run is an Archive run with an existing intent
- **THEN** `advance`/status reconciles the intent from disk observation and settlement before considering any model payload
- **AND** any saved escalation payload remains visible in the report


### Requirement: Typed process and permission evidence
Loop SHALL accept worker process evidence as typed process identifiers and SHALL derive permission scope from BB or host observations, never from worker-declared roots or an unrestricted flag.

#### Scenario: A worker sends natural-language process text
- **WHEN** an `escalate` result includes `processes: ["PID 1234 (vite)"]` instead of a typed process entry
- **THEN** Loop rejects the result in the same call with a validation error before saving any acceptance
- **AND** the worker can resubmit with a typed process identifier in the same call

#### Scenario: A worker claims an unrestricted policy
- **WHEN** a worker sends `unrestricted: true` or a root list to clearance
- **THEN** the input is rejected by the strict contract and grants no permission or clearance
- **AND** Loop checks host paths for exact resolution and accessibility and uses BB's permission state or native permission events; BB's inherited policy enforces actual tool permissions

#### Scenario: Host evidence disagrees with a worker report
- **WHEN** a worker reports a process that the host later observes exited, or omits a process that the host observes running
- **THEN** host-observed process and terminal evidence governs settlement
- **AND** worker reports remain supplemental evidence
#### Scenario: A native permission is pending or denied on a next result
- **WHEN** a worker submits `next` or `iterate` while BB reports a pending or denied native permission interaction for that call
- **THEN** Loop records a permission blocker and grants no continuation
- **AND** the original BB interaction or policy governs the action


### Requirement: Structured upstream failure evidence
Loop SHALL use structured BB event fields, machine error codes and provider metadata where the installed SDK provides them, and SHALL NOT infer retries, recovery or release from free-form wording. Where only a documented BB envelope exists, Loop SHALL match only that pinned envelope and fail closed otherwise.

#### Scenario: Upstream wording changes
- **WHEN** BB or a provider changes a corrective, archive, unknown-run, resume-rejection or provider error message without changing its machine code or event fields
- **THEN** Loop's decisions do not change where a structured field exists
- **AND** if the required structured field is unavailable, Loop reports the evidence as unavailable and keeps the hold without guessing

#### Scenario: Loop workers have no stock corrective turns
- **WHEN** a Loop worker ends its turn after calling `openspec_loop_phase`
- **THEN** its schema-less `agent()` call has zero Workflows corrective turns and zero Workflows `tell` requests
- **AND** any observed correction or nonzero repair count fails settlement closed with an explicit unsupported-evidence diagnostic

#### Scenario: A provider failure has structured metadata
- **WHEN** a terminal provider error carries an HTTP status, provider code or category
- **THEN** Loop uses those fields for display and any classification
- **AND** message text never upgrades an unknown error into an automatic retry

#### Scenario: The installed BB envelope has no machine code
- **WHEN** Loop must recognize an expired run, stock resume rejection, deleted owner or failed-call turn but the installed SDK exposes only diagnostic text
- **THEN** Loop matches only the documented supported-BB envelope and fails closed on any unrecognized wording
- **AND** status names the unavailable/unsupported envelope and preserves the handoff and claims

### Requirement: OpenSpec-owned plan and archive evidence
Loop SHALL derive task completion and plan meaning from OpenSpec's structured task output for active changes and SHALL canonicalize native archive output with one documented rule applied to expected and observed raw bytes, rather than a private Markdown interpretation.

#### Scenario: Equivalent task marker forms
- **WHEN** a worker writes an OpenSpec-recognized unchecked or checked task using a supported Markdown list form
- **THEN** OpenSpec's typed task output determines whether the task is done and which line it occupies
- **AND** marking that task done does not change the plan meaning or create a plan-revision decision

#### Scenario: A real plan meaning change
- **WHEN** planning content other than an allowed checkbox change differs from the reviewed plan
- **THEN** Loop detects the changed meaning and blocks automatic progress for a parent/owner decision
- **AND** it does not automatically route to Revise

#### Scenario: Archived, partial or synthetic snapshots
- **WHEN** `snapshot()` observes an archived change or a partial/synthetic workspace
- **THEN** it either materializes an active temporary copy for OpenSpec or deterministically hashes the archived bytes without requiring an active-change command
- **AND** tests can inject the OpenSpec command or task reader
- **AND** an active change whose task state cannot be read fails closed rather than using a private regex grammar

#### Scenario: Archive formatting differs benignly
- **WHEN** the archived spec main file differs from the expected inventory only by the documented formatting canonicalization
- **THEN** Loop compares the canonical digests computed from raw expected bytes at assessment time and raw observed bytes at observation time
- **AND** any other difference remains an inspection with both claims held

### Requirement: Decisions and escalation outcomes

The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption. An outstanding decision SHALL retain its ID and original evidence and block the next non-escalation phase until a fresh owner-authorized bound attempt receives the answer. Material changes SHALL also require Revise and independent Review.

#### Scenario: Worker needs fresh authorization
- **WHEN** a worker needs a new external write, additional permission, or a material scope decision
- **THEN** it returns `escalate` with the request; a routine/scope request uses `decision.kind`, and a native permission uses `decision.kind: "permission"` without creating an answerable Loop decision
- **AND** the parent identifies the requested action, why it is needed, and how the owner can answer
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
- **WHEN** a checker reports `iterate` after repair against the same checked workspace fingerprint, even with entirely different wording, or the bounded review budget is exhausted
- **THEN** Loop forces a stop before another repair or Archive, preserves the outstanding findings, and hands the result to the parent

#### Scenario: Apply retries while a decision is outstanding
- **GIVEN** Loop recorded a pending decision during a clearance request or when accepting an `escalate` result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance for every non-escalation phase and denies `advance`, and an earlier skill delivery cannot authorize new Apply work
- **AND** for a valid result submitted under an existing clearance, Loop preserves the submitted result and any valid process reports, records the blocker separately, and records zero new applied snapshots

#### Scenario: A pending decision blocks advance
- **WHEN** any non-escalation phase or `advance` is requested while an owner decision is pending
- **THEN** Loop refuses clearance or reserves no successor until the exact decision is answered and an explicit resume passes its checks

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** after the existing resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: An Apply or Repair completion has plan drift
- **WHEN** Apply or Repair submits a valid `next` result and Loop observes drift in planning content other than checkbox state or in relevant main specs against the reviewed inputs
- **THEN** Loop preserves the accepted `next` result and records the observed difference separately
- **AND** Loop does not automatically route to Revise, retry Apply, or advance to Verify or Archive. It records a parent/owner decision, and Verify remains ineligible until Revise and fresh independent Review clear the plan

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports `iterate`
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or successor attempt
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid `next` result with zero findings remains eligible on the same inputs

### Requirement: Owner run controls
The owner SHALL inspect, stop and explicitly resume a run through the trusted BB CLI in the parent thread. Loop SHALL use stock BB Workflows for execution, status, stop, history, completion and terminal-run resume, and SHALL NOT mutate handoffs or dispatch successors in the background. The parent SHALL advance a completed run from Loop's saved outcome on a completion notice. Continuation and resume SHALL verify current inputs and prove full settlement before mutating or submitting.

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
- **THEN** the winning reservation can submit once through the eligible ordinary route and retains the original failed call in its ancestry
- **AND** the preserved failure remains inspectable when a later clean verification and settled native archive allow the checkout to be released and reused

#### Scenario: Resume uses status for a handoff outside ordinary submission
- **WHEN** the owner requests resume of an unbound or closed handoff or a handoff with archive intent
- **THEN** Loop uses the existing owner status or archive reconciliation path and submits zero stock runs

#### Scenario: An archived failure has no verdict
- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, with no stock result and no saved continuation acceptance
- **WHEN** a unique accepted request and terminal failed turn explain the stock failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for retry clearance, explicit owner resume and checkout release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** missing, conflicting or changing worker evidence, an unresolved earlier or replacement worker or a possible later dispatch still blocks

#### Scenario: A stop competes with continuation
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
- **AND** a result saved before stock lost its reply is reused only from Loop's exact saved acceptance, and otherwise a fresh independent assessment runs

#### Scenario: Reassessment is interrupted again
- **GIVEN** an Apply that checked a box and partially edited the implementation, then failed without a verdict
- **WHEN** its retry or the fresh Review is also interrupted before a reusable result and the owner resumes again after a reload
- **THEN** the resumed attempt keeps the original interruption, the inputs last trusted before the first untrusted write and the outstanding findings, and the next writer still inspects the existing diff first
- **AND** the newly checked box is not treated as proof, and a fresh independent Verify remains required before archive
#### Scenario: Review follows an interrupted writer
- **WHEN** a Review follows an interrupted writer
- **THEN** Review `next` is its judgment that the remaining work is acceptable and in scope; Review returns `escalate` for uncertain or out-of-authority effects
- **AND** Loop independently applies its observed plan/main-spec drift veto, snapshots and native assessment

### Requirement: Verify-only owner action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the explicit Verify-only resume action supported by current evidence or the blocker that prevents it. Assessing the action SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

#### Scenario: Proven settlement and matching Apply
- **WHEN** the owner requests status and the shared settlement proof and strict Verify-only checkpoint checks pass
- **THEN** status identifies the matching accepted Apply and shows `bb openspec-loop resume <handoff> --verify-only --json` with the actual handoff ID
- **AND** the checkout remains held, and the action requires explicit owner invocation

#### Scenario: Another blocker takes precedence
- **WHEN** a known writer or retry remains, evidence is incomplete or ambiguous, or the accepted checkpoint no longer matches
- **THEN** status reports the relevant blocker and withholds the Verify-only action
- **AND** a known writer retains its available run, call, worker and task or process details so the owner can settle it and recheck
- **AND** a settled input mismatch directs the owner to the applicable ordinary resume or decision path

#### Scenario: Settlement is unavailable
- **WHEN** a known writer remains or the settlement evidence is missing or ambiguous
- **THEN** status identifies the implicated run, call, worker and available task, terminal session or process details even if ordinary settlement stops at a worker state error
- **AND** status withholds the Verify-only action and keeps the claims held

#### Scenario: Inspection preserves the decision boundary
- **WHEN** the owner inspects an eligible handoff repeatedly with unchanged evidence
- **THEN** status reports the same action and leaves the attempt, claims, recorded decisions and submission count unchanged
- **AND** any later resume checks the evidence again

#### Scenario: Durable handoff evidence changes during inspection
- **WHEN** the durable handoff evidence changes during assessment, including closure, intent or decisions, while the bound run and attempt remain the same
- **THEN** status withholds the recovery advice computed from the earlier evidence and shows recovery advice only if a fresh assessment supports it

### Requirement: Parent completion and advance

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. On completion the parent SHALL advance the completed run using its exact ID and report the successor or final disposition. Other terminal runs and unproven bindings use existing status paths.

#### Scenario: An active run is bound
- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent promptly reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the parent explains that BB will wake the originating thread when this phase finishes and that the parent will report final archive and release status or the blocker shown by Loop
- **AND** the parent surfaces the stock preview for that run when available
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while Workflows continues independently

#### Scenario: The owner requests monitoring or status
- **WHEN** the owner explicitly requests ongoing updates in chat while a run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the existing stock status and bounded history interfaces
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome
- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent issues the launch receipt and goes idle while Workflows continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** when BB delivers the matching completion notice, the parent runs `bb openspec-loop advance <completed-run-id> --json`, reports the launched successor or final disposition, and yields again

#### Scenario: The bound run is already terminal
- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: Submission is still unproven
- **WHEN** start or owner-authorized resume leaves the submission pending, including after a lost acknowledgement
- **THEN** the parent inspects the same handoff using status and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run

#### Scenario: A completion notice repeats or a successor already exists
- **WHEN** a completion arrives after Loop has already advanced that run
- **THEN** the parent reports the saved successor or final disposition, keeps original failures attributable and makes no additional launch

### Requirement: Open handoff closeout card
Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held, using only saved records. Loop SHALL hide the card when the thread owns none.

#### Scenario: An owner decision is pending
- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer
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

#### Scenario: A preparation holds the checkout
- **GIVEN** the parent owns an active preparation that is neither released nor promoted to a handoff
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as held for plan preparation

#### Scenario: Nothing is open
- **GIVEN** every handoff the parent owns is closed, including archived, owner-resolved, owner-closed and stale-released handoffs, and it owns no active preparation
- **WHEN** the parent thread's composer is shown
- **THEN** Loop shows no card

#### Scenario: A saved handoff has a quarantine or escalation
- **WHEN** a saved record has quarantine or escalation state
- **THEN** the card shows the applicable single hold reason and saved detail from its own fields
- **AND** it calls no stock or host service and offers no controls

### Requirement: Pinned planning and implementation locations
The loop SHALL operate on a pinned implementation checkout and a writable OpenSpec planning root using the built-in `spec-driven` schema contract, without asking a worker to declare or waive filesystem permissions.

#### Scenario: A store has no declared implementation repository
- **WHEN** the planning root is a store and OpenSpec cannot identify its implementation repository
- **THEN** the owner explicitly selects the pinned checkout before a worker can make workspace edits
- **AND** the loop checks the store's write access separately from the checkout's

#### Scenario: A required host path is unavailable
- **WHEN** the declared implementation repository differs from the pinned checkout, a required checkout or planning path is missing or inaccessible on the host, or the schema does not support the expected task or delta layout
- **THEN** the loop refuses before making workspace edits with a terminal diagnostic naming the path or contract
- **AND** no worker-reported root or `unrestricted` value can override that refusal

#### Scenario: A worker requests clearance
- **WHEN** a Revise, Apply or Archive assignment directs the worker to request begin clearance
- **THEN** the assignment names only the pinned workspace identifiers and never asks the worker for an `unrestricted` policy or a root list
- **AND** Loop checks the pinned paths on the host and uses BB's permission state or native permission interactions as the source of actual tool permission
- **AND** strict input validation rejects any removed root or unrestricted field in the same call

### Requirement: Direct Verify from saved Apply evidence
Loop SHALL allow an explicit owner resume, including `--verify-only`, to start a new independent Verify from a matching saved Apply acceptance after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance across the one-phase-per-run chain.

#### Scenario: An interrupted Verify qualifies for direct entry
- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock run ended in a failed live Verify before Loop accepted an outcome for that call
- **AND** Loop has a saved Apply acceptance for the exact successful predecessor run, attempt, call, worker and full snapshot fingerprint
- **AND** the current full snapshot matches that checkpoint, the workspace and change directory match their pinned identities, and the same owner answers are in force with no outstanding decision, revision or Review finding
- **WHEN** the owner requests ordinary resume or resume with `--verify-only` and the full settlement proof passes
- **THEN** the winning reservation submits one new stock attempt with the bound run as predecessor and a fresh live Verify as its first call
- **AND** if the current chain started at Verify, Loop can use the same accepted Apply only when the intervening phase runs form a proven direct Verify chain for that checkpoint with no intervening accepted Verify or Apply

#### Scenario: The settled handoff is ineligible for direct Verify
- **WHEN** the settlement proof passes but the checkpoint, inputs, identity, answers, or prior Verify disposition do not qualify for direct entry
- **THEN** ordinary resume follows its existing fixed routing, including independent Review and Apply for an existing implementation where allowed, and required owner decision or revision gates
- **AND** an explicit `--verify-only` request reports the mismatch and preserves the handoff, accepted evidence and claims with zero new reservations or submissions

#### Scenario: The first Verify requests clearance
- **WHEN** the live child of a bound direct Verify attempt requests its first clearance
- **THEN** Loop revalidates the exact failed predecessor, the saved Apply acceptance, the current full snapshot and pinned identity, and the same owner answers
- **AND** conflicting or missing evidence blocks clearance and Archive, preserves the claims, and starts no other route from the worker call
- **AND** checkpoint revalidation applies only to that first clearance; later fixed successor runs (repair Apply, re-Verify, Archive) get ordinary saved-acceptance and live-call checks

#### Scenario: A direct Verify needs repair
- **WHEN** a direct Verify run returns `iterate` with findings
- **THEN** Loop reserves a separate Apply repair run, whose `next` reserves a separate Verify run, and `next` from that Verify reserves Archive
- **AND** each transition requires the target phase's clearance gates and settlement proof; no phase sequence is assumed inside one stock call

#### Scenario: A direct Verify run fails before clearance
- **WHEN** a direct Verify run's initial worker fails before Loop grants clearance
- **THEN** a later clearance request revalidates the complete checkpoint, inputs, identity, answers and settlement before granting authority
- **AND** missing or conflicting proof keeps the claims held and starts no other route

#### Scenario: A later operation checks resume ancestry
- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later run takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor and workers alongside the other supported entries and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

### Requirement: Accepted evidence across phase runs
Loop SHALL keep the latest accepted outcome of each phase across all phase runs of a handoff and give that record to every later phase worker call. Each entry SHALL identify its phase, run, attempt, call, worker and whether the inputs it was accepted on still match the current inputs.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without serializing workspace or skill metadata, rechecks, prior evidence or owner answers
- **AND** successful begin supplies the workspace, selected skills, rechecks, prior outcomes and genuine owner answers once for the call, preserving the order of actual owner answers

#### Scenario: A later phase run follows an Apply acceptance
- **GIVEN** an earlier phase run's accepted Apply outcome records checks that passed
- **WHEN** a later Verify or successor run requests clearance
- **THEN** the call receives that outcome with its phase, run, attempt, call and input match
- **AND** the call does not treat the absence of that evidence from planning artifacts as missing evidence

#### Scenario: Loop restarts between phase runs
- **WHEN** Loop reloads a pending handoff
- **THEN** the accepted evidence record is intact and the next worker receives it

#### Scenario: A continuation needs earlier calls
- **WHEN** Loop reconstructs a decision, repair, resume or continuation after later calls have replaced the latest result
- **THEN** Loop supplies the relevant saved outcomes, including destination, reasons, findings and checks, with the original call identities and input matches
- **AND** only a saved acceptance matching the exact call supplies accepted evidence
- **AND** status distinguishes the raw stock result from the full accepted outcome

## REMOVED Requirements

### Requirement: Supported planning and implementation locations
**Reason**: The worker-declared writable-root scenarios are removed. Loop validates pinned host paths and relies on BB's permission enforcement.
**Migration**: Use the pinned checkout and planning root directly; no worker root or unrestricted input is accepted.

### Requirement: Direct Verify from accepted Apply evidence
**Reason**: The direct-Verify route is expressed across one-phase-per-run successors and saved Apply acceptances, not receipt comparisons and same-run call sequences.
**Migration**: Use explicit owner resume with `--verify-only` only when the saved Apply checkpoint qualifies; otherwise use ordinary resume.

### Requirement: Accepted evidence across steps and attempts
**Reason**: Phase transitions are separate one-phase stock runs; accepted evidence is retained across phase runs rather than within one multi-call attempt.
**Migration**: No migration is needed. Loop retains the latest saved outcome per phase across runs.

### Requirement: Owner closeout card
**Reason**: The card states changed with the removal of automatic revisions, recovery and background settlement.
**Migration**: The replacement `Open handoff closeout card` reads only the remaining saved records.

### Requirement: Decisions in the change thread
**Reason**: The three-destination outcome and escalation replace automatic plan revisions and retryable blocks while keeping pending human decisions and native permission handling.
**Migration**: Use `iterate` for a checker-requested corrective writer, `escalate` for a parent decision, and explicit owner answers and resume for authority.

### Requirement: Run control and recovery
**Reason**: Background reconciliation and automatic recovery are removed. Owner controls and explicit `advance` remain.
**Migration**: The parent runs `advance` from a completion notice and `resume`, `stop` or `close` on owner direction.

### Requirement: Owner-visible recovery action after a failed Verify
**Reason**: The requirement's scheduled recovery and missing-exit decision paths are removed. Explicit Verify-only resume advice remains.
**Migration**: Use the explicit Verify-only action when the strict checkpoint qualifies, otherwise resolve the reported settlement or input blocker and resume.

### Requirement: Parent returns after a bound workflow launch
**Reason**: The one-run-per-delivery model and automatic successors are replaced by one phase per run with Loop-owned transitions.
**Migration**: On each completion notice, the parent runs `advance <completed-run-id>` and reports the launched fixed phase or final disposition.

### Requirement: Owner acceptance of one missing command exit
**Reason**: Settlement no longer accepts a model- or owner-supplied exception to a missing command exit. A missing exit remains unsettled until independent evidence establishes it.
**Migration**: No migration or automatic recovery is provided. Existing handoffs remain inspectable and may be closed only under the ordinary settlement proof or explicit owner close rules.

### Requirement: Automatic recovery steps in status
**Reason**: Automatic retries and automatic revision steps are removed; Loop no longer starts work without an owner/parent command.
**Migration**: The parent reads the current handoff status and runs the explicit `advance`, `resume` or `answer` command for the next action.

### Requirement: Automatic plan revision within the approved scope
**Reason**: Plan changes are not routed automatically. Observed drift is a code-owned veto that requires a human/parent decision.
**Migration**: Use Revise after an owner decision; no automatic revision budget exists.

### Requirement: Review classifies plan revisions against the approved scope
**Reason**: The three-destination outcome replaces the separate scope classification field. Review expresses a beyond-scope judgment as `escalate` with the reason in the opaque payload.
**Migration**: Answer the parent decision and resume with Revise when a revised plan needs new authority.

### Requirement: Automatic retry of a failed worker call
**Reason**: Loop no longer retries failed worker calls automatically. A failed call ends the run and requires parent action.
**Migration**: Use explicit owner resume or close after inspecting the failure.

### Requirement: One fresh retry before a block reaches the owner
**Reason**: Retryable-block replacement is removed. A blocked worker ends its run; the owner/parent decides whether to resume.
**Migration**: Use explicit owner resume after resolving the block.

### Requirement: Recovery from an evidence-mismatch block
**Reason**: Receipt comparison no longer determines successor clearance; Loop advances from its saved acceptance.
**Migration**: No migration is required. Saved acceptances remain authoritative and can be advanced after settlement.

### Requirement: Completion-driven revision recovery
**Reason**: Automatic revision recovery is removed; general Loop-owned phase advancement replaces it.
**Migration**: Use `advance` on a completion notice for the fixed next phase, or explicit `resume` when an owner decision is needed.

### Requirement: Receipt-only result transport
**Reason**: Workers no longer copy a Loop-generated receipt or Archive observation into stock. Loop owns the saved acceptance and transition.
**Migration**: No migration is required for open handoffs; previous stock results remain available as historical evidence.
