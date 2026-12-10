# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit handoff from exploration
The loop SHALL start only on the owner's instruction to run an active change through archive. The change's planning artifacts SHALL carry its agreed scope, acceptance criteria and owner constraints to the workers. When the owner names no change, Loop SHALL use the only active change in the resolved planning root.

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

#### Scenario: Start receives a removed option
- **WHEN** a start request includes `--brief` or `--from-existing-plan`
- **THEN** start rejects the request, naming the unsupported option, before any workspace check, reservation or submission

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open, including a start without a change name that resolves to the open handoff's change
- **THEN** the plugin returns the pending handoff while submission is unresolved or the same bound workflow ID once available, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero stock runs or workers

#### Scenario: Aliases and linked worktrees contend by physical root
- **WHEN** separate parents start simultaneously from environments or checkout options that resolve to the same Git worktree root on one host and plugin database
- **THEN** exactly one reservation can submit and only its bound first worker can obtain clearance, even when the requests use separate database connections
- **WHEN** the parents use different linked worktree roots without another parent, active-change, legacy or archive-hold conflict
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

### Requirement: Independent plan review
The loop SHALL give the plan reviser and the read-only reviewer distinct workflow calls in the pinned workspace. Review SHALL accept a clean verdict only with zero findings, including when consuming a saved result. The reviewer SHALL independently assess the complete plan against applicable canonical requirements and scenarios and for consistency among its own artifacts.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports actionable findings against the current artifacts
- **THEN** a revision call receives each finding with its location, evidence and expected correction, and a fresh independent Review reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer explicitly clears that version

#### Scenario: Propose is interrupted after creating the change
- **WHEN** a handoff recorded before Loop stopped writing plans has a stopped or interrupted Propose attempt that never completed the plan
- **THEN** Loop dispatches no further Propose call, and resume refuses the handoff and directs the owner to close it
- **AND** the owner writes the plan in the parent before starting the change again

#### Scenario: Ownership of an existing proposal is uncertain
- **WHEN** the loop cannot verify that an existing change directory belongs to a recorded interrupted proposal attempt
- **THEN** the loop refuses to resume and asks the owner to resolve the discrepancy, without editing the directory

#### Scenario: First Review of a handed-off plan
- **WHEN** the first Review assesses a handed-off plan
- **THEN** the reviewer measures the proposal, design, spec deltas and tasks against applicable canonical requirements and scenarios and against each other
- **AND** the assignment carries no brief, and an owner constraint counts only where the plan states it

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

#### Scenario: Review receives current native clearance evidence
- **WHEN** Loop provides the current Review call with its native assessment at clearance
- **THEN** the reviewer uses that assessment for strict validation and isolated native archive and addresses any clearance findings while independently reviewing the full plan
- **AND** the reviewer performs any agreed additional check whose expected result the clearance assessment does not establish
- **AND** Loop rechecks input freshness and repeats its native assessment when recording a non-blocked Review result

### Requirement: OpenSpec skill selection by worker phase

After clearance, each live skill-backed worker SHALL resolve and open the selected installed OpenSpec skill itself before phase work and follow its instructions for the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment in a separate workflow call. Archive SHALL use the native CLI directly.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** a workflow starts a live Revise, Apply, repair or Verify call
- **THEN** the child receives the selected skill identity and named change, opens the matching installed source after clearance, and carries out its instructions within the assignment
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

- **WHEN** the cleared worker cannot resolve or open the required installed source, or its identity differs from the assignment
- **THEN** the worker reports a blocked result identifying the phase, skill and reason before making any edits

#### Scenario: A retry or reload occurs during closeout

- **WHEN** an Archive assignment is retried or recovered
- **THEN** the worker inspects verified evidence and disk before any further write
- **AND** the parent receives the classified closeout outcome, including when the earlier response was lost

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand an active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection
- **AND** if stock dispatches a first worker, its assignment is independent Review
- **AND** that assignment identifies the selected artifacts and carries no brief

#### Scenario: Provider has all workflows except Propose
- **WHEN** the provider offers Update Change, Apply, Verify, and the native archive command but lacks Propose
- **THEN** an eligible existing plan can enter Review, and start requires no Propose workflow

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks
- **AND** for a missing change, the reason tells the owner to write the plan in the parent first

