# openspec-change-loop Specification

## Purpose

Let a change owner explore an idea in a BB thread, hand off an agreed scope, and follow one OpenSpec change through independent checks and archive.

## Requirements

### Requirement: Explicit handoff from exploration
An explicit delivery instruction for an agreed brief SHALL authorize the parent to prepare the intended change and submit it for independent Review through archive. Its artifacts SHALL carry the agreed scope, constraints and acceptance criteria. A bare direct start SHALL select the only active change in the resolved planning root.

#### Scenario: Exploration includes a probe
- **WHEN** a focused probe returns evidence during exploration and the owner continues discussing scope
- **THEN** the parent can use that evidence and write it into the plan without the loop creating a change or dispatching a worker

#### Scenario: Owner starts a run
- **WHEN** the owner starts an active change from a parent thread with a usable OpenSpec environment
- **THEN** the parent skill invokes the trusted BB CLI without requesting a second confirmation
- **AND** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID and can inspect stock progress or failure
- **AND** if stock dispatches a first worker, the independent reviewer begins in that environment
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection

#### Scenario: Owner names no change and one is active
- **WHEN** the owner starts without naming a change and the resolved planning root has exactly one active change
- **THEN** Loop starts that change as if the owner had named it, and the receipt names it

#### Scenario: Owner names no change and none or several are active
- **WHEN** the owner starts without naming a change and the resolved planning root has no active change or more than one
- **THEN** start refuses, lists the active change names when there are any, and asks the owner to name one or to write the plan first
- **AND** Loop creates no reservation, claim or stock submission

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open, including a start without a change name that resolves to the open handoff's change
- **THEN** the plugin returns the pending handoff while submission is unresolved or the same bound workflow ID once available, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero stock runs or workers

#### Scenario: Aliases and linked worktrees contend by physical root
- **WHEN** separate parents start simultaneously from environments or checkout options that resolve to the same Git worktree root on one host and plugin database
- **THEN** exactly one reservation can submit and only its bound first worker can obtain clearance, even when the requests use separate database connections
- **WHEN** the parents use different linked worktree roots without another parent, active-change or archive-hold conflict
- **THEN** each worktree can progress independently

#### Scenario: A claim appears during preflight
- **WHEN** a request reaches mutable preflight and another invocation reserves the conflicting claim before that preflight fails, including when the winner revises the plan
- **THEN** Loop returns the exact same-parent replay or the applicable ownership conflict from that reservation
- **AND** with no claim conflict the original preflight failure remains actionable

#### Scenario: A store remaps during admission
- **GIVEN** the early identity lookup sees one physical store and a later admission resolution selects a different physical store
- **WHEN** a peer in a different linked worktree claims the same active change in the second store and admission fails on that store before returning a workspace
- **THEN** Loop classifies the failure using the keys actually resolved for the failing check, reports the second store's active-change claim with the owning parent and inspection instructions, and dispatches no stock run

#### Scenario: The owner repeats start through an explicit checkout alias
- **GIVEN** an open handoff was requested with an explicit checkout path
- **WHEN** the same owner repeats the otherwise identical request with another explicit checkout path and a successful identity lookup matches the pinned host and complete canonical workspace
- **THEN** Loop returns the same pending handoff or bound run ID through status, preserves the original request, and creates zero reservations or submissions
- **AND** the submission version gate does not block this replay

#### Scenario: An alias retry cannot prove the same request and workspace
- **WHEN** an alias retry has a different owner, host, canonical workspace or other request option, lacks an explicit checkout in either request, or has only partial or failed workspace identity
- **THEN** the alias retry cannot replay the handoff and the existing ownership rules apply
- **AND** exact request replay still uses the stored request

#### Scenario: A delivery request reaches an ordinary parent
- **WHEN** a BB parent receives explicit authorization to deliver an agreed OpenSpec brief
- **THEN** the installed plugin supplies parent instructions to open the Loop skill and use its preparation or start command before editing
- **AND** phase workers receive their assigned worker protocol and independent clearance

#### Scenario: An agreed brief has no plan files
- **WHEN** the owner asks the parent to deliver an agreed outcome with constraints and acceptance criteria
- **THEN** the parent reserves the selected workspace and named change, reads native create instructions and creates the change through OpenSpec
- **AND** it prepares the missing artifacts in dependency order, respecting the selected root, schema, lifecycle instructions and existing content
- **AND** once the agreed scope is on disk it submits the exact change through ordinary admission and independent Review without asking for another delivery instruction

#### Scenario: A captured brief is incomplete
- **WHEN** the parent can establish that an existing partial plan is the one the owner authorized
- **THEN** it explicitly selects that plan, preserves its agreed content and completes the missing work in place
- **AND** if the selection or a material requirement is ambiguous, it asks the owner before changing the plan or submitting a workflow

#### Scenario: An unrelated change is the only active change
- **WHEN** a clearly distinct brief is authorized and there is one unrelated active change
- **THEN** the parent preserves the unrelated plan and explicitly prepares and starts the intended change by name

#### Scenario: The owner is exploring or only asks to capture the brief
- **WHEN** the owner continues discussion or authorizes capture only
- **THEN** the parent stays within that instruction and creates no delivery reservation or workflow
- **AND** discussion alone writes no planning files

### Requirement: Worker permissions
The loop SHALL use BB's inherited effective permission policy and give each assignment only the work authorized for that phase. It SHALL reject a checker verdict when the check changes its recorded inputs.

#### Scenario: The parent uses auto
- **WHEN** the owner starts from a Codex parent using `auto`
- **THEN** ordinary worker turns and retries use BB's inherited `auto` policy

#### Scenario: An action is outside the assignment
- **WHEN** a worker needs an action outside its authorized scope
- **THEN** the worker reports it to the parent before attempting it, even when the effective permission policy would allow it

#### Scenario: A checker may have modified its inputs
- **WHEN** a read-only checker returns and its recorded inputs have changed during its turn
- **THEN** the loop discards the verdict, surfaces the unexpected changes, and pauses if the checker may have made them

#### Scenario: An Apply or Repair worker receives an assignment
- **WHEN** Loop starts Apply or Repair
- **THEN** the assignment directs the worker to prefer available provider-native file-editing tools for authorized writes
- **AND** the assignment directs the worker to run checks separately in the foreground using direct commands or existing helpers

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

### Requirement: OpenSpec skill selection by worker phase

At use, Loop SHALL check the selected installed OpenSpec source against its pin and deliver the matching content before phase work. Each skill-backed worker SHALL read it and follow its instructions for the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment in a separate workflow call. Archive SHALL use the native CLI directly.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** a workflow starts a live Revise, Apply, repair or Verify call
- **THEN** the child receives the selected skill identity and named change, reads the checked source supplied by Loop, and carries out its instructions within the assignment
- **AND** each new round carries the findings, decisions and authorized work relevant to its phase

| Phase | Skill |
| --- | --- |
| Revise | `/openspec-update-change` |
| Apply and repair | `/openspec-apply-change` |
| Verify | `/openspec-verify-change` |

#### Scenario: Plan review or re-review is due

- **WHEN** a plan is handed off or revised
- **THEN** the independent reviewer receives a read-only plan review assignment for the named change and returns findings or clearance for that version

#### Scenario: A skill is unavailable

- **WHEN** the selected source is missing, unreadable or changed since admission
- **THEN** Loop blocks phase work before edits and identifies the phase, skill and reason

#### Scenario: A retry or reload occurs during closeout

- **WHEN** an Archive assignment is retried or recovered
- **THEN** the worker inspects verified evidence and disk before any further write
- **AND** the parent receives the classified closeout outcome, including when the earlier response was lost

#### Scenario: The worker opens the skill but omits an identity field
- **WHEN** a worker requests the selected source without supplying a path or digest
- **THEN** Loop checks the identity and digest itself and supplies the checked bytes, without asking for a worker digest or treating an acknowledgment as proof of reading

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

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand an active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection
- **AND** if stock dispatches a first worker, its assignment is independent Review
- **AND** that assignment identifies the selected artifacts

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks
- **AND** for a missing change, the reason tells the owner to write the plan in the parent first

#### Scenario: Ordinary start encounters a plan
- **WHEN** start encounters an existing change directory without a matching open run
- **THEN** Loop takes ownership of that plan only after every intake check passes

### Requirement: Ownership and review of a handed-off plan

Loop SHALL bind first Review clearance to the plan and canonical main-spec baseline used for strict validation, including across conflicting workspace claims and resume. Loop SHALL apply the existing exclusivity and review freshness rules before allowing Apply. Each revision SHALL have a focused author assignment distinct from its reviewer.

#### Scenario: Duplicate or conflicting intake
- **WHEN** the same parent repeats the same instruction and options for its open run, concurrently or after Revise has changed the artifacts
- **THEN** it sees the pending handoff or the same bound run ID before mutable plan checks, and at most one authorized first Review assignment
- **AND** a conflicting request or a competing parent claiming the checkout or change cannot displace the owning run

#### Scenario: Handoff mismatch before first Review dispatch
- **WHEN** Loop detects a mismatch with the accepted handoff before sending the first Review assignment
- **THEN** Loop pauses with the reason and withholds the assignment

#### Scenario: Handoff mismatch after dispatch
- **WHEN** the first reviewer receives the assignment and requests clearance before reading the plan, and the live inputs no longer match the handoff
- **THEN** Loop denies clearance and pauses with the reason, and the reviewer leaves the plan unread

#### Scenario: Review requests edits to an externally authored plan
- **WHEN** the independent reviewer reports actionable findings
- **THEN** a revision call updates the existing artifacts and an independent review call assesses the revision
- **AND** subsequent rounds carry the findings and evidence forward, and first Apply requires a clean review with tracking still eligible

#### Scenario: A prior review becomes stale
- **WHEN** the plan or other reviewed inputs change after a clean Review and before the first Apply receives write clearance
- **THEN** the changed inputs require fresh independent Review before implementation edits can begin

#### Scenario: Restart after accepting the handoff
- **WHEN** BB restarts after the handoff is recorded but before the first Review settles
- **THEN** if the run has a verified binding, Loop reconciles it using the recorded handoff, preserves the accepted inputs, and uses stock workflow history to recover any Review assignment and identify completed calls
- **AND** while the reservation remains unresolved, Loop returns the same pending handoff and its blocker, dispatches no additional run, and binds through discovery only when stock history proves retention and listing coverage and identifies a unique exact match

### Requirement: Worker thread titles at creation

When creating a worker, Loop SHALL set its title to the assigned one-word action followed by a colon, one ASCII space and the run’s exact change name. The display label SHALL apply only at creation and SHALL preserve the worker’s phase and existing role identifiers.

#### Scenario: New workers for a named change

- **WHEN** a handed-off plan for `return-after-workflow-handoff` passes its first Review and Verify and proceeds to native archive
- **THEN** the worker titles appear in dispatch order
  1. `Review: return-after-workflow-handoff`
  2. `Apply: return-after-workflow-handoff`
  3. `Verify: return-after-workflow-handoff`
  4. `Archive: return-after-workflow-handoff`

#### Scenario: Review and revise a validated existing plan

- **WHEN** a validated existing plan for `return-after-workflow-handoff` enters the loop
- **THEN** its first worker is titled `Review: return-after-workflow-handoff`
- **WHEN** that Review returns actionable findings
- **THEN** the revision worker is titled `Revise: return-after-workflow-handoff` and the independent reviewer that follows is titled `Review: return-after-workflow-handoff`

#### Scenario: Repair a verification finding

- **WHEN** an Apply assignment receives outstanding Verify findings for `return-after-workflow-handoff`, either directly from Verify or carried into a resumed run
- **THEN** its worker is titled `Repair: return-after-workflow-handoff`
- **AND** the independent recheck is titled `Verify: return-after-workflow-handoff` and a subsequent fresh archive assignment is titled `Archive: return-after-workflow-handoff`

#### Scenario: Inspect an earlier archive attempt

- **WHEN** the workflow dispatches an Archive worker specifically to observe an earlier attempt for `return-after-workflow-handoff`
- **THEN** its title is `Inspect: return-after-workflow-handoff` and the assignment performs zero new native archive invocations
- **WHEN** the owner resumes a bound handoff with a recorded archive intent and Loop reconciles through owner status
- **THEN** no new worker appears
- **AND** `Confirmed archive` and `Owner inspection` remain outcomes of closeout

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

### Requirement: Stock CLI invocation context and errors
Loop SHALL use the loopback plugin CLI route for validation, every history page, and stop regardless of server PATH or BB CLI selection. Those commands, submission, and any listing used for discovery SHALL use the handoff's project and owning thread context on the intended loopback server. Discovery SHALL require proof of retention and listing coverage. Loop SHALL preserve stock results, report nonzero command exits as failures, and dispatch each requested command once.

#### Scenario: Controls run under a different ambient context
- **WHEN** validation, paginated history or stop runs with different server, project or thread values in the ambient environment
- **THEN** each command receives the intended loopback URL, project and owner, and history continues to return records across JSONL pages
- **AND** if Loop dispatches listing for discovery, it uses the intended loopback URL, project and owner, and discovery still requires proof of retention and listing coverage

#### Scenario: A dispatched stop fails
- **WHEN** stock BB Workflows reports a failure for a dispatched stop
- **THEN** Loop reports that failure and issues zero additional stop commands

#### Scenario: No Node or BB CLI on the server PATH
- **WHEN** the server's PATH resolves neither Node nor a BB CLI and Loop validates the full packaged workflow source, stops an active run, and reads that run's complete history across multiple pages
- **THEN** stock BB Workflows receives the complete source as one argument, Loop returns the stock stop result, and Loop's strict history reader returns all calls for the terminal run