#### Scenario: Ordinary start encounters a plan
- **WHEN** start encounters an existing change directory without a matching open run
- **THEN** Loop takes ownership of that plan only after every intake check passes

### Requirement: Worker thread titles at creation

When creating a worker, Loop SHALL set its title to the assigned one-word action followed by a colon, one ASCII space and the run’s exact change name. The display label SHALL apply only at creation and SHALL preserve the worker’s phase and existing role identifiers.

#### Scenario: New workers for a named change

- **WHEN** a handed-off plan for `return-after-workflow-handoff` passes its first Review and Verify and proceeds to native archive
- **THEN** the worker titles appear in dispatch order
  1. `Review: return-after-workflow-handoff`
  2. `Apply: return-after-workflow-handoff`
  3. `Verify: return-after-workflow-handoff`
  4. `Archive: return-after-workflow-handoff`

#### Scenario: Reuse a worker created under the previous format

- **WHEN** a resumed workflow reuses a cached reviewer call titled `OpenSpec reviewer · add-search`
- **THEN** history retains that exact title and the next live Review worker is titled `Review: add-search`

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

- **GIVEN** a bound handoff has a frozen inherited or legacy-recovered provider for a phase the attempt can dispatch
- **WHEN** the owner requests resume after changing the parent provider or permission mode and the mode stock would inherit for the new run is unsupported by that worker provider
- **THEN** Loop reports the phase, selection and incompatible mode before any new reservation or submission and retains the predecessor binding

#### Scenario: An owner resumes a handoff submitted before the change

- **WHEN** an owner explicitly resumes a settled handoff created under the Codex pin, resume requires new workers and stock accepts the historical selection explicitly
- **THEN** the workers continue with Codex `gpt-6.2-sol` and `medium` reasoning, regardless of the owner’s current preferences
- **WHEN** the predecessor used the older inherited selection
- **THEN** Loop recovers the effective selection from authoritative evidence for that historical run before dispatch
- **AND** when the resolved stock call reasoning differs from the stored origin value, Loop uses the verified resolved level
- **AND** if the effective selection is missing, conflicting or otherwise unprovable, the parent receives the blocker and the handoff retains its predecessor binding with no new reservation or submission
- **AND** Loop requires stock to accept the same verified full historical selection explicitly in the pinned environment before any new reservation or submission
- **AND** successful migration preserves stock history and verifies the phase skill selections for the recovered provider before reserving an attempt that can run skill-backed phases

#### Scenario: A verified historical ACP selection can only be used implicitly

- **GIVEN** matched predecessor history verifies the resolved BB worker preference for an ACP model with unknown reasoning discovery and no advertised reasoning levels
- **WHEN** an owner requests a legacy resume that needs workers and stock rejects the same historical selection when supplied explicitly in the pinned environment
- **THEN** Loop reports the affected phases, verified selection and stock restriction and retains the predecessor binding
- **AND** Loop creates no new reservation or stock submission

#### Scenario: An owner resumes a bound handoff with an archive intent

- **WHEN** the owning parent requests resume for a bound handoff with an existing archive intent
- **THEN** Loop reconciles through owner status under the existing closeout proof requirements with no phase skill selection, zero new stock runs and zero new native archive invocations
- **AND** that rule applies when settlement is blocked, when status confirms the archive and when status reports inspection
- **AND** an Archive worker already assigned to the intent remains observe-only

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

#### Scenario: Preferences saved before per-project scopes

- **GIVEN** phase selections were saved before per-project scopes existed
- **WHEN** the user opens settings or starts a new handoff
- **THEN** those selections appear and apply as All projects selections

#### Scenario: A Propose selection saved before Loop stopped writing plans
- **GIVEN** a Propose selection was saved in either scope
- **WHEN** the user opens settings or starts a new handoff
- **THEN** settings show no Propose row, the other phases keep their selections, and the saved Propose selection has no effect

#### Scenario: An invalid edit is rejected

- **WHEN** a settings write names an unknown phase or project or supplies a partial or malformed selection
- **THEN** Loop reports the error and retains the previously saved preferences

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