#### Scenario: The route reports a failed command
- **WHEN** the loopback route answers a validation, history or stop request with a nonzero command exit code
- **THEN** Loop reports that command as failed with the stock diagnostic and does not treat its output as a result

#### Scenario: The route does not answer
- **WHEN** a validation, history or stop request receives no response within 30 seconds, or the route responds with a non-success HTTP status
- **THEN** Loop reports which stock command failed and why

#### Scenario: An owner stop dispatches a stock request successfully

- **WHEN** an owner stop sends a cancellation and receives a successful stock reply for its current request, including an eligible retry of a failed dispatch
- **THEN** Loop SHALL return the stock response fields, including the actual top-level `stopped` value when supplied, alongside its current handoff report
- **AND** a failure or a request that sends nothing SHALL report its own current state without inventing success or replaying a previous reply
- **AND** an acknowledged cancellation is not sent again, a late answer cannot replace newer state and ordinary status retains its existing contract

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

#### Scenario: A handoff is quarantined
- **WHEN** a dispatched submission still lacks a trusted acknowledgement and exact completion evidence after its lease expired and a reconciliation recheck found none, or an acknowledged run's verification finds a conflicting identity
- **THEN** Loop records a quarantine naming the reason, the missing evidence and the recheck route, withholds further clearance and automatic submissions, and preserves the handoff, checkout, change and any archive hold across restart
- **AND** exact evidence that arrives later binds or restores through the existing reconciliation and is recorded as restored proof without reactivating delivery, and only an explicit owner resume with restored proof reactivates it
- **AND** every exact restoration records restored proof and keeps the quarantine, whether a verified late acknowledgement or exact completion notice binds the run or a definitive stock rejection restores the predecessor
- **AND** the quarantine stays through failed or ineligible explicit resumes and is removed only in the transaction that commits an eligible explicit resume
- **AND** the same parent can prepare or start one unrelated delivery only on a proven independent canonical checkout, change directory and physical planning root
- **AND** aliasing, nesting, overlap or missing identity denies the new admission, and an exact replay still identifies the quarantined handoff
- **AND** independence compares whole path segments in both directions and requires every compared path to be absolute, nonblank and canonical, so a name that only begins with two dots is not outside and a blank or relative path denies
- **AND** an exact prepare replay of the quarantined handoff's promoted request and agreed brief identifies it even while the same parent has an unrelated active preparation, which stays unchanged and still refuses a different brief

#### Scenario: The parent has multiple open records
- **WHEN** the parent requests status without an identifier and multiple records are open, counting an active preparation
- **THEN** Loop identifies each record and its state without rechecking or selecting an arbitrary recovery target
- **AND** controls require the exact target, rechecking cannot itself submit, and explicit resume of a quarantined handoff requires restored proof and no competing active delivery or preparation by the same parent

### Requirement: Exact abandonment of an unbound initial submission

On explicit owner instruction, the owning parent SHALL be able to issue `bb openspec-loop close <handoff> --abandon-unbound <attempt>`. A successful abandonment SHALL record durable `owner-closed` with submission outcome unknown and release only that reservation.

#### Scenario: The initial launch outcome is unknown

- **WHEN** the exact initial reservation is open, has no predecessor, binding, clearance, execution evidence or archive intent, and the owning parent requests abandonment by handoff and attempt
- **THEN** Loop records the unknown submission outcome, closes the claim and permits a fresh start
- **AND** the old handoff and attempt remain inspectable for 30 days after closure, including after re-acquisition, reload and stock history expiry, as set by the retention of closed handoffs

#### Scenario: Binding races abandonment

- **WHEN** a unique stock match is being bound while the owning parent requests exact abandonment
- **THEN** if binding commits first, abandonment is refused and normal settlement governs
- **AND** if abandonment commits first, even a delayed successful stock launch cannot bind or obtain Loop write authority or affect a new claim

#### Scenario: Abandonment is ineligible

- **WHEN** a request uses a wrong parent, handoff or attempt, identifies an unbound resume, or encounters a binding, clearance, execution evidence or intent
- **THEN** Loop refuses abandonment and preserves the claim and evidence
- **AND** an unbound resume remains on the inspection path because predecessor work exists

### Requirement: Writer settlement before checkout release
For any bound handoff, Loop SHALL release checkout ownership only after accounting for the exact run, its complete terminal resume ancestry and all prior authorized writers through the shared settlement proof. Normal close, confirmed archive release and explicit inspected resolution SHALL use this rule. Terminal stock status, a superseded attempt and elapsed time alone are insufficient.

Only an open, unresolved and unconfirmed handoff SHALL be eligible for inspected resolution.

#### Scenario: A prior command outlives its authorization
- **WHEN** a current or predecessor worker, including a hidden or replaced worker, still has queued work, a pending or resolving interaction, active background work or a known command that is live or remains uncertain under the shared settlement proof
- **THEN** Loop retains ownership and identifies the relevant run, worker or process on the pinned host
- **AND** an inspected resolution also retains the archive hold until settlement and exact observation are established

#### Scenario: Replay and retry coverage are uncertain
- **WHEN** a bound handoff cannot account for every relevant call, worker or retry, or cannot prove a workerless cached call derives from accounted-for execution
- **THEN** checkout release is withheld until positive settlement evidence is available

#### Scenario: An inspection survives archive confirmation or closure
- **GIVEN** resolution can commit only after settlement and disk re-observation against the unchanged durable handoff with its exact attempt, intent and recorded observation
- **WHEN** an inspected resolution races archive confirmation and confirmation commits first, or an owner repeats resolution for a closed handoff
- **THEN** Loop preserves the winning disposition and evidence and performs no release through inspected resolution, even if disk matches the old observation again
- **AND** an open confirmed archive keeps its exact hold until confirmed archive settlement releases it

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

### Requirement: Complete worker discovery for checkout release

Loop SHALL establish complete worker coverage across the bound run and its resume ancestry before any operation releases the checkout. Loop SHALL discover live and archived Workflows workers, including hidden workers, through one project-wide inventory. When paged discovery leaves coverage uncertain, Loop SHALL identify the inventory gap and retain the checkout claim and any archive hold.

#### Scenario: A replacement worker appears after the first page

- **GIVEN** a settled run has a predecessor with a hidden, archived replacement worker on a later page of a multi-page inventory
- **WHEN** the owner requests release while that worker has a running command
- **THEN** Loop identifies the blocking predecessor, call and worker and retains the claim
- **WHEN** discovery accounts for every worker and all settlement and operation-specific checks subsequently pass
- **THEN** the requested release can complete

#### Scenario: An earlier worker changes archive state during close

- **GIVEN** a hidden earlier Workflows worker for the bound run or a predecessor has unresolved retry work and is absent from the attached worker and saved writer records
- **WHEN** the owner requests close while that worker is live, while it is archived, or across either archive transition during discovery
- **THEN** with complete inventory coverage, Loop accounts for the same worker and reports its unresolved work
- **AND** the durable checkout claim remains held and a conflicting start is refused

#### Scenario: A page boundary moves during discovery

- **WHEN** an unrelated thread changes position between page reads and a relevant worker can be skipped, even if the returned IDs are distinct
- **THEN** Loop independently accounts for the complete inventory before proceeding or reports a coverage blocker and retains ownership
- **AND** ordinary close, confirmed archive release and inspected resolution all require that proof

#### Scenario: An effective page limit can hide workers

- **WHEN** a capped first page appears short relative to the requested limit, or a capped membership witness returns the same distinct IDs as a scan that skipped a worker
- **THEN** Loop accepts completeness only if the response is below an established effective limit or independent evidence proves complete membership
- **AND** without that proof Loop reports a coverage blocker and retains the checkout claim and any archive hold

#### Scenario: Worker inventory cannot qualify the server version

- **WHEN** settlement reaches worker inventory proof and the detected BB server version is below 0.52.0 or a prerelease, so the stock list contract is unsupported, or the version cannot be read
- **THEN** Loop reports the inventory blocker with the detected version or an explicit unavailable lookup, the verified version, the handoff, the held checkout and any archive hold
- **AND** it preserves the claims and any already recorded outcome

### Requirement: Background task identification during settlement

The release recheck SHALL freshly observe each worker’s background commands, agents and local workflow tasks, even after a quiet inventory. For any blocking activity in discovery or recheck, Loop SHALL report the run, call, worker and available task IDs and descriptions. Loop SHALL retain the checkout claim and any archive hold if the recheck finds activity or settlement is uncertain. Inspection SHALL leave task control to the owner.

#### Scenario: An idle worker still has a background command

- **WHEN** settlement detects a running background command on an idle worker and BB supplies its task details
- **THEN** the owner receives the blocking worker ID, task item ID and description and can inspect the task in BB
- **AND** Loop retains the claim and issues no stop command

#### Scenario: A worker has an active local workflow task

- **WHEN** BB reports a positive active workflow count for a worker and supplies the blocking local workflow task’s details
- **THEN** the owner receives the run, call, worker ID, task item ID and description
- **AND** Loop retains the claim and sends no task-stop request

#### Scenario: Background activity first appears during the worker recheck

- **WHEN** the inventory reports zero activity and the per-worker recheck first observes a positive background-task count
- **THEN** Loop reports the observed activity with the run, call, worker and any available task item IDs and descriptions
- **AND** Loop retains the claim and sends no task-stop request

#### Scenario: An idle worker starts a local workflow task after inventory

- **GIVEN** inventory reports zero background activity and the worker remains idle with zero active background agents
- **WHEN** a local workflow task becomes active before the release recheck
- **THEN** the fresh recheck identifies the run, call, worker ID and the task item ID and description when BB supplies them
- **AND** Loop retains the checkout claim and any archive hold and sends no task-stop request

#### Scenario: Background task coverage is unavailable during the worker recheck

- **GIVEN** inventory reports zero background activity
- **WHEN** the fresh recheck fails to establish coverage of commands, agents and local workflow tasks for a worker
- **THEN** Loop identifies the unavailable settlement evidence and the worker and retains the checkout claim and any archive hold
- **AND** Loop sends no task-stop request

#### Scenario: Task detail disappears during inspection

- **WHEN** BB reports background activity and the follow-up detail lookup fails or returns no matching task
- **THEN** Loop identifies the observed activity and worker, reports that details are unavailable and retains the claim for this check
- **AND** a later settlement check can release ownership only after the worker and previously authorized processes meet the usual settlement requirements

### Requirement: Worker turn coverage for settlement

The shared settlement proof SHALL account for all implicated worker requests and turns using complete stock history. Every accepted request and every evidenced turn SHALL have a matching start and consistent terminal outcome for the same worker, provider session, and turn. An unstarted request SHALL have an exact stock rejection with no evidence of acceptance or execution. Turn evidence SHALL accompany independent operation and process settlement evidence.

#### Scenario: An idle worker has an unproven earlier turn

- **GIVEN** an implicated worker is idle after a later completed turn and has no unmatched foreground items
- **WHEN** the owner requests ordinary resume and the stock history lacks a matching terminal outcome for an earlier turn or contains conflicting evidence about that turn
- **THEN** Loop identifies the implicated run, call, and worker and reports the turn evidence gap or conflict
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs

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

### Requirement: Final terminal-session inventory for settlement

The shared proof SHALL reread the stock terminal-session inventory for every implicated worker in the final worker recheck after the final background-task read and the event-history recheck. An incomplete inventory or live terminal SHALL block ordinary resume and checkout release.

#### Scenario: A terminal session appears during the final worker recheck

- **GIVEN** the initial terminal inventory is empty
- **WHEN** a terminal session becomes live during the final background-task read and the worker event tail stays stable
- **THEN** the final terminal read detects the live session and Loop identifies the implicated run, call, worker, and terminal
- **AND** Loop preserves the handoff, claims, and accepted evidence, records no scope decision or attempt reservation, submits zero stock runs, and withholds checkout release

### Requirement: Settlement of unresolved corrective sends

The shared proof SHALL require positive stock evidence that an unresolved repair obligation can no longer dispatch before treating a complete dispatch window as proof that no request was sent. An unknown send outcome SHALL block ordinary resume and checkout release.

#### Scenario: A corrective send can still record a request

- **GIVEN** stock reports a terminal run and call and an increased repair counter, while a corrective send is held before recording its request
- **AND** the worker appears idle, its queue is empty, and complete retained history has a stable event tail
- **WHEN** the owner requests ordinary resume without positive stock evidence that the corrective send can no longer dispatch
- **THEN** Loop identifies the implicated run, call, and worker and reports the unresolved corrective send
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs
- **AND** the checkout remains claimed during release checks

### Requirement: Settlement of automatic same-worker retries

The shared proof SHALL require positive stock evidence that the automatic retry path for each implicated failed request can no longer enqueue or dispatch. It SHALL account for every retry already queued or dispatched, including delivery and turn settlement where applicable. Unproven retry closure or unaccounted retry work SHALL block ordinary resume and checkout release.

#### Scenario: An automatic retry can still enqueue or dispatch

- **GIVEN** stock reports a terminal run and call and an automatic retry for the failed request is held after failed-request validation and before recording a queue entry or request
- **AND** the worker is idle after a later completed turn, with an empty queue, an absent or older retry decision, and complete retained history through a stable tail
- **WHEN** the owner requests ordinary resume without positive stock evidence that the automatic retry path can no longer enqueue or dispatch
- **THEN** Loop identifies the implicated run, call, and worker and reports the unresolved automatic retry
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs
- **AND** the checkout remains claimed during release checks