### Requirement: Automatic retry of a failed worker call
When a live Review, Revise, Apply, Repair or Verify call fails or the provider refuses it, Loop SHALL start one fresh worker for the same step in the same attempt, once the failed worker is proven settled. The limit is one retry per workflow call, that is per step per round. A failure of the retry call SHALL stop the attempt for the owner. Archive and reconcile Inspect calls SHALL NOT be retried automatically.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends failed, including a provider refusal, and Loop proves the failed worker settled
- **THEN** a fresh worker receives the same assignment, the same prior evidence and the failure's stock error
- **AND** Loop records the automatic retry in status

#### Scenario: The failed worker is still settling
- **WHEN** the retry worker requests clearance while the failed worker is not yet proven settled and less than 10 minutes have passed since the failed call ended in stock
- **THEN** clearance is pending, the retry worker waits read-only and requests clearance again, and no write starts until settlement is proven

#### Scenario: The failed worker cannot be proven settled
- **WHEN** the failed worker's settlement is not proven 10 minutes after the failed call ended in stock
- **THEN** clearance is denied, no fresh worker starts and the attempt stops with the settlement blocker and the failure

#### Scenario: Propose, Archive and Inspect are not retried
- **WHEN** an Archive or reconcile Inspect call fails, or stock history records a failed Propose call from a recorded handoff
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt stops for the owner with both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call

### Requirement: Review checks the plan against phase rules
Review SHALL report as findings any tracked task that requires Apply to edit planning artifacts beyond marking its checkbox, and any tracked task whose acceptance needs the change to be archived first. Revise assignments SHALL direct writers to plan within these rules.

#### Scenario: A task asks Apply to record results in a planning artifact
- **WHEN** a tracked task directs Apply to write its results into the proposal, design, spec deltas or task wording
- **THEN** Review reports a finding with the task's location and the expected correction: Apply reports the result in its phase result

#### Scenario: A tracked check passes only after archive
- **WHEN** a tracked task requires a check that can pass only once archive has updated the main specs
- **THEN** Review reports a finding with the expected correction: sequence the work so the check passes before archive, or move the check to the plan's workflow follow-up

### Requirement: Automatic plan revision within the approved scope
When the planning content or relevant main specs differ from the reviewed plan, or Apply reports blocked with a proposed plan revision, Loop SHALL route the change to Revise and a fresh independent Review without recording an owner decision, whoever made the change. Loop SHALL allow at most two automatic plan revisions per handoff.

#### Scenario: Apply proposes a plan revision
- **WHEN** Apply or Repair reports blocked with plan revision and a proposed revision, and the handoff has an automatic revision left
- **THEN** Loop records no owner decision and Revise receives the proposed revision as a finding with the approved plan and recorded owner answers
- **AND** a fresh independent Review checks the revised plan before Apply continues
- **AND** Loop records the automatic revision in status

#### Scenario: The plan changes outside Review
- **WHEN** a clearance or resume observes planning content, other than checkbox state, or relevant main specs that differ from the reviewed plan, whether a Loop worker, the owner or another thread changed them
- **THEN** Revise receives the observed difference as a finding, on resume as well as in an attempt, and keeps, rewrites or undoes the change
- **AND** a fresh independent Review checks the result before any Apply or Verify proceeds

#### Scenario: A proposed revision offers alternatives
- **WHEN** the revision finding offers more than one way to resolve the plan
- **THEN** Revise chooses an alternative that keeps the acceptance criteria named in the approved plan, when one exists

#### Scenario: The automatic revision limit is reached
- **WHEN** a plan revision is needed after the handoff has used two automatic revisions
- **THEN** Loop records an owner decision as today, listing the earlier automatic revisions with their findings and Review verdicts

#### Scenario: Apply proposes a plan revision in a direct Verify attempt
- **WHEN** a Repair call in a direct Verify attempt reports blocked with a plan revision and the handoff has an automatic revision left
- **THEN** Loop records the automatic revision and the attempt stops with no owner decision, since that attempt has no Revise or Review call
- **AND** status gives an ordinary resume as the recovery action, and the parent reports the stop as needing only that resume, with no decision to answer
- **AND** the next ordinary resume selects entry `revise` for that revision, with the recorded proposed revision delivered to Revise as its finding, followed by independent Review, Apply and Verify