### Requirement: Settlement of stock restart continuations

The shared proof SHALL require positive stock evidence that host-daemon restart continuations for every implicated worker can no longer enqueue or dispatch, including continuations of completed or interrupted requests. It SHALL account for every continuation already queued or dispatched, including delivery and turn settlement where applicable. Unproven closure or unaccounted continuation work SHALL block ordinary resume and checkout release.

#### Scenario: A stock restart continuation can still enqueue or dispatch

- **GIVEN** the bound run and call are terminal and a stock restart continuation of a completed or interrupted request is held before recording a queue entry or request
- **AND** the implicated worker is otherwise settled, with an empty queue, complete retained history through a stable tail, and no provider-retry decision for the continuation
- **WHEN** the owner requests ordinary resume without positive stock evidence that the continuation can no longer enqueue or dispatch
- **THEN** Loop identifies the implicated run, call, and worker and reports the unresolved restart continuation
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero stock runs
- **AND** the checkout remains claimed during release checks

### Requirement: Per-project phase model preferences

Loop SHALL offer an optional provider, model, reasoning and speed tier selection for each of the five phases in BB’s OpenSpec Loop settings, for all projects and for each BB project. Preferences SHALL persist across reloads. At handoff start each phase SHALL use the starting project’s selection, else the all-projects selection, else stock BB’s effective inherited selection from the starting thread, subject to explicit acceptance at admission.

#### Scenario: Set and clear a phase override across projects

- **WHEN** a user opens Loop settings for the first time
- **THEN** the scope is All projects and each of the five phases shows “Starting thread”
- **WHEN** the user chooses Verify, picks a complete selection from BB’s model picker, reloads settings and starts new handoffs in two projects that have no project overrides
- **THEN** both handoffs use the saved Verify selection and each inherits its own starting thread for the other four phases
- **WHEN** the user clears Verify
- **THEN** settings show “Starting thread” for Verify and the next handoff uses its own starting selection for that phase

#### Scenario: A project override takes precedence for one phase

- **GIVEN** All projects has saved Review and Apply selections
- **WHEN** the user opens the Scope list
- **THEN** it lists All projects and every BB project, including personal projects, with each project’s override count
- **WHEN** the user selects project P
- **THEN** Review and Apply show the All projects selections, marked as inherited
- **WHEN** the user picks a different Review selection for P
- **THEN** the Scope list shows one override for P
- **AND** a new handoff started in P uses P’s Review selection and the All projects Apply selection
- **AND** a new handoff started in another project uses the All projects selections for both phases
- **WHEN** the user clears P’s Review selection
- **THEN** the next handoff started in P uses the All projects Review selection

#### Scenario: All phases sets a whole scope at once

- **WHEN** the user picks a selection in the All phases row of a scope
- **THEN** all five phases in that scope save that selection and other scopes are unchanged
- **WHEN** the user clears the All phases row
- **THEN** every phase in that scope returns to inheritance

#### Scenario: Choose saves a default immediately

- **WHEN** the user selects Choose on a phase that has no All projects selection
- **THEN** Loop saves BB’s default selection as that phase’s override without a further confirmation and shows it in the picker

#### Scenario: An out-of-date saved selection is not replaced silently

- **GIVEN** a saved selection names a model, reasoning level or speed tier that BB no longer offers
- **WHEN** the user opens settings and BB’s picker offers a replacement before the user interacts with that row
- **THEN** Loop keeps the saved selection and shows a warning on that row naming the saved and replacement selections
- **WHEN** the user picks a selection in that row
- **THEN** Loop saves it and removes the warning

#### Scenario: A saved speed tier is kept but not dispatched

- **GIVEN** a phase’s saved selection includes a speed tier
- **WHEN** a handoff dispatches that phase through stock BB that accepts only a provider, model and reasoning level for workers
- **THEN** the worker receives the saved provider, model and reasoning level without the speed tier
- **AND** settings show the saved tier and state that Loop does not use it yet

#### Scenario: An invalid edit is rejected

- **WHEN** a settings write names an unknown phase or project or supplies a partial or malformed selection
- **THEN** Loop reports the error and retains the previously saved preferences

### Requirement: Tier-less saved selection comparison

A saved selection that names no speed tier SHALL compare as the provider default tier rather than as a distinct or missing value.

#### Scenario: A tier-less saved selection reconciled to the default is not out of date

- **GIVEN** a saved selection for a phase names a provider, model and reasoning level but no speed tier
- **WHEN** the user opens settings and BB's picker reconciles the saved selection to the same provider, model and reasoning level with the default speed tier before the user interacts with that row
- **THEN** Loop shows no warning on that row and does not offer the reconciled value as a replacement
- **WHEN** every phase in the scope carries a tier-less record for the same provider, model and reasoning level
- **THEN** the All phases row reads as one shared selection rather than `Phases differ`

#### Scenario: A saved non-default tier receding to the default still warns

- **GIVEN** a saved selection for a phase names a non-default speed tier
- **WHEN** the user opens settings and BB's picker offers the same provider, model and reasoning level with the default speed tier before the user interacts with that row
- **THEN** Loop keeps the saved selection and shows a warning on that row naming the saved and replacement selections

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

### Requirement: Isolated live checks
Apply, Repair and Verify assignments SHALL direct workers not to install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. Workers SHALL make live checks on isolated instances they start and stop themselves, or return `escalate` naming the check.

#### Scenario: A task needs a live check
- **WHEN** a worker needs to observe behavior in a running application
- **THEN** its assignment directs it to an isolated instance it starts and stops itself
- **AND** if no isolated instance can provide the observation, the worker returns `escalate` naming the check and leaves the owner's environment unchanged

### Requirement: Review checks the plan against phase rules
Review SHALL report as findings any tracked task that requires Apply to edit planning artifacts beyond marking its checkbox, and any tracked task whose acceptance needs the change to be archived first. Revise assignments SHALL direct writers to plan within these rules.

#### Scenario: A task asks Apply to record results in a planning artifact
- **WHEN** a tracked task directs Apply to write its results into the proposal, design, spec deltas or task wording
- **THEN** Review reports a finding with the task's location and the expected correction: Apply reports the result in its phase result

#### Scenario: A tracked check passes only after archive
- **WHEN** a tracked task requires a check that can pass only once archive has updated the main specs
- **THEN** Review reports a finding with the expected correction: sequence the work so the check passes before archive, or move the check to the plan's workflow follow-up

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

### Requirement: Supported OpenSpec CLI

Loop SHALL support only the standalone OpenSpec binary from the official installer on macOS and Linux, at version 2.3.0 or newer. Before any reservation, submission or resume mutation, Loop SHALL check that the `openspec` on the BB host's PATH is a binary, not a script, with a supported version. A refused start or resume SHALL create zero reservations, submissions, scope decisions or changes to the saved handoff and its claims.

#### Scenario: The host resolves a supported binary

- **WHEN** a fresh start or an owner resume on the submission path finds a standalone OpenSpec binary reporting 2.3.0 or newer on the BB host's PATH
- **THEN** Loop proceeds through its existing checks

#### Scenario: OpenSpec is missing from the host's PATH

- **WHEN** a fresh start or an owner resume on the submission path finds no `openspec` on the BB host's PATH
- **THEN** the check runs before any resume scope decision or other resume mutation, and Loop creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims
- **AND** the error names the PATH it searched, gives the official installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`, and says to restart BB when the installer's folder was not on PATH when BB started

#### Scenario: The resolved OpenSpec is not a supported binary

- **WHEN** the resolved `openspec` is a script, such as an npm-installed command, or reports a version below 2.3.0 or one Loop cannot read
- **THEN** the check runs before any resume scope decision or other resume mutation, and Loop creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims
- **AND** the error names the resolved path and the version it found, states the 2.3.0 minimum and gives the official installer command

#### Scenario: OpenSpec disappears during a run

- **WHEN** a host OpenSpec command for an open handoff cannot find `openspec`
- **THEN** the command fails with the same installer guidance instead of a bare spawn error
- **AND** the handoff stays held and resumable under the existing recovery rules

### Requirement: Retention of closed handoffs

Loop SHALL record when each handoff closes and SHALL delete a closed handoff 30 days after it closed. Loop SHALL never delete an open handoff or a handoff that an archive hold references. Deleting a handoff SHALL release no claim and change no other handoff. After deletion, Loop SHALL report the handoff ID and its run IDs as unknown.

#### Scenario: A handoff closed more than 30 days ago is deleted

- **GIVEN** a handoff closed by confirmed archive, owner resolution, owner close or abandonment more than 30 days ago
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop deletes that handoff
- **AND** a later `status`, `close` or `resume` for its handoff ID or run ID reports an unknown handoff with zero submissions and no workspace writes

#### Scenario: A recently closed handoff is kept

- **GIVEN** a handoff that closed 30 days ago or less
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop keeps it, and status still reports its recorded disposition and evidence

#### Scenario: An open handoff is never deleted

- **GIVEN** an open handoff reserved more than 30 days ago, bound or unbound
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop keeps the handoff and its checkout claim

#### Scenario: Deletion cannot let a stale archive gate pass

- **GIVEN** an archive gate has read the shared spec root's state and a peer then completes a closeout on the same root
- **WHEN** Loop deletes an older closed handoff with an archive intent on that root before the gate reserves its intent
- **THEN** the gate still detects the peer closeout and authorizes no native invocation

### Requirement: Worker stops on refused clearance

Loop SHALL record a begin refusal at its source. A refused worker SHALL stop without edits or copying the error to stock. The refusal SHALL confer no authority. Before granting clearance, Loop SHALL use complete worker discovery and require sufficient stock evidence to rule out another worker for the bound run.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops without writing and without submitting a stock result, and no clearance, writer grant or accepted outcome follows from the refusal

#### Scenario: An earlier worker lacks attribution at replacement clearance

- **GIVEN** the replacement is the attached live Apply worker, the call reports zero provider retries, and the project inventory contains an earlier worker of the same owner
- **WHEN** the metadata response for the replacement check omits the earlier worker's row even though its ID was requested and complete metadata is available to the later predecessor settlement check
- **THEN** Loop records the refusal with the implicated worker and any known run or call, preserves the checkout claim and existing grants, and records no new clearance or grant
- **AND** Loop also refuses if stock attributes the earlier worker to the same run or supplies invalid or conflicting evidence that leaves attribution uncertain

#### Scenario: Worker attribution permits an ordinary Apply grant

- **GIVEN** the exact live Apply caller is established and the settled predecessor worker is still listed with complete attribution
- **AND** the inventory also includes a worker with a verified distinct lifecycle owner and no contradictory stock link
- **WHEN** the Apply worker requests clearance, the metadata response omits that worker's row, and the predecessor settlement and other clearance checks pass
- **THEN** Loop saves exactly one new grant for the exact run, attempt, call and worker

### Requirement: Ownership during brief preparation
The system SHALL durably reserve the owning parent, pinned host, implementation checkout and named change before a delivery parent writes planning files. A preparation SHALL confer planning authority only. It SHALL be distinct from an admitted workflow and SHALL respect active checkout, change and native archive claims.

#### Scenario: Concurrent parents prepare or start
- **WHEN** overlapping parents attempt to prepare or start conflicting work
- **THEN** only the winning owner can proceed and the other receives the conflict before planning writes or stock submission
- **AND** an archive reservation and conflicting preparation cannot both succeed on the same physical planning root

#### Scenario: The same parent resumes preparation
- **WHEN** the same parent returns with the same brief after an interruption
- **THEN** Loop returns the same preparation for its pinned change and allows the parent to finish missing artifacts
- **AND** a conflicting brief, changed pinned directory identity or foreign owner cannot take over that preparation

#### Scenario: Preparation is promoted
- **WHEN** the owning parent starts the prepared change
- **THEN** Loop requires complete native plan admission and atomically promotes the preparation into the ordinary delivery handoff
- **AND** failed admission preserves the preparation and performs zero submissions
- **AND** repeated or concurrent starts return the same reservation or bound run with at most one independent Review submission

#### Scenario: The owner abandons preparation
- **WHEN** its owner releases an unpromoted preparation
- **THEN** Loop releases its reservation without removing plan files or dispatching a worker
- **AND** a release cannot close an admitted delivery handoff

### Requirement: Release of stale claims at start

When another handoff's claim refuses a start or preparation, Loop SHALL first check if its blocker is stale: it is not quarantined, and its owning parent thread was deleted or Workflows reports a run in its resume chain as unknown in its project while it holds no unbound `dispatching` or `acknowledged` submission. Loop SHALL release it only when the history-free settlement proof passes, then continue the request. No other operation SHALL release another parent's handoff.

#### Scenario: The blocker's run expired from Workflows

- **GIVEN** an open handoff claims a checkout, its bound run finished, and Workflows has since deleted that run
- **WHEN** another parent starts a change in that checkout and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released`, releases its claims, and the start proceeds under its usual checks

#### Scenario: The blocker's owner was deleted

- **GIVEN** an open handoff that is not quarantined, though it may hold an unbound `dispatching` or `acknowledged` submission, whose owning parent thread has been deleted, so that every worker it owned is deleted or settled; its runs may still exist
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

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root and its owning parent still exists
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

#### Scenario: A blocker with an archive intent has a deleted owner

- **GIVEN** an open handoff with a recorded archive intent or a held spec root whose owning parent thread was deleted
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop does not release it and keeps the claim and archive hold
- **AND** the refusal names the handoff, says the archive hold stays protected and that no other parent inherits resolution authority, and does not direct the caller to an owner inspection route that cannot run