#### Scenario: Automatic decisions are not owner answers
- **WHEN** Loop records an automatic revision
- **THEN** workers do not receive it in their owner answers, and direct Verify's owner-answer comparisons ignore it
- **AND** Loop still delivers the revision's finding to Revise through a field separate from the owner answers
- **AND** a rerouted attempt whose final Verify fails live still qualifies for direct Verify

#### Scenario: A within-scope revision is cleared
- **WHEN** Review clears the revised plan as within-scope
- **THEN** the implementer revisits the affected completed tasks under the revised plan before Verify checks the result
- **AND** Apply receives that instruction whether the attempt began with or without an owner answer, in the same attempt as the revision or after resume

### Requirement: Review classifies plan revisions against the approved scope
Review of a plan revised after an earlier Review SHALL classify the revision as within-scope or beyond-scope, with a reason. Scope SHALL be the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers. Loop SHALL treat a beyond-scope revision that was made automatically as an owner decision that quotes Review's reason.

#### Scenario: The revision stays within scope
- **WHEN** Review clears a revised plan and the revision keeps the approved proposal's Why and What Changes, its named acceptance criteria and its write scope, and contradicts no recorded owner answer
- **THEN** its verdict reports the revision as within-scope, with a reason
- **AND** Apply can proceed under the existing clearance rules

#### Scenario: The revision goes beyond scope
- **WHEN** the revision changes a named acceptance criterion, adds or drops a requirement the approved proposal covers, widens what workers may change beyond the change's scope, or contradicts a recorded owner answer
- **THEN** Review reports the revision as beyond-scope, with a reason
- **AND** for an automatic revision, Loop records an owner decision under a new ID quoting the reason and the proposed revision, and Apply waits for the answer and a fresh independent Review
- **AND** after the owner answers an automatic revision's decision, resume selects entry `revise` so Revise receives the answer before that Review

#### Scenario: The revision breaks an explicit constraint in the brief
- **WHEN** a handoff recorded before Loop stopped taking a brief has a brief that states a constraint, such as leaving the CLI unchanged, and the approved plan does not state it
- **THEN** Review measures the revision against the approved plan and the recorded owner answers alone, and the brief does not make the revision beyond-scope
- **AND** an owner constraint binds a revision only where the approved plan or a recorded owner answer states it

#### Scenario: The brief only instructs delivery of the plan
- **WHEN** a recorded brief only instructs delivery of the plan, such as implementing the change as written and carrying it through archive, or a handoff has no brief
- **THEN** Review judges the revision against the approved proposal and recorded owner answers alone

#### Scenario: Review rules an owner-answered revision beyond scope
- **WHEN** Review clears a plan revised after an owner-answered revision decision and reports it beyond-scope
- **THEN** Loop treats the recorded owner answer as the authority, records the revision as reviewed and raises no new decision
- **AND** the verdict's reason is retained in the evidence

#### Scenario: Review cannot tell
- **WHEN** the approved plan and the recorded owner answers do not settle whether the revision is within scope
- **THEN** Review reports the revision as beyond-scope and states what is unclear

#### Scenario: A Review after a revision omits the classification
- **WHEN** a Review verdict for a revised plan reports clean without a scope classification
- **THEN** Loop treats the verdict as invalid and the reviewer can correct it before Apply becomes eligible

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

#### Scenario: Resume of a recorded handoff whose plan Loop never finished
- **WHEN** the owner resumes a handoff recorded before Loop stopped writing plans, and Loop never recorded its plan as complete, reviewed or admitted
- **THEN** resume refuses with the reason and the close command for that handoff
- **AND** Loop creates no reservation or stock submission and keeps the existing claim until the owner closes it

#### Scenario: Resume of a recorded handoff whose plan was finished
- **WHEN** the owner resumes a recorded handoff whose plan Loop recorded as complete, reviewed or admitted
- **THEN** resume selects its normal entry, never dispatches Propose and requires no Propose skill
- **AND** a frozen phase selection that includes Propose remains valid and Loop uses the other phases' frozen selections

#### Scenario: Status and close of a handoff recorded with a brief
- **WHEN** the owner reads status for, replays or closes a recorded handoff whose request carries a brief or the existing-plan option, or whose stock history names Propose calls
- **THEN** Loop reports and closes it under the existing rules