#### Scenario: Only a definite unknown-run answer makes a run stale

- **WHEN** reading a run's stock history fails for any reason other than Workflows reporting that run as unknown, such as a timeout or an unavailable server
- **THEN** Loop treats the blocker as not stale and refuses the start with the ordinary conflict

#### Scenario: The blocker changes while the proof runs

- **WHEN** the blocker is resumed, bound, closed or given an archive intent after the proof starts and before the release commits
- **THEN** the release fails, the blocker keeps its newer state, and the start reports the current conflict

#### Scenario: Several stale blockers

- **WHEN** releasing one stale blocker reveals another stale blocker for the same start
- **THEN** Loop applies the same rule to each blocker in turn and stops at the first one it cannot release

#### Scenario: A blocker is quarantined or has an unbound submission
- **GIVEN** a handoff with a live owner that is quarantined, or whose submission is `dispatching` or `acknowledged` but not bound, whether or not its lease expired and whether or not any read recorded a quarantine, and whose resume chain Workflows now reports as containing an unknown run
- **WHEN** any parent, including the owner starting a different change, starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and directs the caller to the owner status route or the explicit resume of that handoff
- **AND** the history-free settlement proof is not consulted to release it

#### Scenario: A quarantined blocker's owner was deleted
- **GIVEN** a quarantined handoff whose owning parent thread was deleted, or a blocker that becomes quarantined while the history-free settlement proof runs
- **WHEN** any parent starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and names the quarantine and its inspection route
- **AND** the history-free proof is not consulted for an already quarantined blocker, and the final stale-release transaction refuses a blocker that is quarantined when it commits

### Requirement: Release of stale preparations

When an unpromoted brief preparation refuses a start or preparation, Loop SHALL treat it as stale only when its owning parent thread has been deleted. Loop SHALL release a stale preparation only after the detached-process scan finds nothing for its checkout and change directory, and SHALL then continue the request. Releasing it SHALL leave plan files in place and SHALL never close an admitted handoff.

#### Scenario: The preparing parent was deleted

- **GIVEN** an unpromoted preparation whose owning parent thread has been deleted
- **WHEN** another parent starts or prepares work that the preparation's claim refuses, and the detached-process scan finds nothing
- **THEN** Loop records the preparation as released with the stale reason, keeps its plan files, and the request proceeds

#### Scenario: A preparation with an archived or live owner

- **WHEN** the refusing preparation's owner still exists, archived or not
- **THEN** Loop refuses the request, keeps the preparation, and tells the caller to release it from its owning parent, unarchiving that parent first if needed

#### Scenario: A detached process is still working on the prepared change

- **WHEN** the preparation's owner was deleted but the detached-process scan reports a process or cannot complete
- **THEN** Loop keeps the preparation and refuses the request with the process or coverage blocker

### Requirement: Scope of history-based settlement coverage

The settlement requirements for the shared proof, including writer settlement and stock dispatch, corrective-send, automatic-retry and restart-continuation coverage, SHALL apply to every run Loop reaches by following `resumedFromRunId` from the bound run, up to the first run Workflows reports as unknown. The history-free settlement proof SHALL exempt only that run, the runs behind it, and every run of a handoff whose owner was deleted.

#### Scenario: Stock history no longer exists for a run

- **WHEN** Workflows reports one run in the handoff's resume chain as unknown, or the owner was deleted, and the history-free settlement proof passes
- **THEN** checkout release does not require stock dispatch, corrective-send, retry or restart-continuation evidence for that run, for any run behind it, or for the runs of a deleted owner, because their history cannot be read or reached and their pending work was removed, handed to a successor, or can no longer dispatch because its owner was deleted

#### Scenario: A run behind an unknown middle run is exempt because it has a successor

- **GIVEN** the owner exists, the chain is A <- B <- C with C bound, B is unknown, and A's history can still be read because Workflows pruned B before A
- **WHEN** the history-free settlement proof runs
- **THEN** C passes its history-based checks, B and A are exempt because A cannot be reached through B and a run that has a successor holds no corrective send, automatic retry or restart continuation that can still dispatch, and every worker the owner owns must still be settled

#### Scenario: An expired predecessor does not exempt a readable run

- **GIVEN** the owner exists, a predecessor run is unknown, and the bound run's history, or that of a run between the bound run and the unknown one, can still be read
- **WHEN** the history-free settlement proof runs
- **THEN** the bound run must still pass writer settlement and dispatch, corrective-send, retry and restart-continuation coverage from its history, and a gap there fails the proof

### Requirement: History-free settlement proof

For a handoff with an unknown run in its chain or a deleted owner, Loop SHALL prove settlement from current state instead of stock history. The proof SHALL cover every Workflows worker the owner owns, hidden and archived included, their terminals and recorded processes, and SHALL keep every claim when any check fails. It SHALL apply the history-based checks to each run reached before the first unknown run, and SHALL NOT read runs for a deleted owner.

#### Scenario: Every worker is settled

- **WHEN** each listed worker is idle, or ended its turn in error, with no queued work, pending interaction or active background task, every terminal on those workers has exited, no recorded process is live, and the detached-process scan finds nothing
- **THEN** the proof passes

#### Scenario: A deleted worker counts as finished

- **WHEN** a worker recorded for the handoff can no longer be found because its thread was deleted
- **THEN** the proof treats that worker as finished and checks the remaining workers

#### Scenario: A worker is still working

- **WHEN** any listed worker is running, starting, stopping, has queued work, a pending interaction or an active background task, or reports an uncertain status
- **THEN** the proof fails and names that worker and its state

#### Scenario: The owner was deleted

- **WHEN** the handoff's owner has been deleted and no worker listing, terminal or process check fails
- **THEN** the proof passes without reading any run, because a run can outlive its deleted owner but no such run, finished or non-terminal, can dispatch a corrective send, retry or restart continuation once the owner is deleted (confirmed on a stock server), so a failure to read a run cannot block it

#### Scenario: A run Workflows still knows is not settled

- **WHEN** the owner exists and any run the walk reaches before the first unknown run is not terminal or fails the history-based settlement checks
- **THEN** the proof fails and names that run and the unmet check

#### Scenario: Worker discovery is incomplete

- **WHEN** Loop cannot list every worker the owner owns, including archived workers, or the listing changes in a way that could hide a worker
- **THEN** the proof fails with a coverage blocker

### Requirement: Detached process detection in settlement

Every settlement proof that releases a checkout SHALL also look for a detached process on the pinned host: one adopted by the host's init process or session manager after its parent exited, that started after the handoff was reserved, and whose working directory or an open file is inside the pinned checkout or the handoff's change directory. A detached process SHALL block release until it exits.

#### Scenario: A worker left a process running

- **GIVEN** a worker started a command with nohup or disown inside the checkout and the worker has since gone idle
- **WHEN** the owner closes the handoff or a start tries to release it as stale
- **THEN** Loop keeps the claim and reports the process ID, its command and the path that ties it to the checkout
- **AND** once that process exits, a repeated close or start can release the claim

#### Scenario: An unrelated process is ignored

- **WHEN** a process started before the reservation, or outside the checkout and change directory, or still has its original parent
- **THEN** the scan does not report it

#### Scenario: The scan cannot complete

- **WHEN** the pinned host cannot list processes or determine a candidate's working directory or open files
- **THEN** Loop denies the clearance or settlement that requires the scan, keeps the claim and reports a process coverage blocker

#### Scenario: A Linux process is confirmed gone during the scan

- **WHEN** a Linux observation of a candidate's working directory or descriptors indicates absence and a bounded host check confirms the candidate PID is gone
- **THEN** Loop continues scanning the other candidates
- **AND** the host check accepts process absence only when procfs and the signal check use the same PID namespace

#### Scenario: A descriptor closes during the Linux scan

- **WHEN** a listed Linux descriptor disappears but the host can still establish coverage of the candidate's descriptor table
- **THEN** Loop skips that descriptor and checks the remaining entries
- **AND** a readable descriptor under either pinned root still ties the candidate to the checkout or change

#### Scenario: The Linux thread-group leader exits after the working directory is read

- **WHEN** a Linux candidate's descriptor listing is empty or a listed descriptor disappears and the candidate's descriptor table is unavailable while its PID remains present
- **THEN** Loop reports a coverage blocker

#### Scenario: Linux process coverage remains uncertain

- **WHEN** a Linux working-directory or descriptor observation is denied, fails unexpectedly, or is missing without enough evidence to classify the absence
- **THEN** Loop reports `Linux process coverage incomplete: pid=<n> operation=<cwd|fd-list|fd-link|fd-table> code=<errno|unknown>` with the observed values
- **AND** the coverage diagnostic omits the candidate's command, environment and file targets

### Requirement: Durable stale-released reporting

Loop SHALL report `stale-released` as a distinct closeout disposition for a handoff that a start released as stale, together with the reason, the releasing parent and the time. The handoff that start creates SHALL record each release as an automatic step. Retention of closed handoffs SHALL apply to a stale-released handoff.

#### Scenario: Inspect a stale-released handoff

- **WHEN** a parent that may inspect the released handoff asks for its status
- **THEN** status leads with `stale-released`, distinguishes it from `owner-closed`, `owner-resolved` and `confirmed-archive`, and keeps the original change, attempt, last recorded phase and evidence for 30 days after release

#### Scenario: The new handoff explains the release

- **WHEN** a start released one or more stale blockers before creating its handoff
- **THEN** the new handoff's automatic steps name each released handoff and the reason it was stale

#### Scenario: Late work for a released handoff

- **WHEN** a launch acknowledgement, assignment, clearance request, worker result, answer, resume or archive authorization arrives for a stale-released handoff
- **THEN** none can obtain write authority, change the handoff or submit work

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

### Requirement: Closeout card built from saved records only

Loop SHALL build the closeout card only from its saved handoff and preparation records, with no call to stock Workflows, the workspace host or the workspace. The card SHALL offer no actions. `bb openspec-loop status` SHALL remain the authoritative report, including stock execution status.

#### Scenario: Stock Workflows is unavailable

- **GIVEN** the parent owns an open handoff and stock Workflows or the workspace host does not respond
- **WHEN** the card is read
- **THEN** the card still lists the handoff and its reason from the saved record

#### Scenario: The owner acts on a listed handoff

- **WHEN** the owner wants to answer, resume, stop or close a listed handoff
- **THEN** the card offers no control for it, and the owner uses the existing commands in the thread

### Requirement: Closeout card limited to the owning thread

The closeout read SHALL return only handoffs and preparations whose recorded owner is the thread it is asked about. The card SHALL ask about the thread BB renders it for. Because BB does not tell a plugin which thread made a request, a local client that names another thread can read that thread's card content. Loop SHALL state this limit in its operator documentation.

#### Scenario: Two parents own handoffs

- **GIVEN** parent A and parent B each own an open handoff
- **WHEN** the card is read for parent A
- **THEN** it lists only parent A's handoff

#### Scenario: An unknown thread is named

- **WHEN** the closeout read names a thread that owns no Loop record
- **THEN** it returns an empty list and changes no record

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

### Requirement: Phase model settings catalog machine

Loop’s Phase models settings SHALL read provider and model catalogs from one BB machine per scope, chosen as BB places a new thread. In a project scope, that machine SHALL be the host of the project’s default checkout, or its first checkout if none is the default. Otherwise it SHALL be BB’s primary host when BB lists that host and it is connected, or the first connected persistent host otherwise. Settings SHALL name that machine.

#### Scenario: A server without a primary host lists Pi models

- **GIVEN** a BB server that has no primary host and one connected persistent host on which Pi works in threads
- **WHEN** the user opens Phase models in All projects and selects Pi in the picker
- **THEN** the picker lists the Pi models that host offers
- **AND** settings name that host as the source of the models

#### Scenario: A server with a primary host keeps its catalog

- **GIVEN** a BB server whose primary host is connected
- **WHEN** the user opens Phase models in All projects
- **THEN** the picker lists the primary host’s models for every provider
- **AND** settings name the primary host as the source of the models

#### Scenario: A project scope uses its checkout host

- **GIVEN** project P whose default checkout is on host H, and a primary host that is not H
- **WHEN** the user selects P as the scope
- **THEN** the picker lists H’s models
- **AND** settings name H as the source of the models
- **WHEN** the user selects All projects again
- **THEN** the picker lists the primary host’s models

#### Scenario: A project without a known checkout host falls back

- **GIVEN** project P has no checkout, or its checkout host is no longer listed by BB or is disconnected
- **WHEN** the user selects P as the scope
- **THEN** the picker reads from the machine All projects would use and names it

#### Scenario: Choose uses the same machine

- **GIVEN** the scope’s catalog machine offers Pi and no other available provider has models
- **WHEN** the user selects Choose on a phase
- **THEN** Loop saves the default Pi selection from that machine
- **AND** in a project scope the lookup includes the project, so BB uses that project’s checkout on the machine

#### Scenario: No machine is available

- **GIVEN** BB has no primary host and no connected persistent host
- **WHEN** the user opens Phase models
- **THEN** settings state that no connected machine can supply models
- **AND** saved selections stay visible and unchanged, and **x** still clears a row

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

#### Scenario: A settled Review worker retires during overlapping advances
- **GIVEN** Loop has accepted Review `next`, worker identity and settlement are established, and all other continuation checks pass
- **WHEN** two advances overlap and the Review worker becomes archived during discovery with complete evidence
- **THEN** exactly one Apply successor is reserved and dispatched, and the checkout claim stays with the handoff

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
