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
- **THEN** the parent skill invokes the BB CLI in its parent context without requesting a second confirmation
- **AND** the first reservation gives the winning parent invocation an immutable Loop run ID and a delivery preview directive, with progress, failures and holds inspectable by exact ID
- **AND** when Loop verifies the spawn and attaches the independent reviewer, its pinned assignment can proceed through live clearance

#### Scenario: Owner names no change and one is active
- **WHEN** the owner starts without naming a change and the resolved planning root has exactly one active change
- **THEN** Loop starts that change as if the owner had named it, and the receipt names it

#### Scenario: Owner names no change and none or several are active
- **WHEN** the owner starts without naming a change and the resolved planning root has no active change or more than one
- **THEN** start refuses, lists the active change names when there are any, and asks the owner to name one or to write the plan first
- **AND** Loop creates no reservation, claim or worker submission

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open, including a start without a change name that resolves to the open handoff's change
- **THEN** the plugin returns the same handoff and its reserved Loop run ID once allocated, regardless of attachment, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero Loop runs or workers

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
- **THEN** Loop classifies the failure using the keys actually resolved for the failing check, reports the second store's active-change claim with the owning parent and inspection instructions, and dispatches no Loop run

#### Scenario: The owner repeats start through an explicit checkout alias
- **GIVEN** an open handoff was requested with an explicit checkout path
- **WHEN** the same owner repeats the otherwise identical request with another explicit checkout path and a successful identity lookup matches the pinned host and complete canonical workspace
- **THEN** Loop returns the same handoff and its reserved run ID through status, preserves the original request, and creates zero reservations or submissions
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

#### Scenario: The parent chooses the scope at admission
- **WHEN** the owner commissions a complete delivery of the agreed plan or brief
- **THEN** the parent skill requests `start --continue-phases` for that delivery, including on promotion of its preparation
- **AND** only the winning admission can bind that grant to the handoff, originating parent, pinned project, environment, host, checkout, planning location and change
- **WHEN** start omits the option, including for a limited request
- **THEN** each eligible successor requires explicit parent action
- **AND** discovery, preparation, worker instructions, replay with different options, concurrent starts, aliases, views and notices cannot add or change a grant
- **AND** another delivery, even of the same change, needs its own admission and authority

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
- **AND** for a prepared handoff the reviewer also checks the plan against the original agreed outcome, constraints and acceptance criteria supplied at clearance, with any authorized amendments
- **AND** a directly started plan without a promoted preparation is reviewable using its admitted artifacts, applicable canonical requirements and any recorded owner answers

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

#### Scenario: The prepared plan omits an agreed criterion
- **WHEN** the current plan omits an applicable criterion from the prepared brief and the omission can be repaired within the owner's authority
- **THEN** Review returns a located finding before Apply and identifies what the plan must cover
- **AND** Revise receives the finding and original brief, and a fresh independent Review checks the revised plan against the applicable scope evidence

#### Scenario: An owner amends a different prepared criterion
- **GIVEN** a prepared handoff with an omitted criterion and a different criterion that the owner subsequently amends through an authorized scope answer
- **WHEN** the handoff is reloaded and an explicit settled resume delivers the answer to Revise, followed by a fresh independent Review
- **THEN** both workers receive the unchanged original brief and the authorized answers in their recorded order
- **AND** the later authorized direction governs the amended criterion, and the omitted criterion remains in scope
- **AND** the reviewer judges whether the full plan reflects both criteria and escalates if the revision needs further authority

#### Scenario: An assignment guides reporting about prepared scope
- **WHEN** Loop assigns Review or Revise for a prepared handoff
- **THEN** the assignment instructs the worker to cite affected artifact locations and paraphrase the applicable scope in its results, decision requests and diagnostics
- **AND** the assignment instructs the worker to omit the raw brief and verbatim excerpts from result text, including findings, and from decision evidence and diagnostics
- **AND** Loop validates the existing result schema and preserves accepted worker text as submitted

#### Scenario: An agreed plan is revised during implementation
- **WHEN** a settled, authorized revision corrects the plan while implementation edits and checked tasks exist
- **THEN** a fresh independent reviewer checks the full revised plan against current canonical requirements, the applicable approved scope and ordered answers, including the effect on completed work
- **AND** Loop repeats native assessment for the current stage of implementation and requires clean independent Review on the revised inputs before granting Apply
- **AND** further findings go through Revise and fresh Review under the same progress limits

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation and check evidence. A Verify `next` SHALL have zero findings and `iterate` one or more, at submission and when consumed. Verify SHALL run and report all agreed final checks on the final candidate before `next`. Its free-text checks are notes Loop SHALL NOT parse or require.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement that Apply can satisfy under the reviewed plan and existing authority
- **THEN** the verifier returns `iterate` with the finding, a repair call receives it, and an independent verifier checks the resulting work before Archive can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its result is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** Loop observes an unauthorized change to a requirement, design decision or task meaning after Apply starts, even if the affected tasks are already checked
- **THEN** Loop detects the observed drift and does not advance to Verify or Archive. It requires an explicit human decision through the parent, Revise and fresh independent Review before Apply continues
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
- **WHEN** Verify reproduces a defect that prevents acceptance and can be repaired under the reviewed plan and existing authority without another decision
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

#### Scenario: Verify identifies a flaw in the plan
- **WHEN** Verify needs a plan correction or more authority, including when a check also reproduces a defect or a requirement is unmet despite passing tests
- **THEN** the assignment directs Verify to submit `escalate` promptly once its commands settle, with the issue, required decision and every actionable finding already established, including location, evidence and expected correction
- **AND** Verify skips remaining expensive checks on that candidate and reports all those findings together even if some are independently repairable
- **AND** no automatic repair or Archive is eligible, and an authorized revision requires Revise, fresh independent Review and Apply revisiting affected completed work before fresh independent Verify
- **AND** the earlier implementation, checked tasks and findings remain available for the recheck, including when every task was checked
- **AND** neither the proposer nor a writer certifies the revision or its implementation

#### Scenario: Only the implementation needs repair
- **WHEN** Verify locates only implementation defects repairable within current authority under unchanged reviewed meaning and canonical specs
- **THEN** Apply repair retains the applicable independent Review, supersedes affected implementation and verification proof and invalidates any dependent archive assessment
- **AND** fresh independent Verify checks the repaired candidate and runs all agreed final checks before returning clean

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

- **WHEN** Verify reports defects repairable within existing authority and the reviewed plan with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the independent verifier receives the findings to recheck

#### Scenario: A repair involves a rule shared by several callers

- **WHEN** Loop issues a Repair assignment during a run or after resume
- **THEN** the prompt directs the worker to reproduce the failure, trace the decision and check direct callers subject to the same rule
- **AND** it directs the worker to fix demonstrated related defects together within the approved scope and verify both failing and normal success paths

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds remaining or new defects requiring only authorized implementation work
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Archive becomes eligible only after the verifier independently returns `next` with zero findings for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer returns `escalate` with a typed scope decision before editing the plan
- **AND** a change to the criterion requires explicit human direction through the parent, Revise and independent Review

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to return `escalate` before editing the plan, requesting a routine revision for a correction within the agreed terms or a scope decision for new authority

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns `iterate` with findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and plan-revision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair assignment delivers the outstanding findings through exact live-worker begin clearance with the same editing, reporting and plan-revision instructions as initial Apply

#### Scenario: A long repair report needs no second copy
- **WHEN** an implementer records a long repair explanation and checks after an independent Verify found defects
- **THEN** Loop saves the full repair explanation and checks once from the worker’s phase result
- **AND** the fresh verifier receives the original findings, repair evidence and checks from Loop, even after a reload
- **AND** an independent clean Verify on current inputs supplies the original checks for native archive and confirmed closeout

#### Scenario: A repair exposes an omitted acceptance case
- **WHEN** a repair needs a missing test case for behavior already required by the approved plan
- **THEN** the worker may request a routine revision and the owning parent can authorize that correction within scope
- **AND** the repair remains outstanding through Revise and fresh Review, and Apply checks the existing patch against the revised plan before fresh Verify

#### Scenario: Findings outlive a detour
- **WHEN** a checker escalates with located findings or other work intervenes before its existing findings are cleared
- **THEN** the next applicable writer and checker receive the outstanding findings and linked repairs by exact call, including after reload
- **AND** only an eligible clean result from that independent checker clears its outstanding work, and a clean Review cannot clear Verify findings

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand an active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** the winning start receives the first immutable run ID and delivery preview directive independently of attachment
- **AND** a rejected or unresolved submission remains inspectable with the same run ID and its saved diagnostic
- **AND** the first dispatched worker receives the independent Review assignment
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
- **THEN** it sees the same handoff and reserved run ID before mutable plan checks, and at most one authorized first Review assignment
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
- **THEN** Loop preserves the attempt ID and accepted inputs and reconciles any attached Review worker against BB evidence
- **AND** while launch remains unresolved, Loop returns that attempt and its blocker and attaches only when independent evidence proves the exact original dispatch and worker, with no additional dispatch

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

- **WHEN** the owning parent resumes a bound handoff with a recorded archive intent
- **THEN** it reconciles through owner status without a new worker or native archive invocation
- **AND** `Confirmed archive` and `Owner inspection` remain outcomes of closeout

### Requirement: Native verified archive

Loop SHALL authorize native OpenSpec to merge deltas and archive the named change in one live command only after all tracked tasks are complete and independent Verify has cleared current inputs. Before invocation it SHALL record the verification checks, verified inputs, expected archive path and expected main-spec result. Loop SHALL run the standalone OpenSpec binary resolved by the BB host from a private copy whose digest the helper verifies before the authorized process runs it.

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
- **AND** the recorded process runs the exact authorized command once from the private copy verified by the helper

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
- **WHEN** a later turn can still reach the worker, or a foreground command remains live or uncertain even after Loop accepts the result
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

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action and end the phase without forwarding a model-copied receipt or observation. The existing native authorization, settlement and disk-observation proof requirements SHALL govern execution and reporting.

#### Scenario: Fresh Archive clearance
- **WHEN** the current live Archive worker receives clearance and the handoff has no recorded archive intent
- **THEN** its sole next action is `run-helper`, with instructions to run the installed Loop skill's `archive.mjs` in the foreground with the current handoff and attempt as its two arguments
- **AND** the helper must obtain native authorization against current verified inputs before any live native archive

#### Scenario: The Archive helper presents the wrong CLI context or binding

- **WHEN** the helper requests archive information or authorization through the BB CLI
- **THEN** Loop requires the supplied thread context to match the exact current attached Archive worker, handoff, attempt, call, phase and clearance, and applies the native gates before authorization
- **AND** missing or different context, a stale attempt, or an unattached worker grants no helper authority, creates no intent and authorizes no native invocation

#### Scenario: Fresh worker calls observe too early
- **WHEN** a caller attempts the retired worker `observe` action before an intent exists
- **THEN** the tool rejects the unsupported action with no state change
- **AND** an eligible Archive worker can follow its issued `run-helper` action, and a settled matching owner observation can confirm the result after exactly one live native archive invocation

#### Scenario: Archive intent already exists
- **WHEN** an Archive worker receives begin clearance with a recorded intent
- **THEN** its sole next action is to end the call, with zero native archive invocations and no worker acknowledgement of disk state
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition
- **WHEN** the foreground helper returns success
- **THEN** the worker ends the phase without submitting a worker observation or model success
- **AND** the owning parent's status or advance determines closeout from writer settlement and native disk proof
- **AND** an Archive result can report an escalation or blocker only

#### Scenario: The Archive helper fails before intent
- **WHEN** the helper exits nonzero before an archive intent is recorded
- **THEN** the worker reports the exact available helper diagnostic and exit status through the Archive error path and the parent attributes it to the Archive call
- **AND** the call ends without a pending-settlement result, another helper launch or archive confirmation, and the checkout claim remains held

#### Scenario: The Archive helper fails after intent
- **WHEN** the helper exits nonzero after an archive intent is recorded
- **THEN** Loop and the parent retain the exact available helper diagnostic and exit status as Archive execution evidence
- **AND** a later status observation reconciles disk after settlement and performs zero further native archive invocations
- **AND** a fresh discrepancy is reported with its exact evidence and both claims remain held, or a fresh matching observation confirms the archive subject to the existing release proof

#### Scenario: The helper cannot report an exit
- **WHEN** an Archive helper is interrupted and its exit is unknown
- **THEN** Loop preserves available diagnostics and requires independent process settlement and native archive proof before confirmation
- **AND** uncertainty retains the applicable holds and an existing intent permits only owner-side closeout inspection

### Requirement: Durable owner-closed reporting

Loop SHALL report `owner-closed` as a distinct disposition and show the execution status separately. The original identifiers, attempt, last phase, outcome or escalation payload, decision and evidence SHALL remain available for 30 days after closure, as set by the retention of closed handoffs.

#### Scenario: Inspect after starting new work or reloading

- **WHEN** the parent inspects the old handoff ID or its recorded run ID after starting another change or reloading the plugin
- **THEN** status identifies the original change and attempt, last phase, original outcome or escalation payload and decision, including an unanswered decision
- **AND** the parent leads with `owner-closed`, distinguishes it from `confirmed-archive` and `owner-resolved`, and reports execution status separately, with any unavailable BB worker evidence reported separately

#### Scenario: Repeat an owner control

- **WHEN** the owning parent repeats close or requests resume of the owner-closed handoff
- **THEN** it receives the same durable disposition with zero new submissions, workspace writes or changes to the recorded evidence

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

#### Scenario: A handoff is quarantined
- **WHEN** a dispatch outcome remains uncertain after its lease expires and a recheck finds no exact attachment or proved rejection, or verification of an acknowledged worker finds a conflicting identity
- **THEN** Loop records a quarantine naming the reason, the missing evidence and the recheck route, withholds further clearance and automatic submissions, and preserves the handoff, checkout, change and any archive hold across restart
- **AND** exact evidence that arrives later binds or restores through the existing reconciliation and is recorded as restored proof without reactivating delivery, and only an explicit owner resume with restored proof reactivates it
- **AND** the quarantine remains in effect with restored proof when a verified late acknowledgement or other independently attributable evidence restores the exact binding
- **AND** when later evidence proves an exact no-worker rejection, recording the rejection alone grants no clearance, new launch or release. Ordinary explicit close still requires full settlement and its other gates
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
- **AND** the old handoff and attempt remain inspectable for 30 days after closure, including after re-acquisition and reload, as set by the retention of closed handoffs

#### Scenario: Binding races abandonment

- **WHEN** the original dispatch is being bound to its exact worker while the owning parent requests exact abandonment
- **THEN** if binding commits first, abandonment is refused and normal settlement governs
- **AND** if abandonment commits first, even a delayed successful spawn cannot bind or obtain Loop write authority or affect a new claim

#### Scenario: Abandonment is ineligible

- **WHEN** a request uses a wrong parent, handoff or attempt, identifies an unbound resume, or encounters a binding, clearance, execution evidence or intent
- **THEN** Loop refuses abandonment and preserves the claim and evidence
- **AND** an unbound resume remains on the inspection path because predecessor work exists
- **AND** a proved terminal rejection has an established outcome and uses ordinary close eligibility

### Requirement: Writer settlement before checkout release
Ordinary close, confirmed archive release and explicit inspected resolution SHALL release checkout ownership only after the shared settlement proof accounts for the exact current attempt, its entire terminal predecessor chain and prior authorized writers. Terminal status, elapsed time and a missing worker record cannot establish settlement.

Only an open, unresolved and unconfirmed handoff SHALL be eligible for inspected resolution.

#### Scenario: A prior command outlives its authorization
- **WHEN** a current or predecessor worker, including a hidden or replaced worker, still has queued work, a pending or resolving interaction, active background work or a known command that is live or remains uncertain under the shared settlement proof
- **THEN** Loop retains ownership and identifies the relevant run, worker or process on the pinned host
- **AND** an inspected resolution also retains the archive hold until settlement and exact observation are established

#### Scenario: Replay and retry coverage are uncertain
- **WHEN** a handoff cannot account for every relevant call, worker or retry, or cannot positively account for an attempt with no attached worker
- **THEN** checkout release is withheld until positive settlement evidence is available

#### Scenario: An inspection survives archive confirmation or closure
- **GIVEN** resolution can commit only after settlement and disk re-observation against the unchanged durable handoff with its exact attempt, intent and recorded observation
- **WHEN** an inspected resolution races archive confirmation and confirmation commits first, or an owner repeats resolution for a closed handoff
- **THEN** Loop preserves the winning disposition and evidence and performs no release through inspected resolution, even if disk matches the old observation again
- **AND** an open confirmed archive keeps its exact hold until confirmed archive settlement releases it

#### Scenario: Proof commits while independent bookkeeping arrives
- **GIVEN** an eligible operation checks existing ownership, execution and any applicable disk proof before its transactional write
- **WHEN** only a completion-notice or retired-worker cleanup receipt arrives before the write
- **THEN** clearance, continuation, archive authorization, inspection, resolution and release use the newest durable record and retain both receipts and all checked evidence
- **AND** a changed grant, worker, terminal result, acceptance, cancellation, owner stop, ownership, intent or competing observation still conflicts where its proof depends on that fact
- **AND** quarantine checks remain in force and unrelated storage errors surface

#### Scenario: Status records the same start that clearance proves
- **WHEN** exact status records the original dispatch start while the first clearance checks its own dispatch and inputs
- **THEN** the grant can commit only when clearance independently proves the same request ID, turn ID and start time
- **AND** changed identity, incompatible start evidence, cancellation, terminal completion or any other proof conflict still blocks the grant

### Requirement: Supported BB runtime

Loop SHALL declare BB 0.52.0 and Plugin SDK 0.6.255 as its minimum supported versions. Before reserving or submitting a new run, Loop SHALL require the detected BB server version to be a release at or above 0.52.0. A prerelease or unreadable version SHALL NOT qualify. The submission gate SHALL apply before any resume scope decision or other resume mutation on that path.

#### Scenario: BB evaluates plugin compatibility

- **WHEN** BB checks the plugin manifest
- **THEN** BB 0.52.0 with SDK 0.6.255 satisfies the declared minimums and BB 0.51.x falls below them
- **AND** newer BB versions meeting the manifest floors can load Loop for inspection

#### Scenario: The BB server version is verified

- **WHEN** an otherwise eligible fresh start or owner resume would submit on a BB release 0.52.0 or newer
- **THEN** Loop proceeds through its existing checks and the winning reservation can submit once

#### Scenario: A new submission cannot qualify the server version

- **WHEN** a fresh start or an owner resume on the submission path observes a server version below 0.52.0 or a prerelease, or cannot read the version
- **THEN** Loop refuses the request with the detected version or an explicit unavailable lookup, the minimum supported version, and any claims retained by the affected handoff
- **AND** the refused request creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims

#### Scenario: An owner inspects existing work without submitting

- **WHEN** an owner asks for status, repeats an exact or qualifying alias start, or requests resume for an unresolved dispatch, a closed handoff or a handoff with archive intent
- **THEN** Loop returns the existing status under its normal proof rules, even if the server version is unsupported or unavailable
- **AND** the original saved acceptance or outcome remains available and the inspection makes zero new worker submissions
- **AND** stop remains available under its existing eligibility rules

#### Scenario: Dispatch cannot qualify a moved-environment resume rejection

- **WHEN** admission qualified a resume but dispatch detects that the parent moved and its version or pinned environment recheck cannot establish eligibility
- **THEN** Loop keeps the attempt and predecessor evidence held and dispatches no worker
- **AND** the diagnostic identifies the detected version or unavailable check, the handoff and every held resource

### Requirement: Complete worker discovery for checkout release

Loop SHALL prove complete worker coverage across the current execution and its predecessors, including when a current rejection has no worker. The project-wide BB inventory SHALL include hidden, live and archived Loop workers. An incomplete or conflicting inventory SHALL identify its gap and retain the checkout claim and any archive hold.

#### Scenario: A replacement worker appears after the first page

- **GIVEN** a settled run has a predecessor with a hidden, archived replacement worker on a later page of a multi-page inventory
- **WHEN** the owner requests release while that worker has a running command
- **THEN** Loop identifies the blocking predecessor, call and worker and retains the claim
- **WHEN** discovery accounts for every worker and all settlement and operation-specific checks subsequently pass
- **THEN** the requested release can complete

#### Scenario: An earlier worker changes archive state during close

- **GIVEN** a hidden earlier Loop worker for the bound run or a predecessor has unresolved retry work and is missing from the attached-worker and saved-writer records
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

- **WHEN** settlement reaches worker inventory proof and the detected BB server version is below 0.52.0 or a prerelease, so the BB list contract cannot be qualified, or the version cannot be read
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

The shared proof SHALL account for each implicated request and turn using BB events. An accepted request SHALL have a matching start and consistent terminal outcome for the same worker, provider session and turn. An unstarted request SHALL have exact rejection evidence without acceptance or execution. Independent operation and process settlement SHALL also be required.

#### Scenario: An idle worker has an unproven earlier turn

- **GIVEN** an implicated worker is idle after a later completed turn and has no unmatched foreground items
- **WHEN** the owner requests ordinary resume and BB worker history lacks a matching terminal outcome for an earlier turn or contains conflicting evidence about that turn
- **THEN** Loop identifies the implicated run, call, and worker and reports the turn evidence gap or conflict
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero Loop runs

### Requirement: Final terminal-session inventory for settlement

The shared proof SHALL reread the BB terminal-session inventory for every implicated worker in the final worker recheck after the final background-task read and the event-history recheck. An incomplete inventory or live terminal SHALL block ordinary resume and checkout release.

#### Scenario: A terminal session appears during the final worker recheck

- **GIVEN** the initial terminal inventory is empty
- **WHEN** a terminal session becomes live during the final background-task read and the worker event tail stays stable
- **THEN** the final terminal read detects the live session and Loop identifies the implicated run, call, worker, and terminal
- **AND** Loop preserves the handoff, claims, and accepted evidence, records no scope decision or attempt reservation, submits zero Loop runs, and withholds checkout release

### Requirement: Settlement of automatic same-worker retries

The shared proof SHALL require positive BB evidence that the automatic retry path for each implicated failed request can no longer enqueue or dispatch. It SHALL account for every retry already queued or dispatched, including delivery and turn settlement where applicable. Unproven retry closure or unaccounted retry work SHALL block ordinary resume and checkout release.

#### Scenario: An automatic retry can still enqueue or dispatch

- **GIVEN** the run and its call are terminal and a BB automatic retry for the failed request is held after failed-request validation and before recording a queue entry or request
- **AND** the worker is idle after a later completed turn, with an empty queue, an absent or older retry decision, and complete retained history through a stable tail
- **WHEN** the owner requests ordinary resume without positive BB evidence that the automatic retry path can no longer enqueue or dispatch
- **THEN** Loop identifies the implicated run, call, and worker and reports the unresolved automatic retry
- **AND** Loop preserves the handoff, claims, and saved evidence, records no scope decision or attempt reservation, and submits zero Loop runs
- **AND** the checkout remains claimed during release checks

### Requirement: Per-project phase model preferences

Loop SHALL offer an optional provider, model, reasoning and speed tier selection for each of the five phases in BB’s OpenSpec Loop settings, for all projects and for each BB project. Preferences SHALL persist across reloads. At handoff start each phase SHALL use the starting project’s selection, else the all-projects selection, else BB’s effective inherited selection from the starting thread, subject to explicit acceptance at admission.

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
- **WHEN** Loop dispatches that phase under its provider, model and reasoning pin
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

Loop SHALL freeze each phase's full explicit provider, model and reasoning selection after catalog validation in the pinned workspace. New authorized attempts SHALL use those selections. Before reserving an attempt Loop SHALL check applicable providers against the parent's current inherited permission mode.

#### Scenario: Different providers perform related work

- **GIVEN** Apply and Verify have different effective providers
- **WHEN** Verify reports findings and Loop dispatches Repair and an independent Verify recheck
- **THEN** the repair uses Apply’s selection and skill, and the recheck uses Verify’s selection and skill
- **AND** Revise uses its own selection, any dispatched Inspect uses Archive’s selection, and a fresh worker on explicit owner resume uses the frozen selection for its phase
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

#### Scenario: Inherited and explicit selections use the pinned environment

- **WHEN** a phase has no override
- **THEN** Loop resolves BB's effective starting-thread provider, model and reasoning level in the pinned environment, and normalizes unsupported inherited reasoning only to BB's model default
- **AND** an exact default qualifies for known empty reasoning support
- **AND** an implicit ACP default with unknown discovery and no advertised reasoning levels cannot qualify for explicit dispatch. Loop identifies each affected phase and applicable selection or override action before reservation

#### Scenario: The selection becomes unavailable

- **WHEN** admission or explicit resume cannot validate the applicable full selection or inherited permission mode
- **THEN** Loop reports the affected phases and selection before any new reservation or submission, and preserves any predecessor binding
- **WHEN** a catalog or environment changes after qualification and BB rejects the selected execution at dispatch or the observed worker does not match
- **THEN** the attempt reports the affected phase and exact available failure or mismatch without clearance, fallback selection or replacement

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
After a Loop run ends, Loop SHALL report a worker whose reporting turn or thread has not yet settled as `settling` in status, not as a blocker, for up to 10 minutes after the run ended. Settling SHALL become a settlement blocker when that window passes or the worker's lifecycle evidence conflicts.

#### Scenario: The run ends before the reporting turn
- **WHEN** the execution record shows the run terminal while its reporting worker's turn has started without a terminal outcome, or the worker thread is still active with no background task
- **THEN** status reports `settling` with the run, call and worker, and no settlement blocker
- **AND** a later status or `advance` rechecks the worker with no owner action while the window remains open
- **AND** the parent treats settling as progress, explains it on request and asks for no owner action

#### Scenario: Settling exceeds the window
- **WHEN** the worker has not settled 10 minutes after the run ended
- **THEN** status reports the settlement blocker with its existing run, call, worker and task details

#### Scenario: Lifecycle evidence conflicts
- **WHEN** the worker's lifecycle evidence conflicts, such as two terminal outcomes for one turn
- **THEN** status reports the settlement blocker immediately

#### Scenario: Delegated progress needs more settlement evidence
- **WHEN** a delegated attempt finishes with only matching settling progress
- **THEN** Loop dispatches nothing and hands that exact completion to the parent
- **AND** the parent can recheck advance serially only on matching progress for that attempt within the remaining ten-minute window
- **AND** a hard blocker, conflicting evidence or expired window ends these checks and preserves the claims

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

Loop SHALL record begin refusal at its source. A refused worker SHALL stop without phase edits or a result. Before granting clearance, Loop SHALL prove the exact live caller against the saved attachment, BB worker evidence and complete project inventory, and rule out conflicting workers for the attempt.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops without writing and without submitting a separate execution result, and no clearance, writer grant or accepted outcome follows from the refusal

#### Scenario: An earlier worker lacks attribution at replacement clearance

- **GIVEN** a candidate Apply worker is attached and the inventory contains an earlier worker of the same owner that could make the candidate a replacement
- **WHEN** a metadata response used for clearance omits the earlier worker despite including it in the request, even if a later settlement read would return it
- **THEN** Loop records the refusal with the implicated worker and any known run or call, preserves the checkout claim and existing grants, and records no new grant
- **AND** a second worker attributed to the same attempt, or invalid or contradictory attribution for a relevant worker, also blocks clearance

#### Scenario: Worker attribution permits an ordinary Apply grant

- **GIVEN** the exact live Apply caller is established and the settled predecessor worker is still listed with complete attribution
- **AND** the inventory also includes a worker with a verified distinct lifecycle owner and no contradictory execution link
- **WHEN** the Apply worker requests clearance, the metadata response omits that worker's row, and the predecessor settlement and other clearance checks pass
- **THEN** Loop saves exactly one new grant for the exact run, attempt, call and worker

#### Scenario: A replayed turn or foreign thread presents an assignment

- **WHEN** a queued retry, restart continuation, foreign thread or later turn presents identifiers for a saved assignment
- **THEN** the tool verifies the original worker, live dispatch and current attempt before granting phase access, recording results or authorizing native Archive
- **AND** stale, conflicting or unavailable proof cannot establish authority from a copied prompt or metadata

#### Scenario: Live evidence contains an unexplained additional start or acceptance
- **WHEN** a worker presents the correct spawn and accepted input but the same worker's history contains another start or accepted input that does not belong to that single attributable turn, even without another request event
- **THEN** Loop refuses begin, acceptance of a new result and native Archive authorization under the live gate
- **AND** the ordinary unique original turn remains eligible when the other gates pass, and the settlement rules still account for exact completed retry lineage independently

### Requirement: Ownership during brief preparation
The system SHALL durably reserve the owning parent, pinned host, implementation checkout and named change before a delivery parent writes planning files. A preparation SHALL confer planning authority only. It SHALL be distinct from an admitted workflow and SHALL respect active checkout, change and native archive claims.

#### Scenario: Concurrent parents prepare or start
- **WHEN** overlapping parents attempt to prepare or start conflicting work
- **THEN** only the winning owner can proceed and the other receives the conflict before planning writes or worker submission
- **AND** an archive reservation and conflicting preparation cannot both succeed on the same physical planning root

#### Scenario: The same parent resumes preparation
- **WHEN** the same parent returns with the same brief after an interruption
- **THEN** Loop returns the same preparation for its pinned change and allows the parent to finish missing artifacts
- **AND** a conflicting brief, changed pinned directory identity or foreign owner cannot take over that preparation

#### Scenario: Preparation is promoted
- **WHEN** the owning parent starts the prepared change
- **THEN** Loop requires complete native plan admission and atomically promotes the preparation into the ordinary delivery handoff
- **AND** promotion preserves the exact original brief under the preparation ID, which becomes the handoff ID
- **AND** failed admission preserves the preparation and performs zero submissions
- **AND** repeated or concurrent starts return the same reservation and run ID with at most one independent Review submission

#### Scenario: The owner abandons preparation
- **WHEN** its owner releases an unpromoted preparation
- **THEN** Loop releases its reservation without removing plan files or dispatching a worker
- **AND** a release cannot close an admitted delivery handoff

#### Scenario: The preparation receipt is owner-scoped
- **WHEN** the parent prepares work or requests the preparation receipt before promotion
- **THEN** the owning parent can read the original brief in that receipt and another thread cannot read it through preparation status
- **WHEN** the owning parent looks up that ID after promotion
- **THEN** it receives the ordinary handoff report and Loop adds no brief content from the preparation to that report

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

Loop SHALL build the compact closeout card and delivery views from saved records alone. Opening a view SHALL require no live worker, host or workspace read and SHALL perform no reconciliation, dispatch, cancellation or release. The card SHALL offer navigation only. The parent CLI SHALL remain authoritative for status, including execution and settlement.

#### Scenario: Stock Workflows is unavailable

- **GIVEN** the parent owns an open handoff and Workflows is unavailable or the workspace host does not respond
- **WHEN** the card is read
- **THEN** the card still lists the handoff and its reason from the saved record

#### Scenario: The owner acts on a listed handoff

- **WHEN** the owner wants to answer, resume, stop or close a listed handoff
- **THEN** the card offers only navigation and the owner uses the existing controls in the thread

### Requirement: Closeout card limited to the owning thread

Loop SHALL scope saved views to records owned by the named thread and use the thread BB renders them for. Delivery and attempt reads SHALL match all supplied selectors together. BB does not identify the calling thread to the plugin, so a local client naming another thread can read its supported view data. Loop SHALL document that limit.

#### Scenario: Two parents own handoffs

- **GIVEN** parent A and parent B each own an open handoff
- **WHEN** the card is read for parent A
- **THEN** it lists only parent A's handoff

#### Scenario: An unknown thread is named

- **WHEN** the closeout read names a thread that owns no Loop record
- **THEN** it returns an empty list and changes no record

#### Scenario: Concurrent and repeated deliveries
- **WHEN** the same change name occurs in independent workspaces or a later delivery
- **THEN** each view identifies its own handoff and never combines their entries
- **AND** a run from a sibling handoff cannot satisfy a selection even for the same owner
- **AND** quarantine of one record grants no access to another

#### Scenario: A local viewer knows the exact decision identifiers
- **WHEN** a client reads any Loop view, including history, for the named parent
- **THEN** the supported view contains only safe selectors and typed progress for the decision, without form payload, options, reasoning, answers, interpretation or private evidence
- **AND** the actual interaction stays under BB's conversation access rules and Loop view access creates no submission authority

### Requirement: Closeout card refresh

Loop SHALL invalidate the affected composer, delivery and attempt views on saved changes without depending on a timer or status call. It SHALL refresh on remount and keep a late response from replacing a newer view or selection.

#### Scenario: The owner answers a decision

- **GIVEN** the card shows a pending owner decision
- **WHEN** the owner records the answer through the CLI
- **THEN** the card refreshes and no longer shows that decision as pending

#### Scenario: A background step changes a record

- **WHEN** a lifecycle handler records execution facts for an attempt
- **THEN** saved execution changes invalidate affected run views and any affected card data
- **AND** the handler cannot change delivery disposition, decide a next phase or release a claim

#### Scenario: The saved set changes while a view is open
- **WHEN** a preparation is promoted, ownership changes, a predecessor gains evidence, a checkout is released or retention removes a record
- **THEN** affected views refresh for both former and current owners where applicable
- **AND** missing or expired details become unavailable and a closed entry leaves the open list

#### Scenario: A refresh is missed or fails
- **WHEN** invalidation fails or a read is delayed or fails
- **THEN** saved facts and permissions are unchanged, read errors are visible and any retained data on error is marked stale
- **AND** reopening fetches current saved facts even after a missed signal

#### Scenario: A worker or archive settlement changes a record

- **WHEN** a phase worker's tool call or an explicit archive settlement saves a record the owner holds
- **THEN** the owner's card refreshes without any action from the owner or the parent agent

#### Scenario: The checkout is released

- **WHEN** Loop closes the owner's last open handoff or releases the owner's last active preparation
- **THEN** the card refreshes and is hidden

#### Scenario: A composer response changes the delivery
- **WHEN** Loop records a presentation, receipt, cancellation, clarification, resolution or resumption
- **THEN** affected views refresh from the saved facts without waiting for another parent command
- **AND** a delayed response cannot restore an obsolete prompt or replace a newer decision state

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
- **WHEN** an Archive worker finishes running its helper or ends with an existing intent
- **THEN** only Loop's native disk observation and settlement proof can confirm the archive
- **AND** a model result from Archive can only report an escalation or block

#### Scenario: A worker separates the proposed action from the authority needed
- **WHEN** a worker submits an escalation with a decision, question, evidence, consequence and boolean `planRevision`
- **THEN** either `routine` or `scope` can request continuing under the existing plan or revising it, and neither request starts another phase
- **AND** a native `permission` request cannot request a revision or open a Loop decision
- **WHEN** the combination is invalid, an unknown field is present or the request accompanies another destination
- **THEN** the same live worker can correct it in the same call before any result is saved

#### Scenario: Delegation respects the checker limit
- **WHEN** an authorized settled checker returns a valid iterate with no stop and every other gate passes
- **THEN** Loop can dispatch only the fixed correction, followed on a qualified next by a fresh independent checker
- **AND** only the existing assessed native Review defect exception can permit Revise despite that specific assessment blocker
- **WHEN** progress stops, a result is invalid or absent, the phase escalates or a blocker prevents that transition
- **THEN** delegated execution starts no successor and the parent retains the exact outcome and evidence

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

The owning parent SHALL resolve routine issues within approved scope and obtain explicit human direction for changed intent, criteria, consequential choices or new authority. Loop SHALL retain each decision and its original evidence through interruption and block dependent work until explicit, qualified resume delivers the answer to a fresh bound attempt. Material plan changes SHALL require Revise and independent Review.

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
- **AND** Loop identifies the exact worker and its native interaction. The human uses the original interaction to approve or deny the action, and a Loop scope answer cannot resolve it.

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
- **WHEN** any non-escalation phase or `advance` is requested while a decision is pending or answered but unconsumed
- **THEN** Loop refuses clearance or reserves no successor until all governing decisions are answered and an explicit resume naming the exact set passes its checks

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** if no revision is required and all resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: An Apply or Repair completion has plan drift
- **WHEN** Apply or Repair submits a valid `next` result and Loop observes drift in planning content other than checkbox state or in relevant main specs against the reviewed inputs
- **THEN** Loop preserves the accepted `next` result and records the observed difference separately
- **AND** Loop does not automatically route to Revise, retry Apply, or advance to Verify or Archive. It requires a human scope answer through the parent, and Verify remains ineligible until Revise and fresh independent Review clear the plan

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports `iterate`
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or successor attempt
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid `next` result with zero findings remains eligible on the same inputs

#### Scenario: An answered routine decision is carried into clearance
- **WHEN** an authorized parent resolves a routine clarification within the agreed scope and the fresh eligible worker receives the saved answer
- **THEN** clearance preserves its routine decision kind and separate source link, with the chosen operation separate from that authority
- **AND** material scope changes and irreversible choices require explicit human direction conveyed by the owning parent, and BB handles native authority in its original interaction
- **AND** Loop records the exact parent action and target, with no independent proof of human identity from that record

#### Scenario: A reconnect test is missing
- **WHEN** Apply escalates before editing artifacts because the plan omits a case for the agreed reconnect behavior
- **THEN** the parent checks the applicable brief, approved criteria, evidence and previous answers and can resolve a routine revision without a human response
- **AND** the plan changes only in Revise after settlement and qualified resume

#### Scenario: A proposed correction would change reconnect behavior
- **WHEN** a routine request turns out to require a choice between materially different behaviors
- **THEN** the parent elevates it to require human direction and presents the question, evidence, alternatives, consequences and a recommendation, allowing a custom answer
- **AND** Loop preserves the original request, records the elevation and refuses a parent-only answer or downgrade
- **AND** silence confers no authority, and changing agreed behavior requires revision and independent checks

#### Scenario: An unexpected issue has no structured question
- **WHEN** the current completed call has an accepted escalation without a decision or a saved pre-intent blocker needing judgment
- **THEN** the parent can inspect it and open a routine or human decision linked to that exact source without replacing any verdict
- **AND** an unresolved escalation stays held, and a cause described only in prose cannot create a decision or select a phase
- **AND** a missing result alone, permission, settlement problem, owner stop or uncertain dispatch supplies no such authority

#### Scenario: A proposed revision coincides with drift
- **WHEN** Loop independently detects unexplained changes to reviewed plan meaning or relevant canonical specs after implementation starts, including alongside a routine answer or request
- **THEN** the observed drift requires its own explicit human direction and recheck of those inputs, even if the files are later restored
- **AND** an intended revision cannot authorize the drift or displace outstanding evidence

#### Scenario: An Apply answer precedes a separate drift decision
- **GIVEN** a routine Apply question on the current attempt, answered or still pending
- **WHEN** Loop detects drift requiring human direction before reservation
- **THEN** Loop retains both decisions with their own sources, answers or pending states and the observed drift fingerprint across reload
- **AND** the earlier resume naming the routine decision alone remains ineligible even after the human answers
- **AND** only a qualified revision naming both decisions once each can consume both resolutions atomically with one Revise reservation
- **AND** a changed drift fingerprint at resume, dispatch recovery or first clearance preserves the hold and prevents the affected action
- **AND** on matching inputs the eligible worker receives both answers in saved order even if the request listed them in reverse

#### Scenario: An unchanged escalation repeats
- **WHEN** a fresh call reaches the same unresolved source and checked inputs and the parent proposes the same operation again
- **THEN** Loop identifies the prior attempt and refuses repeated unchanged continuation even if wording or decision identifiers differ
- **AND** the parent must change approach within authority or stop, and cycling through answers or revisions cannot create an unbounded repair path

#### Scenario: An unfamiliar choice needs a human response
- **WHEN** investigation of an existing decision establishes a material choice or missing human authority
- **THEN** the owning parent presents that human decision once in its conversation, using the saved question and relevant context, useful alternatives with consequences, a recommended option with reasons and room for a custom answer
- **AND** the form identifies the exact delivery, attempt and decision and an unfamiliar topic requires no new decision category
- **AND** the parent resolves a novel issue within agreed terms or an ordinary revision without a human interaction
- **AND** neither a recommendation nor silence supplies a response, and waiting starts no successor, archive or release

#### Scenario: The person selects an option or writes an answer
- **WHEN** BB returns one valid selection from the saved options or a nonblank custom response for the current presentation
- **THEN** Loop saves that selection with its original meaning or the exact submitted text, presentation reference, source and time against the decision before acknowledging receipt to the parent
- **AND** the parent receives a reference and can inspect the original through exact owner status
- **AND** receipt alone leaves the decision unresolved and grants no operation, permission or phase

#### Scenario: The response needs clarification
- **WHEN** the parent cannot establish the intended outcome from the response
- **THEN** it keeps the original response and asks a focused clarification linked to it before resolving that decision
- **AND** only the current response can complete the resolution, which retains the relevant human words separately from the parent's interpretation
- **AND** the conversation and all responses remain attributable in order, with only one governing resolution for that decision

#### Scenario: The composer interaction ends without a proven response
- **WHEN** the person cancels, the interaction times out, is aborted, fails or is interrupted by disposal or restart before a valid receipt is saved
- **THEN** Loop keeps the decision pending, shows what is known and requires owner inspection before another presentation
- **AND** neither a timeline row, lost acknowledgement, nearby message nor automatic tool failure is an answer
- **AND** where the renderer is unavailable the owning parent can obtain and record explicit free text in that conversation under the same decision and authority checks without a competing live request

#### Scenario: A decision suspends delegated progress
- **WHEN** a decision is required in a delegated delivery
- **THEN** Loop suspends delegated transitions and preserves the exact attempt and required independent checks
- **AND** an answer, receipt, interpretation, delayed completion or grant alone starts no work
- **WHEN** the owning parent explicitly resumes within the admitted scope and all decision and launch checks pass
- **THEN** the sole successor records that continuation against the exact predecessor, complete governing decisions and selected operation
- **AND** only a still-authorized grant can carry forward to that attempt, with fresh independent checks after a revision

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

The originating parent SHALL emit the first admission's delivery directive once on receipt, including for a workerless attempt. It SHALL use exact completed IDs for parent advances and yield quietly on ordinary active work. It SHALL inspect held launches passively and report actionable holds, decisions, requested updates and the final disposition.

#### Scenario: An active run is bound
- **WHEN** start, advance or owner-authorized resume returns a Loop run that is queued or running with a verified attached worker
- **THEN** the delivery view identifies the current run, execution state and observed phase or pending phase
- **AND** at first active launch the parent makes the applicable parent wake-up conditions and exact terminal recovery discoverable in the view or initial acknowledgement
- **AND** the parent emits a supplied initial directive as a standalone line and sends no routine phase narration or successor directive
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while the phase continues independently

#### Scenario: The owner requests monitoring or status
- **WHEN** the owner explicitly requests ongoing updates in chat while a run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the Loop status and exact run details
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome
- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent gives the initial delivery receipt once and goes idle while active work continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** on a matching completion notice requiring advance the parent runs `bb openspec-loop advance <completed-run-id> --json`, yields on ordinary active successors and reports any required intervention or final disposition once

#### Scenario: The bound run is already terminal
- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent uses exact status and the existing rules for advance, closeout and inspection, reports actionable or final outcomes and emits only a supplied initial directive

#### Scenario: An operation returns a terminal rejection without a worker

- **WHEN** start, advance or owner-authorized resume returns a reserved attempt with a proved no-worker rejection, including in an error response
- **THEN** the parent reports its exact run ID, phase, diagnostic and the held checkout, and emits only a supplied initial directive
- **AND** the receipt shows the rejected execution without a worker launch or active-worker wake-up expectation, and the parent uses only authorized controls for any follow-up

#### Scenario: Submission is still unproven
- **WHEN** start, advance or owner-authorized resume leaves submission pending, including after a lost acknowledgement
- **THEN** the parent reports the reserved run's ID, phase and held reason and emits only a supplied initial directive without asserting that a worker started
- **AND** if the operation's own response is lost, the parent inspects the handoff or known attempt using status and reports the saved reservation when found
- **AND** the parent does not resubmit, poll for a phase completion without evidence of active work, or infer rejection from a missing worker

#### Scenario: A completion notice repeats or a successor already exists
- **WHEN** a completion arrives after Loop has already advanced that run
- **THEN** the parent recognizes the saved successor or final disposition and keeps original failures attributable without another launch, repeated preview or duplicate routine report

#### Scenario: A lifecycle signal arrives early, repeats or is lost

- **WHEN** a lifecycle event arrives before attachment, is redelivered, or was missed during reload
- **THEN** Loop records or rechecks completion only for the exact attempt and the matching worker request and turn
- **AND** a wake-up sent by Loop to the original parent carries the exact immutable execution ID and cannot authorize a successor by itself
- **AND** when delivery is uncertain, saved completion remains inspectable and the owning parent can issue advance for that exact ID

#### Scenario: An exact terminal attempt is discovered without a delivered notice
- **WHEN** the owning parent inspects a terminal attempt during an authorized follow-through
- **THEN** it can use advance for that exact ID under the normal gates
- **AND** a one-off progress request stays passive and a missing notice causes no automatic resend or polling service

#### Scenario: Archival becomes visible before exact terminal evidence
- **WHEN** BB marks a worker thread archived before Loop can read the original terminal turn or matching queued cancellation
- **THEN** archival alone records neither a terminal outcome nor settlement
- **AND** when exact terminal evidence becomes available, callback or reload can record the first terminal outcome without overwriting a true terminal result or cancellation
- **AND** that terminal evidence can trigger at most one completion notice, and full writer settlement still governs continuation and release

#### Scenario: BB returns a completion notice sequence
- **WHEN** BB reports a sent completion notice with a non-null parent thread event sequence
- **THEN** Loop retains that sequence on the exact completed run and exposes it as `execution.notice.messageSequence` in that run’s status
- **AND** a reply concurrent with advance stays on the predecessor and leaves the single successor and its launch unchanged
- **AND** the sequence alone proves neither acceptance nor wake-up and grants no authority to advance or release the checkout

#### Scenario: The send has no usable sequence
- **WHEN** BB queues a notice, returns a null sequence or the send reply is lost
- **THEN** the notice has no recorded event sequence and the saved completion remains available for inspection and authorized advance
- **AND** Loop does not resend the notice or infer a sequence from nearby events

#### Scenario: A decision tool detaches and later reports a response
- **WHEN** BB reports that the question is waiting
- **THEN** the parent can yield without holding a command open, polling or asking again
- **WHEN** BB delivers a result into an active turn or starts a new parent turn
- **THEN** the parent inspects that exact decision, checks the saved receipt and interprets the response before requesting any continuation
- **AND** a missing, repeated or late message cannot substitute for a saved response, a phase completion or authorization to resume
- **AND** the parent explicitly resumes eligible work and handles subsequent exact completions under the applicable continuation authority without requiring the person to run a command or restart delivery

#### Scenario: An ordinary delegated successor starts
- **WHEN** a fresh qualified completion results in a single verified delegated launch
- **THEN** Loop records the reason for omitting the routine parent notice against that predecessor, and the parent need not call advance or relay progress
- **AND** duplicate events and later inspection cannot turn that omission into another launch or routine notification
- **AND** an already claimed send and its actual receipt remain attributable to their original attempt

#### Scenario: A delegated transition needs the parent
- **WHEN** a verified completion requires parent action, including failed execution, a decision, blocked progress or final Archive reconciliation
- **THEN** Loop uses the existing bounded notice for that exact run to the originating parent
- **WHEN** a reserved successor is rejected, held or has uncertain dispatch without a verified worker to report completion
- **THEN** Loop surfaces the exact successor and reason once to the owning parent and in delivery progress, even if no subsequent worker event can occur
- **AND** a launch hold identifies the inspection target without inventing a terminal event, worker, acceptance or authority to resend
- **AND** uncertain notification delivery remains inspectable with no repeat send for the same notice

### Requirement: Open handoff closeout card
Loop SHALL show one compact closeout card above the parent composer listing each open handoff and active preparation by change name and single saved hold reason. Each row SHALL be keyed to its distinct saved selector for navigation without displaying the selector. Each open delivery SHALL provide a route back to its live view. Loop SHALL hide the card when nothing remains open.

#### Scenario: An owner decision is pending
- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as waiting for an owner decision with its typed hold reason

#### Scenario: Hold reasons follow a fixed precedence
- **GIVEN** an open handoff matches more than one hold reason
- **WHEN** the card lists it
- **THEN** it shows the first reason that applies, in this order:
  1. a pending owner decision;
  2. archive confirmed while the checkout is still held for writer settlement;
  3. inspection required;
  4. an archive hold;
  5. a held or rejected launch;
  6. stopped by the owner;
  7. a saved baseline adoption awaiting resume or resumed clearance;
  8. the checkout held for delivery

#### Scenario: The owner adopts an inspected interrupted baseline

- **WHEN** the owning parent records a valid adoption of the inspected inputs
- **THEN** the card shows the saved adoption awaiting resume, and after dispatch it shows the resumed attempt awaiting clearance while the adoption still governs that attempt
- **AND** a new unresolved owner hold takes precedence, and the card uses only saved typed facts throughout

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
- **THEN** the card shows the applicable single typed hold reason
- **AND** it reads only saved records and offers no mutation controls

#### Scenario: A local client asks for passive closeout data
- **WHEN** a client names a thread holding an open decision, escalation, inspection or quarantined delivery
- **THEN** the card RPC includes the supported selectors, change name and typed reason only
- **AND** it omits questions, answers, prepared brief, result or blocker prose, permission details, inspection differences and raw diagnostics
- **AND** the saved selector supports navigation without displaying identifiers or commands, and exact details remain available through the owning parent's CLI context

#### Scenario: A response still needs interpretation
- **WHEN** the owner has submitted a response but a resolution or clarification remains outstanding
- **THEN** the card keeps the decision hold and opens the same delivery view with the current response state
- **AND** it offers no second form and exposes no decision text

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
- **AND** the current terminal Loop run ended in a failed live Verify before Loop accepted an outcome for that call
- **AND** Loop has a saved Apply acceptance for the exact successful predecessor run, attempt, call, worker and full snapshot fingerprint
- **AND** the current full snapshot matches that checkpoint, the workspace and change directory match their pinned identities, and the same owner answers are in force with no outstanding decision, revision or Review finding
- **WHEN** the owner requests ordinary resume or resume with `--verify-only` and the full settlement proof passes
- **THEN** the winning reservation launches one new attempt with the bound run as predecessor and a fresh live Verify as its first call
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
- **AND** each transition requires the target phase's clearance gates and settlement proof; no phase sequence is assumed inside one recorded call

#### Scenario: A direct Verify run fails before clearance
- **WHEN** a direct Verify run's initial worker fails before Loop grants clearance
- **THEN** a later clearance request revalidates the complete checkpoint, inputs, identity, answers and settlement before granting authority
- **AND** missing or conflicting proof keeps the claims held and starts no other route

#### Scenario: A later operation checks resume ancestry
- **WHEN** Loop checks settlement for a handoff whose attempt ancestry includes a direct Verify entry, including when a later run takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor and workers alongside the other supported entries
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

### Requirement: Accepted evidence across phase runs
Loop SHALL retain accepted results by exact call throughout handoff retention and supply the latest accepted outcome of each phase to later phase workers. Each entry SHALL identify phase, run, attempt, call, worker and whether the accepted inputs still match. Historical inspection SHALL preserve attributable clearance refusals independently of current eligibility.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without serializing workspace or skill metadata, rechecks, prior evidence, the prepared brief or owner answers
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
- **AND** status distinguishes the execution outcome from the full accepted phase result

#### Scenario: The prepared brief is clearance evidence
- **WHEN** the exact live Review or Revise worker for a prepared handoff receives successful begin clearance
- **THEN** it receives the exact original brief from the promoted preparation, including after reload
- **AND** recorded owner answers for that attempt remain separate and ordered, so the latest authorized direction on a criterion governs
- **WHEN** attachment is pending, the caller is refused, the assignment is for another phase, or the handoff has no promoted preparation
- **THEN** Loop supplies no original brief from the preparation in the phase response
- **WHEN** Loop builds worker launch arguments, delivery reports, diagnostics or forwarded phase evidence
- **THEN** Loop adds no brief content from the preparation
- **AND** saved worker results and authorized owner answers retain their existing transport

#### Scenario: History outlasts the worker context
- **WHEN** repeated permitted resumptions accumulate more than 48 accepted calls and a successor replaces the current result or clears a live refusal
- **THEN** exact owner inspection still returns the earlier call's accepted evidence or recorded refusal, even after reload
- **AND** a later blocker stays distinct from a prior acceptance
- **AND** workers receive bounded recent context plus required references, and retention alone grants no clearance, continuation or archive authority

#### Scenario: A second decision follows a first revision
- **WHEN** the parent answers another decision on the same handoff and an eligible successor obtains clearance
- **THEN** the worker receives the applicable ordered answers, requested and chosen operations, authority and exact source references, including earlier decisions still governing the work
- **AND** owner inspection links each original question, evidence, consequence, request, any elevation, answer, source, times and consumption to its own delivery, run, attempt and call
- **AND** resolutions by the parent are distinguished from human direction conveyed by the parent, and neither rewrites a worker result
- **AND** saved history shows the phase and decision state on the original attempt and keeps sensitive details in authorized inspection and clearance

#### Scenario: A human response amends one criterion
- **WHEN** a fresh eligible worker obtains clearance after the parent resolves a human decision
- **THEN** the worker receives the exact applicable answers, their sources and the parent's separate interpretations in order, linked to the original evidence and chosen operation
- **AND** an amendment supersedes only the affected criteria, and a material change goes through Revise, fresh independent Review, Apply revisiting affected work and fresh independent Verify
- **AND** a clarification with unchanged prerequisites resumes the earliest eligible work under the existing rules, with no reuse of the interrupted worker's authority
- **AND** a missing or inconsistent receipt, resolution or prerequisite blocks the affected clearance

### Requirement: Loop phase execution

Loop SHALL assign each reserved phase attempt an immutable run ID before dispatch and retain its predecessor and execution evidence with the handoff. It SHALL dispatch at most one BB worker in the pinned workspace and attach the exact worker before clearance. Loop SHALL use BB's inherited effective permission policy and SHALL require no Workflows plugin or new operator configuration.

#### Scenario: An eligible handoff enters Review

- **WHEN** the owner hands off an eligible change
- **THEN** the winning reservation permits one independent Review worker, with the frozen phase selection, inherited permissions and the pinned project and environment
- **AND** the reservation records the immutable run ID, owning parent, handoff, phase, call and direct predecessor when present
- **AND** the receipt identifies the run even before attachment and shows the exact worker only after attachment is verified

#### Scenario: Only first admission instructs the parent to emit a preview
- **WHEN** concurrent starts or preparation promotion reserve the first attempt
- **THEN** only the winning invocation includes `previewDirective` keyed by handoff in its JSON and corresponding formatted receipt, including on rejection or uncertain dispatch
- **AND** replay, inspection, advance and resume identify their exact attempts without repeating the instruction or adding a preview for a successor
- **AND** every applicable receipt preserves delivery and run identity, phase, execution state and attributable diagnostic without retransmitting the entire history

#### Scenario: The reservation winner receives a spawn acknowledgement

- **WHEN** the winning reserving invocation receives the worker identity from its single dispatch
- **THEN** Loop attaches that worker only to the same attempt, after verifying the exact call, owner, project, pinned environment and host, origin and selected execution
- **AND** the worker must still pass live clearance for that assignment before accessing the change
- **AND** an ID furnished by a later client or matching worker metadata alone cannot bind an attempt

#### Scenario: A worker reaches begin before attachment

- **WHEN** the worker requests clearance before its spawn reply has been attached
- **THEN** it waits read-only for a bounded interval or receives a held diagnostic, without access to phase evidence or authority to proceed
- **AND** only exact positive evidence can grant clearance for that call

#### Scenario: An ordinary thread or Workflows worker uses BB

- **WHEN** BB configures the agent tools for an ordinary project thread, a stock Workflows worker or a Loop worker
- **THEN** only the Loop worker is offered the phase tool for its assignment
- **AND** calling the tool still requires the live Loop attachment and dispatch evidence before phase authority is granted

#### Scenario: The owner or environment changes before dispatch

- **WHEN** an initial launch, resume, parent or delegated advance or eligible recovery of a never-dispatched reservation reaches dispatch after the parent is deleted, archived, moved outside the pinned project or environment, or the environment is unavailable, belongs elsewhere or runs on another host
- **THEN** Loop dispatches no worker, retains the claims and records the applicable diagnostic
- **AND** a failed lookup has the same effect, and an eligible explicit resume can complete a proven never-dispatched reservation after its lease expires

#### Scenario: The owner moves during spawn

- **WHEN** the parent moves after the final launch check and before the worker requests clearance
- **THEN** the spawn targets only the originally pinned environment, and clearance is withheld while owner or workspace identity differs
- **AND** the worker and any late reply remain attributable to the original attempt and exact replay creates no second worker

#### Scenario: Dispatch is rejected or uncertain

- **WHEN** authoritative evidence for the exact dispatch proves rejection before worker creation and proves no work can still dispatch for the attempt
- **THEN** Loop records a terminal rejection with the run ID, phase and diagnostic, preserves the predecessor evidence, and reports that no worker started
- **AND** ordinary explicit close or resume uses the existing gates for the recorded execution state
- **WHEN** worker creation or dispatch remains uncertain
- **THEN** Loop returns the same run ID and the reason it is held, preserves predecessor evidence and grants no clearance, ordinary release or resend
- **AND** lack of a reply, worker record or event cannot establish rejection or absence

#### Scenario: An accepted payload exceeds process argument limits

- **WHEN** a supported answer or saved result includes large or quote-heavy evidence
- **THEN** Loop preserves it in its recorded form and supplies it to the authorized worker through clearance without a process argument limit or a model-written copy

#### Scenario: The spawn reply is lost

- **WHEN** two invocations compete to start, advance or resume the same attempt and the winner loses its spawn reply
- **THEN** only the winner calls spawn and the other invocation inspects the same reservation
- **AND** Loop attaches only on independent evidence identifying the original dispatch and exact worker for the same attempt
- **AND** an ID hint, elapsed time, absence from an inventory, or a single surviving metadata match supplies no proof of identity or absence
- **AND** missing, ambiguous or conflicting evidence keeps the attempt visibly held with no clearance, additional spawn or automatic release

#### Scenario: An acknowledgement is saved before processing is interrupted

- **WHEN** Loop has durably saved the original worker acknowledgement and independent BB evidence matches the same attempt
- **THEN** an explicit recheck can finish binding without restarting work
- **AND** a late state change is recorded only against that execution and any owner stop or abandonment that already won remains effective

#### Scenario: An uncertain resume survives reload

- **WHEN** an in-flight resume has no exact binding after reload
- **THEN** Loop preserves the predecessor and holds the request for inspection with a concrete diagnostic and recheck action
- **AND** any later attachment requires exact evidence and preserves stop and quarantine rules

#### Scenario: A live reserver holds a reservation

- **WHEN** another start, alias replay, advance or resume reaches a reserved attempt before the reserving invocation's lease expires
- **THEN** only the reserving invocation can dispatch and the other invocation makes a passive inspection without revalidation or submission

#### Scenario: A crash separates reservation from launch

- **WHEN** the reservation lease expires and the reservation is proven never to have entered dispatch
- **THEN** only an explicit eligible owner resume using the matching ordinary, Verify-only or decision form can revalidate and dispatch that reservation
- **AND** it keeps the original predecessor and checkpoint and withholds dispatch if owner identity, inputs, settlement or the matching resume form cannot be established
- **AND** start replays and advance only inspect, and elapsed time cannot authorize a resend when dispatch may have begun

#### Scenario: Predecessor work is unsettled on an expired reservation

- **WHEN** an eligible resume rechecks a never-dispatched reservation with a retained predecessor
- **THEN** any failed predecessor settlement check leaves the reservation unchanged and dispatches no worker
- **AND** after settlement and all other revalidation gates pass, the same reservation can dispatch once

#### Scenario: Workflows is unavailable

- **WHEN** an eligible owner runs Loop with Workflows unavailable
- **THEN** Loop uses its own phase path, progress and notices through confirmed native Archive and checkout release
- **AND** it makes zero calls to a Workflows runtime route

#### Scenario: A decision was consumed just before launch failed
- **WHEN** a reserved decision successor expires before it entered dispatch
- **THEN** only explicit recovery targeting that reservation with its original decision set and operation can dispatch it once after revalidating its inputs, answers, predecessor and all launch gates
- **WHEN** a decision successor instead has proven terminal rejection before worker creation
- **THEN** an eligible explicit recovery of that exact rejected attempt carries the same decision set and operation into one fresh reservation after settlement
- **AND** neither route reconsumes any decision or loses an answer before first eligible clearance, and an uncertain dispatch permits neither route

#### Scenario: BB configures the parent decision tool
- **WHEN** BB configures an eligible project conversation, including a supported non-root owning parent
- **THEN** the parent can request a decision interaction and still needs exact ownership and a pending human decision to use it
- **AND** Loop and Workflows workers lack the parent decision tool, and the parent gains no phase tool or worker authority

#### Scenario: A delegated reservation survives interruption
- **WHEN** execution is interrupted before launch, after entering dispatch or while binding a delegated successor
- **THEN** reload preserves its direct predecessor, authority, launch evidence and applicable claims without starting work
- **AND** only an eligible explicit parent resume can recover a proven never-dispatched expired reservation under its original gates
- **AND** an exact saved acknowledgement can support verified attachment, while an unknown spawn outcome permits no second call

#### Scenario: The current proof changes around delegated dispatch
- **WHEN** a competing start, orphan acceptance, conflicting partial dispatch, mismatched provider session, lost authority or changed prerequisite invalidates qualification before reservation or dispatch commits
- **THEN** Loop refuses the stale action, retains conflicts and claims, and starts no worker through that action
- **WHEN** a conflict appears after entry to BB
- **THEN** late evidence stays on that exact attempt, no second spawn is made and a stale grant cannot clear the worker
- **AND** compatible observations, retirement with complete proof and unrelated notice or cleanup replies preserve the eligible single successor and the original receipts

### Requirement: BB dispatch coverage for settlement

The shared proof SHALL account for the exact current attempt and its predecessors. It SHALL link a worker dispatch to the exact run, call, worker, request and settled turn, or prove that the worker received no executable work. An attempt rejected before worker creation SHALL require positive evidence of rejection and dispatch closure. Missing or conflicting proof SHALL prevent continuation and release.

#### Scenario: An idle worker lacks the original dispatch lifecycle

- **GIVEN** a failed call identifies a worker and BB retains only the complete lifecycle of a later no-op
- **WHEN** the original dispatch's request, start and outcome are absent without positive evidence that the worker received no work
- **THEN** the proof identifies the run, call, worker and missing evidence, keeps the claims and accepted evidence and permits no resume mutation or release

#### Scenario: A possible additional dispatch has no lifecycle

- **WHEN** an idle worker's original spawn and later no-op are accounted for but evidence identifies a possible additional send, retry or continuation
- **THEN** Loop requires proof that the dispatch path has closed and accounts for any observed additional work
- **AND** an unresolved send keeps the checkout held and permits no resume mutation or release even if the event tail and queue appear quiet

#### Scenario: An invalid result is rejected during the same turn

- **WHEN** Loop returns a validation correction and the worker resubmits in the same call
- **THEN** the turn and request remain the original dispatch, and settlement is eligible when all other checks pass
- **AND** Loop issues no corrective send, retry, replacement or replay

#### Scenario: BB prunes resolved-item events while retaining settlement evidence

- **WHEN** supported BB pruning leaves a sequence gap and the retained evidence accounts for all dispatches, request acceptances or rejections, turn lifecycles and operations
- **THEN** the sparse history satisfies dispatch and turn coverage if the remaining settlement checks pass

#### Scenario: Sparse worker history lacks a request acceptance

- **WHEN** sparse history has the request, start, terminal outcome and operation evidence but lacks an exact acceptance or rejection
- **THEN** Loop identifies the implicated run, call and worker, retains the claims and saved evidence, and permits no resume mutation or release

#### Scenario: A terminal rejection proves no worker was created

- **WHEN** the current attempt records authoritative rejection of its exact dispatch, with no created worker and no remaining authority to dispatch it
- **THEN** the shared proof uses that record to account for the current attempt and still checks the complete predecessor chain, worker coverage and operation and process evidence
- **AND** any conflicting attachment, grant, inventory or dispatch evidence keeps the claims held

### Requirement: Settlement of BB restart continuations

The shared proof SHALL require positive evidence that BB host-daemon restart continuations for every implicated worker can no longer enqueue or dispatch. It SHALL account for already queued or dispatched continuations and their delivery and turn settlement. Missing proof SHALL block ordinary resume and checkout release.

#### Scenario: A BB restart continuation can still enqueue or dispatch

- **GIVEN** the attempt is terminal and a restart continuation of its completed or interrupted request is held before recording a queue entry or request
- **WHEN** the owner attempts resume with a quiet queue and stable event tail but cannot prove that continuation can no longer dispatch
- **THEN** Loop identifies the run, call and worker and keeps the claims and evidence without recording a decision, reserving an attempt or launching a worker
- **AND** release also retains the checkout claim while the continuation remains uncertain

### Requirement: Settlement across the attempt ancestry

The shared proof SHALL cover the exact current execution and its entire direct predecessor chain from Loop's retained records, including any terminal rejection proved to have created no worker. It SHALL account for every relevant worker and potentially writing operation and SHALL withhold authority and release when a required record or witness is missing or conflicting.

#### Scenario: An open handoff outlives upstream history retention

- **WHEN** a handoff remains open through BB reload or Workflows retention
- **THEN** its Loop attempts and direct predecessor records remain available for identity and settlement checks
- **AND** a missing middle attempt or witness blocks settlement even when earlier and later records survive

#### Scenario: Worker evidence is missing during archive inspection

- **GIVEN** the handoff has a recorded Archive intent and an existing owner
- **WHEN** the owner names the handoff for inspection or submits an exact inspected resolution
- **THEN** Loop applies the shared settlement proof and a fresh disk observation
- **AND** missing execution, worker or process evidence retains the checkout and archive holds and cannot permit confirmation, resolution or another Archive invocation
- **AND** a conflicting or partial disk result can be resolved only by the owning parent after renewed settlement and matching re-observation, with identity and settlement still proven immediately before recording the resolution

### Requirement: Worker settlement for a deleted parent

A deleted owning parent confers no authority. Before stale release Loop SHALL verify deletion and independently account for the original dispatch authority, all relevant workers and their operations and processes, including workers that were hidden or archived. An unresolved intent, quarantine or uncertain execution SHALL retain the applicable claims.

#### Scenario: Every worker is settled after owner deletion

- **WHEN** deletion and closure of further dispatch are proven, all listed and recorded workers are deleted or settled, and no queued work, interaction, background task, live terminal, recorded process or detached process remains
- **THEN** an otherwise eligible stale release can proceed without relying on Workflows history

#### Scenario: A recorded worker is deleted

- **WHEN** deletion of an exact worker is positively established
- **THEN** Loop accounts for that worker and still checks its recorded processes, the other workers and detached processes before release

#### Scenario: Owner deletion leaves pending work or incomplete evidence

- **WHEN** any relevant worker has unresolved work or its attribution, inventory, dispatch closure or process evidence cannot be established
- **THEN** Loop identifies the worker or evidence gap and retains the claims

### Requirement: Attempt preview and progress

Loop SHALL show one live preview per delivery in ordinary chat and the same compact progress view in a single right panel. Both SHALL show Review, Apply, Verify and Archive using saved facts. The composer SHALL provide access to open deliveries even without the chat message. Worker navigation SHALL require verified attachment, and exact attempt evidence SHALL remain available to the owning parent.

#### Scenario: The parent receives a launch receipt

- **WHEN** the winning start returns its first reservation, including a rejected or held launch
- **THEN** the receipt supplies the immutable run ID and a Loop-specific delivery directive which the parent emits once
- **AND** the preview follows that handoff and distinguishes execution state, typed failure and verified worker from acceptance and closeout
- **AND** the change name and icon in the preview header open the right panel through a control with an accessible name
- **AND** when a request fails before reservation it produces no new attempt or preview

#### Scenario: A reserved attempt has no verified worker
- **WHEN** a reserved attempt has no verified worker
- **THEN** its phase distinguishes ordinary reservation or waiting for attachment, a blocked pre-dispatch check, a proved rejection and an uncertain dispatch with unverified attachment, using saved facts
- **AND** it shows no agent, worker link or Stop for that attempt
- **AND** verified late attachment refreshes the same entry, with Stop available only for an eligible current active execution
- **WHEN** Review requested changes and a pre-dispatch launch check blocks the reserved Revise attempt
- **THEN** Review stays open with “Changes requested” on the reviewer and “Couldn’t start agent” on the workerless attempt, with parent guidance available on demand

#### Scenario: A preview survives reload and a later attempt
- **WHEN** a successor starts or the app reloads
- **THEN** the view follows current work and earlier attempts remain discoverable by expanding their phase
- **AND** each row still refers to its original attempt, and an unavailable or deleted worker leaves its saved row inspectable without substituting another worker or run

#### Scenario: Workflows and Loop coexist

- **WHEN** both plugins are active and the owner opens a preview or panel from each
- **THEN** each opens its own details and verified worker through distinct directives and tab identities without a picker
- **AND** ordinary Workflows behavior and UI remain available

#### Scenario: An invalid or foreign identifier is supplied

- **WHEN** a read uses malformed parameters, an unknown or expired identifier or a selection outside the named parent and delivery
- **THEN** it shows unavailable details or a validation error, with no substitution of a current attempt and no mutation
- **AND** a local client that names a different parent has access to that parent's supported read data under BB's client RPC policy

#### Scenario: Progress describes activity and outcome on the exact attempt
- **WHEN** the original first message remains queued or the worker is attached without affirmative turn-start evidence
- **THEN** the preview and panel distinguish queued or attached from running and measure running duration from the observed start
- **AND** the card labels each row with its assigned task in context and preserves eligible Stop for the exact queue
- **AND** the full assigned title is preserved as the worker's title at creation and in the owning parent's exact attempt status
- **WHEN** the execution settles
- **THEN** the view shows the saved typed outcome or blocker alongside the BB state, separates Archive confirmation from checkout release and never styles interruption as successful completion

#### Scenario: Panel Stop discovers newer execution evidence than its saved view
- **WHEN** a saved view still offers Stop and fresh evidence makes cancellation ineligible
- **THEN** Stop refuses without targeting another attempt or sending a cancellation
- **AND** a queued first message is a valid target only if a fresh event read after the queue read still shows no dispatch activity
- **AND** the view reports the refusal or uncertainty briefly, and the parent can use exact attempt status for current evidence

#### Scenario: The launch reply is lost
- **WHEN** a reservation is saved but the parent never receives its directive or the message is out of view
- **THEN** the owner can reopen the same delivery above the composer after reload or a long conversation without a second dispatch, start or message

#### Scenario: Revisions and repairs remain in one timeline
- **WHEN** Review leads to Revise and fresh Review, or Verify leads to Repair and fresh Verify
- **THEN** Review contains the reviewer, reviser and fresh reviewer, and Verify contains the verifier, repair agent and fresh verifier, as each attempt is recorded, including an Apply repair that follows another repair
- **AND** expansion reaches every saved attempt in predecessor order within its heading, with the assigned task, observed timing when known, typed outcome, refusal or later typed blocker, and navigation to any available verified worker
- **AND** observed elapsed time is the running repair row’s only routine metadata
- **AND** a missing, conflicting or cyclic predecessor makes the affected history visibly incomplete without inventing order or silently substituting current evidence

#### Scenario: A delivery waits or closes
- **WHEN** work finishes, awaits a decision, receives an answer, fails, stops or requires inspection
- **THEN** the view distinguishes those saved facts and applicable holds, and labels pending confirmation separately from proved settlement
- **AND** when a successful phase is waiting for the owning parent to advance and the saved state shows that responsibility, a short parent-wait status remains visible with the current phase heading collapsed
- **AND** the closeout summary distinguishes pending confirmation, confirmed archive with a held checkout, and other dispositions such as owner closure or resolution
- **AND** only confirmed archive and checkout release together show the overall **Complete** badge. Archive is collapsed by default, with the attempt and its closeout evidence inside the expanded section

#### Scenario: Full evidence needs parent inspection
- **WHEN** a user needs an attempt's full evidence
- **THEN** the owning parent can inspect the exact attempt, call, results and diagnostics through the existing CLI
- **AND** the app provides no Draft or Copy inspection action, generated request, separate attempt ledger, diagnostic controls or visible internal identifiers
- **AND** local view RPC exposes only safe typed facts and identifiers, excluding question and answer content, prepared brief, result prose, raw diagnostics, permission details and workspace differences

#### Scenario: A decision can be answered from the delivery
- **WHEN** the current delivery needs a human response
- **THEN** the existing composer form shows the change, phase and question without a visible internal identifier block
- **AND** targeted Answer guidance or navigation requires the exact current opening in the owning composer. The same decision ID after replacement is insufficient
- **AND** when the widget cannot verify an exact match it gives neutral composer location guidance without directing the person to a particular form
- **AND** guidance cannot create, submit or resolve an interaction and adds no live lookup or RPC or exposure of opening or receipt identifiers
- **AND** the widget distinguishes awaiting input, response received, resolution recorded, resuming, blocked work and completed delivery across reload, preserving the decision history on the original attempt

#### Scenario: Follow delegated phases and recovery in one view
- **WHEN** a delivery progresses by delegation, pauses for a decision, resumes or encounters a launch hold
- **THEN** the same preview and details identify whether work is continuing or waiting and, when action is needed, whether it belongs to the person or parent
- **AND** exact outcomes, continuation mode and successor provenance remain available to the owning parent
- **AND** reload preserves ordered history and verified worker navigation without another directive, dispatch or disclosure of private decision evidence

#### Scenario: The initial Review shows the whole delivery
- **WHEN** a delivery starts in Review
- **THEN** chat and the right panel use the same quiet card with the change name and one overall state badge above a thin four-segment strip
- **AND** the strip follows the same Review, Apply, Verify and Archive order as the headings below it, with no second visible row of phase labels. Text or state symbols supplement color, and the strip's status is accessible
- **AND** phase headings and ordinary task rows are compact and unboxed. A visible chevron opens a heading with recorded attempts. The active or blocked section opens by default and its current task row has distinct emphasis. Completed sections collapse by default to a short summary, and a live refresh preserves manual expansion
- **AND** task labels describe the assigned work in context, such as “Review plan” or “Fix findings”, without repeating the change name. Future headings show muted role or task labels for conditional work without worker links or timers
- **AND** the running Review row shows the verified worker’s readable model name when known and elapsed time when observed
- **AND** the card omits a progress footer and a redundant running line
- **AND** a bare BB turn completion, failed or blocked launch, or successful result awaiting a gate cannot make the delivery appear successful

#### Scenario: A correction has a fresh check ahead
- **WHEN** saved facts establish that a revision or repair calls for a fresh independent check and its attempt is not yet recorded
- **THEN** the current phase shows a distinct muted planned row below its recorded work, such as “Review revision” or “Verify fix”
- **AND** the planned row has no observed timing, worker link or Stop. Once the check is recorded it appears in the ordered attempt history without a duplicate planned row

#### Scenario: The same delivery is visible at a narrow width
- **WHEN** the delivery is shown at both normal and narrow widths in the same saved state
- **THEN** the card preserves the change heading, overall state, four segments and phase order, and task and status text remain legible as space contracts
- **AND** the product view shows the saved delivery state without scenario switches or demo tabs

#### Scenario: Verify returns the delivery to Review
- **WHEN** an authorized plan revision returns the delivery to Review after Verify has started
- **THEN** Review becomes current under the same four headings and the return from Verify is apparent
- **AND** earlier attempts keep their saved order and outcomes, and any dependent result requiring a fresh check is visibly historical until fresh proof exists
- **AND** the view shows only the applicable conditional work without suggesting a further attempt has already started

### Requirement: Panel Stop cancels only the current execution

Loop SHALL treat UI Stop as external cancellation of the exact current active attempt and verified attached worker. It SHALL record that cancellation atomically with the eligibility check. UI lookups and Loop RPC SHALL confer neither owner command authority nor native Archive helper authority.

#### Scenario: The current active run is stopped from the panel

- **WHEN** the panel submits a Stop matching the current active attempt and exact bound worker
- **THEN** Loop records external cancellation and requests stop only on the saved worker
- **AND** no new clearance or successor can come from the cancelled execution, and the checkout and any archive hold remain protected
- **AND** this action records no delivery-wide owner stop, decision or release
- **AND** Stop failure or uncertain delivery remains attributable to that attempt and cannot prove settlement

#### Scenario: Stop races another attempt or a parent control

- **WHEN** a stale panel, duplicate request or delayed reply overlaps a successor or an owner control
- **THEN** the transaction and response handling use the original attempt and worker, never cancel a successor or overwrite newer evidence, and dispatch no duplicate cancellation while a request is claimed
- **AND** owner stop, answers, advance, resume, close, release and resolution use the parent CLI context checks

#### Scenario: RPC names a valid owner, run or worker

- **WHEN** a client supplies valid owner, attempt or worker identifiers in a UI lookup or calls Loop RPC directly, including Stop on a workerless attempt
- **THEN** reads only return the scoped view, and cancellation can target only an eligible verified worker on the current active attempt
- **AND** none of these requests can perform an owner command or obtain native helper information or authorization through an owner or worker CLI path

### Requirement: Interrupted native archive reconciliation

After an uncertain closeout Loop SHALL inspect recorded evidence and disk before any further write. It SHALL recognize a proven completed archive and leave ambiguous, partial or conflicting files in place for owner inspection.

#### Scenario: Successful command response is lost

- **WHEN** the prior invocation and earlier writers have settled, the active path is absent, and the expected archive, main-spec result and verified implementation match a fresh disk observation
- **THEN** Loop reports success from that evidence with zero additional Archive invocations, even when a repeated call or notice observes the record

#### Scenario: A partial or conflicting result remains

- **WHEN** only some main-spec changes are present, both active and archive paths exist, a path or digest disagrees outside the documented archive canonicalization, or earlier execution cannot be established
- **THEN** Loop reports the change, concrete active, archive and affected spec paths, the last known action and discrepancies for owner inspection
- **AND** later reconciliation performs zero writes to those paths and zero further Archive invocations

#### Scenario: A second handoff uses the partially written store

- **WHEN** an interrupted closeout leaves partial or uncertain effects and another handoff targets the same physical main-spec root after stop, process settlement or reload
- **THEN** the unresolved intent prevents that handoff from accepting the partial baseline or writing main specs or an archive there
- **AND** the hold survives until confirmed archive or exact inspected owner resolution and the checkout release settlement requirements are met

#### Scenario: Archive has provably not started

- **WHEN** execution evidence proves no live invocation was issued, no native intent has been recorded, inputs still match Verify, the destination is free and the same handoff is authorized
- **THEN** the live Archive call can proceed after rechecking the task and verification gates
- **AND** once intent is recorded further closeout can only observe and reconcile that intent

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

### Requirement: Owner-visible closeout and execution status

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify execution status and the release of this handoff's checkout claim separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: The execution finishes with unresolved inspection

- **WHEN** the bound Loop run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the execution status separately and preserve access to the full discrepancies
- **AND** status reports the checkout as held and preserves the archive hold

#### Scenario: A historical Archive result still says it is waiting

- **GIVEN** Loop retains a historical Archive worker result or Loop still lists a recorded writer process while the current disposition is `inspection` and current status reports no settlement blocker
- **WHEN** the owning parent reports the outcome or monitors the completed run
- **THEN** the parent reports the current inspection reason and held resources as requiring owner action, and ends automatic settlement polling for that outcome
- **AND** the worker result remains available as historical execution evidence, and a recorded process identifier alone supplies no liveness or settlement conclusion

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the execution status, with no confirmed archive outcome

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
- **THEN** status and the parent report show the pending disposition, the settlement blocker when available, the held checkout and the separate execution status
- **AND** after settlement, a fresh observation determines whether the archive is confirmed or inspection is required

#### Scenario: Loop completion wakes the origin

- **WHEN** BB delivers an exact completion notice to the idle originating parent
- **THEN** the parent calls advance for that run ID, leaves ordinary successor progress in the delivery view and reports actionable holds or final disposition with inspection reasons, execution status and checkout release shown separately
- **AND** a proved rejection has no phase acceptance and cannot advance delivery
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same recorded run
- **THEN** the parent can replay the completed run ID and obtains the existing reservation or its recorded outcome, with no second submission or archive invocation for that completion
- **WHEN** a completion notice cannot be matched to a recorded attempt owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice

#### Scenario: The parent inspects the delivery after an interrupted question
- **WHEN** the owner requests exact status during a question or after a result, interruption, successor reservation or closeout
- **THEN** the record distinguishes presentation, cancellation or unresolved receipt, saved response, interpretation, reservation and delivery to the eligible worker where established
- **AND** an outstanding question stays attributable to the original attempt through retention, separately from current execution and final disposition

#### Scenario: Inspect how an attempt started
- **WHEN** the parent inspects a delivery or exact earlier run after a delegated transition or hold
- **THEN** status identifies the admitted authority, current availability of continuation, direct predecessor, trigger, launch evidence and applicable notice disposition, distinguishing an intentional omission from a missing receipt
- **AND** an Archive worker launch or exit cannot establish native authorization, confirmation or checkout release
- **AND** the parent reports final disposition once after the applicable settlement and disk checks, identifying any inspection and held resources separately

### Requirement: Owner closure after complete settlement

On explicit owner instruction the owning parent SHALL be able to close a handoff by handoff ID or current run ID. Loop SHALL require the exact current terminal attempt, full shared settlement, and the absence of an archive intent or hold. Close SHALL write only handoff metadata and SHALL never release an archive hold.

#### Scenario: Assessed Archive stopped before authorization

- **GIVEN** the Archive execution completed with an escalated outcome after assessment, all work settled, no intent exists, and the change has since been directly archived and merged
- **WHEN** the owner closes by bound run ID
- **THEN** the same parent can start a different change in the same checkout and close issues zero workspace or spec writes
- **AND** the old handoff records the owner's choice, preserves the assessment and escalation payload, and makes no archive confirmation

#### Scenario: Owner moves on from an unanswered decision

- **GIVEN** the Apply execution completed with an escalated outcome and an unanswered authentication design decision, all work settled, and the checkout contains partial edits
- **WHEN** the owner closes by handoff ID
- **THEN** the same parent can start a different change in the same checkout with the partial edits intact
- **AND** the original decision remains unanswered and the Apply evidence and blocker remain accessible

#### Scenario: Stop and duplicate start while open

- **WHEN** the owner stops an eligible run and its execution settles
- **THEN** the handoff stays open, duplicate start returns the existing handoff, conflicting starts are refused, and the owner can explicitly resume under the existing resume rules

#### Scenario: Settlement cannot be established

- **WHEN** close encounters an unresolved submission, a nonterminal or mismatched attempt, incomplete or conflicting execution history, or insufficient proof for a call, child, replacement worker or retry
- **THEN** it identifies the failed check and relevant run, call or worker, preserves ownership, and neither binds nor submits work
- **WHEN** any worker is active, pending, starting, stopping, queued for delivery or retry, or of uncertain status, or a known write-capable subprocess is live or cannot be verified settled on the pinned host
- **THEN** the owner receives the specific worker, queue or process blocker and conflicting starts still fail

#### Scenario: An exact Archive rejection left no worker

- **GIVEN** the current Archive attempt has an immutable run ID, a terminal rejection proving that no worker was created and that no work can still dispatch, and no archive intent or hold
- **WHEN** the owning parent explicitly closes by handoff ID or that run ID and the entire predecessor chain, inventory, processes and other close gates pass
- **THEN** Loop records `owner-closed`, releases the eligible claims and retains the Archive rejection and its run ID for inspection
- **AND** close performs zero new dispatches, native Archive invocations or workspace writes
- **WHEN** the launch outcome or any predecessor settlement is uncertain, or the attempt or a competing control changes the proof before close commits
- **THEN** ordinary close preserves the applicable claims and reports the blocker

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

- **WHEN** close wins and an old spawn reply, bind hint, assignment, provider retry, repeated clearance request, worker result, decision answer, resume, archive authorization or release arrives
- **THEN** none can obtain write authority, change either handoff, issue an archive command or submit a replacement

#### Scenario: An earlier worker still has pending work

- **GIVEN** the current attempt is otherwise settled and a worker from any predecessor, including an attributed replacement, has a queued retry or active background work
- **WHEN** the owner requests close
- **THEN** close identifies the blocking run, call, worker, and activity when known and retains the claims
- **AND** a conflicting start is refused
- **WHEN** all relevant workers and previously authorized commands settle and the owner successfully closes the handoff
- **THEN** the same parent can start a different change in the same checkout

#### Scenario: Predecessor settlement evidence is unavailable or conflicts

- **WHEN** close encounters a missing, incomplete, nonterminal, cyclic, or conflicting predecessor chain or insufficient predecessor worker evidence
- **THEN** close identifies the unavailable or conflicting evidence and relevant run, call, or worker when known and retains the claims

#### Scenario: An unresolved archive intent requires inspection

- **WHEN** the owner requests close for a handoff with an unresolved archive intent
- **THEN** close directs the owner to the existing archive inspection route and retains the claims and archive hold

#### Scenario: Terminal work has unconventional historical results
- **WHEN** all current and predecessor executions are positively accounted for and settled, but a historical verdict or phase route would fail a live transition check
- **THEN** ordinary close can release the claim and preserve the original results as evidence

### Requirement: Exact execution failure attribution

Loop status and the originating parent's completion report SHALL identify the execution phase and preserve available execution and call errors. Reported verdicts, workers and errors SHALL be attributed to their exact attempt and call. A separate provider cause SHALL require BB evidence of which turn caused that failure.

#### Scenario: A worker fails inside Verify

- **WHEN** BB reports a structured provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the explicit resume or close controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** an accepted clean Verify is followed by a definitive failure before an Archive worker starts
- **THEN** status and the parent report identify the exact Archive run ID and phase without attributing the Verify worker or acceptance to it
- **AND** that attempt's delivery history entry shows the attributable rejection and no worker or call result
- **WHEN** dispatch might have created an Archive worker
- **THEN** Loop reports the same Archive run and its held reason without inferring that no worker started

#### Scenario: Outcome and execution have different meanings

- **WHEN** a worker turn completes with an escalated or stopped Loop outcome, or later BB worker evidence is unavailable after closure
- **THEN** status preserves the disposition, accepted outcome and closure evidence, with available execution status and any evidence gap reported separately
- **AND** the parent reports a provider failure only when supported by evidence for the exact attempt

#### Scenario: A generic execution failure has an attributable provider cause

- **GIVEN** retained evidence ties the exact failed run and call to its attached worker, the request and turn that produced the call's terminal failure, and that turn's provider error
- **WHEN** Loop reports status, the parent reports completion, or an ordinary resume refusal attributes that worker's failure
- **THEN** the report includes the provider cause with the failed run, call, and worker, alongside the exact execution and call errors

#### Scenario: A provider error belongs to another or unproven turn

- **WHEN** a provider event comes from a replacement or unrelated worker, a different turn, or an origin request whose link to the failed call is missing or ambiguous
- **THEN** the report preserves the available execution and call errors and omits the unproven provider cause

#### Scenario: Two turns on the same worker fail

- **GIVEN** the original request fails and an additional retry or continuation on the same worker fails with a different provider error
- **WHEN** BB evidence identifies the request and turn that produced the recorded attempt failure
- **THEN** Loop reports only the provider cause proven for that failure and accounts for the additional turn during settlement
- **WHEN** multiple turns could have produced the recorded failure
- **THEN** Loop preserves the execution error and omits the unproven provider cause

#### Scenario: The owner compares accepted checker rounds

- **WHEN** the owner inspects a delivery after Verify, Repair and Verify
- **THEN** status derives accepted rounds from existing evidence with phase, attempt, worker, call, destination outcome, reported finding locations and any stop reason
- **AND** sameWorkspace describes whether comparable checker fingerprints match and is null when that comparison is unavailable
- **AND** the display does not change routing, stored records or worker inputs, and a worker's reported location remains a claim

#### Scenario: One exact permission interaction blocks continuation
- **WHEN** an attributable native denial is visible before result acceptance, arrives after acceptance but before advance, or ends the turn without a result
- **THEN** advance, exact status and the parent report agree on the typed permission blocker, retaining the exact worker and available interaction ID and native remedy
- **AND** a later saved permission blocker appears in the attempt panel alongside the previously accepted outcome, with diagnostic details available through exact owner status
- **AND** when advance first observes the denial after acceptance, Loop retains it on the exact blocked attempt without a result replay and through a later eligible resume
- **AND** the attempt panel exposes only the typed permission blocker, while historical exact owner status retains the original interaction details
- **AND** the blocker never creates an answerable Loop scope decision or erases a saved judgment

#### Scenario: Failure classification is independent of diagnostic prose
- **WHEN** an exact BB failed completion has empty or changed diagnostic text, with or without a saved escalation
- **THEN** the report uses the completion kind for execution failure and independently preserves any saved outcome
- **AND** it establishes uniqueness among eligible terminal provider events before formatting their messages, and an ambiguous source is omitted

### Requirement: Release of stale claims with a deleted parent

On a conflicting start or preparation, Loop SHALL classify a handoff as stale only when its owning parent was deleted and the handoff is neither quarantined nor protected by archive intent. Loop SHALL release it only after the deleted-parent settlement proof passes. Only start or preparation SHALL release another parent's stale claim.

#### Scenario: The blocker's owner was deleted

- **GIVEN** a conflicted handoff's owner was deleted and no quarantine or archive intent applies
- **WHEN** a start or preparation proves closure of any original dispatch and full settlement for the handoff
- **THEN** Loop records a stale release and continues normal admission
- **AND** when an unbound dispatch or acknowledgement remains uncertain the claim stays held

#### Scenario: A blocker with an archived owner is not stale

- **GIVEN** an open handoff whose owning parent is archived and whose recorded runs remain inspectable
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop refuses the start, keeps the claim, and tells the caller to unarchive that parent and close or resume the handoff there

#### Scenario: A stale blocker cannot be proven settled

- **WHEN** a blocker is stale but the deleted-parent settlement proof fails
- **THEN** Loop refuses the start, names the blocking worker, terminal, process or coverage gap, and keeps the blocker and its claims unchanged

#### Scenario: A stale blocker has an archive intent

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root and its owning parent still exists
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

#### Scenario: A blocker with an archive intent has a deleted owner

- **GIVEN** an open handoff with a recorded archive intent or a held spec root whose owning parent thread was deleted
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop does not release it and keeps the claim and archive hold
- **AND** the refusal names the handoff, says the archive hold stays protected and that no other parent inherits resolution authority, and does not direct the caller to an owner inspection route that cannot run

#### Scenario: An unavailable attempt does not make a handoff stale

- **WHEN** a live owner's attempt is unreadable, missing or has conflicting evidence
- **THEN** Loop keeps the claim and reports an availability or coverage blocker, and cannot use a Workflows retention or unknown-run response to release it

#### Scenario: The blocker changes while the proof runs

- **WHEN** the blocker is resumed, bound, closed or given an archive intent after the proof starts and before the release commits
- **THEN** the release fails, the blocker keeps its newer state, and the start reports the current conflict

#### Scenario: Several stale blockers

- **WHEN** releasing one stale blocker reveals another stale blocker for the same start
- **THEN** Loop applies the same rule to each blocker in turn and stops at the first one it cannot release

#### Scenario: A blocker is quarantined or has an unbound submission

- **GIVEN** a handoff with a live owner is quarantined or has an unbound dispatch that may have created a worker
- **WHEN** the same or another parent requests a conflicting start or preparation
- **THEN** Loop preserves the handoff and every claim and identifies its existing owner inspection or explicit resume route
- **AND** expiry of a claim or failure to read an attempt cannot authorize stale release

#### Scenario: A quarantined blocker's owner was deleted
- **GIVEN** a quarantined handoff whose owning parent thread was deleted, or a blocker that becomes quarantined while the deleted-parent settlement proof runs
- **WHEN** any parent starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and names the quarantine and its inspection route
- **AND** the deleted-parent settlement proof is not consulted for an already quarantined blocker, and the final stale-release transaction refuses a blocker that is quarantined when it commits

### Requirement: Parent-authorized phase transitions

Loop SHALL run one phase per authorized attempt and choose each successor from the fixed rules for the saved outcome, qualified recovery or explicitly resolved exception. Worker prose and copied receipts SHALL confer no authority. Only the parent or one qualified fresh completion under its recorded grant SHALL initiate a fixed transition. The parent SHALL retain exception handling and closeout.

#### Scenario: A saved acceptance survives a lost worker reply

- **WHEN** Loop saved a valid acceptance for the exact current run, attempt, call, worker and phase, and the worker's later text or tool response was missing, altered or lost
- **THEN** Loop uses the saved acceptance after validating it and proving settlement and current inputs
- **AND** a terminal worker event without an acceptance confers no transition

#### Scenario: Entry to each phase is fixed
- **WHEN** Loop advances an eligible accepted phase
- **THEN** Review `next` enters Apply, Review `iterate` enters Revise, Revise `next` enters Review, Apply `next` enters Verify, Verify `iterate` enters Apply repair, and Verify `next` enters Archive
- **AND** the worker assignment names only that fixed phase

#### Scenario: Only the current acceptance for the exact call is used
- **WHEN** a worker submits a result that fails validation before acceptance
- **THEN** the same live call can correct the result under the existing authority and validation gates
- **WHEN** the worker repeats an accepted result for the exact call, including after a lost reply or during an overlapping submission
- **THEN** Loop keeps one authoritative acceptance and returns the saved acknowledgement for an identical submission
- **AND** a different submission for that call cannot supersede the verdict, create another checker round, clear its stop or overwrite its decision
- **AND** any independently observed blocker or eligible process evidence remains available under its own gates and confers no continuation authority
- **AND** advance revalidates the saved result and requires the exact run, attempt, phase, call and worker

#### Scenario: The completed run is not the current binding
- **WHEN** `advance` receives a run ID that does not match the handoff's exact reservation, owner, project, pinned environment, attempt and predecessor
- **THEN** Loop starts nothing and preserves the binding and claims

#### Scenario: A repeated or overlapping advance
- **WHEN** completion handling or `advance` is repeated for the same completed run
- **THEN** at most one successor is reserved and dispatched
- **AND** a delayed notice cannot advance a newer run

#### Scenario: A settled Review worker retires during overlapping advances
- **GIVEN** Loop has accepted Review `next`, worker identity and settlement are established, and all other continuation checks pass
- **WHEN** two advances overlap and the Review worker becomes archived during discovery with complete evidence
- **THEN** exactly one Apply successor is reserved and dispatched, and the checkout claim stays with the handoff

#### Scenario: Lifecycle handling confers no delivery authority

- **WHEN** a lifecycle event arrives, the plugin reloads, or an active attempt remains open
- **THEN** Loop can record or reconcile execution facts, invalidate its UI, notify the parent and clean up its exact retired worker
- **AND** these observations confer no grant, clearance, verdict, owner decision, resume, native authorization, archive reconciliation or release
- **AND** without both a previously granted continuation and a fresh eligible completion, lifecycle handling cannot submit work or progress the phase
- **AND** the owning parent can explicitly inspect and advance the exact completed attempt under the usual gates

#### Scenario: Checker progress survives successor attempts
- **WHEN** a checker returns `iterate` and Loop starts the corrective phase as a later attempt
- **THEN** the checker's round count, repair state and last checked fingerprint are preserved across that transition, ordinary and Verify-only resume, answers, revisions and reload
- **AND** eight rounds, or a repeated finding after a repair on the same fingerprint, forces a stop with the findings preserved
#### Scenario: A failed dispatch does not reuse an earlier acceptance
- **WHEN** a successor records a terminal no-worker rejection or a held and uncertain launch while the previous phase still has a saved acceptance
- **THEN** an exact `advance` for the successor reports its recorded outcome without using the predecessor's acceptance
- **AND** a repeated advance for the predecessor returns the same saved successor and never dispatches it again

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

#### Scenario: A stopped checker judgment is replayed after an unchanged repair
- **GIVEN** Review follows Revise or Verify follows Repair on the same checked fingerprint
- **WHEN** the fresh checker submits iterate and repeats the submission
- **THEN** Loop counts that checker once, keeps the stop and findings, and reserves no repair or Archive through advance
- **AND** the existing eight-round bound and eligibility of a fresh clean judgment apply

#### Scenario: The parent chooses a revision
- **WHEN** a qualified decision resume chooses revision, including from Apply, Repair, Verify or before Archive intent
- **THEN** Loop enters Revise on the same handoff and requires fresh independent Review, Apply and fresh independent Verify before Archive
- **AND** conclusions depending on the old plan or superseded direction become ineligible, including direct Verify and any earlier archive assessment, while exact prior evidence, grants, patch and task history remain inspectable

#### Scenario: The parent chooses a clarification
- **WHEN** all governing answers permit continuing with intact prerequisites
- **THEN** Review receives a fresh independent Review, Revise resumes its pending correction, and Apply or Repair needs valid independent Review and accounted partial edits
- **AND** a Verify clarification requires a matching accepted Apply and unchanged reviewed inputs and starts a fresh independent Verify without using failed-Verify recovery
- **AND** changed dependencies require the earlier affected work and fresh checks, and missing proof keeps the claims held
- **AND** the parent selects an operation and cannot nominate a target phase

#### Scenario: A problem arises before native intent
- **WHEN** a clean Verify has a native archive assessment blocker or Archive escalates before intent
- **THEN** the parent can open or resolve a decision on the exact source, and continuation requires applicable clean Verify evidence, a current successful native assessment and the normal archive gates
- **AND** once intent exists, only settled reconciliation or explicit inspected resolution can close out the handoff, with no plan editing, further helper or new phase

#### Scenario: The owner restarts a stopped checker
- **WHEN** the owner explicitly directs a new round for the exact run stopped on unchanged repair or the eighth finding
- **THEN** only that stopped checker's budget can restart, with previous findings and evidence preserved and all applicable checks still required
- **AND** a routine resume cannot start new rounds or bypass the stop, and an eligible clean judgment can still progress on unchanged inputs

#### Scenario: A fresh completion qualifies for one transition
- **GIVEN** the current attempt carries its owning parent's active grant for this delivery
- **WHEN** the exact worker settlement callback or immediate original post-attachment check establishes a fresh successful completion, including completion during spawn
- **THEN** Loop can request one fixed successor using the same acceptance, transition, input and settlement rules as parent advance
- **AND** it revalidates the run, attempt, call, phase, attachment, worker, original dispatch, acceptance, identity, claims, permissions, frozen selections, skills, snapshots, decisions, progress, outstanding work and full predecessor settlement
- **AND** qualification uses current governing evidence at reservation, before external dispatch and at live clearance as applicable
- **AND** concurrent event and explicit parent advance share one reservation and one possible dispatch, with every loser inspecting the recorded outcome
- **AND** each later phase needs its own independent proof and trigger

#### Scenario: No fresh eligible completion is available
- **WHEN** a signal is missed, stale, duplicated, ambiguous or encountered only through inspection, startup, reload, history, cleanup or a user interface
- **THEN** those paths cannot dispatch work, renew a grant or start polling
- **AND** a missed transition is recoverable through exact parent inspection and qualified explicit action
- **WHEN** execution fails even with a saved acceptance, or settlement, identity or inputs remain unproved
- **THEN** delegated dispatch is withheld and the parent retains existing qualified recovery, including use of a valid acceptance after a lost reply

#### Scenario: Delegation ends at Archive dispatch
- **WHEN** an eligible clean Verify leads to Archive under the grant
- **THEN** the grant permits one Archive worker launch and gives no authority for a native invocation or checkout release
- **AND** the exact cleared worker still needs foreground authorization with verified tasks, assessment, current inputs, binary, destination, durable intent and shared root hold
- **AND** an existing intent ends normal routing and only the owning parent's settled reconciliation or explicit inspected resolution can close it

### Requirement: Structured BB failure evidence

Loop SHALL use structured BB event fields, machine error codes and provider metadata when available. It SHALL recognize only documented supported BB diagnostic envelopes where a required machine field is absent, and SHALL keep the hold when the required evidence is unavailable.

#### Scenario: Upstream wording changes
- **WHEN** BB or a provider changes a spawn, archive, thread lookup, cancellation or provider error message without changing its machine code or event fields
- **THEN** Loop's decisions do not change where a structured field exists
- **AND** if the required structured field is unavailable, Loop reports the evidence as unavailable and keeps the hold without guessing

#### Scenario: A worker ends without a recorded result

- **WHEN** a worker ends without an accepted Loop result
- **THEN** Loop records the execution outcome without interpreting the worker's text as a verdict, and issues no corrective send, retry or replacement
- **AND** a new or unexpected request cannot confer clearance or waive the shared settlement proof

#### Scenario: A provider failure has structured metadata
- **WHEN** a terminal provider error carries an HTTP status, provider code or category
- **THEN** Loop uses those fields for display and any classification
- **AND** message text never upgrades an unknown error into an automatic retry

#### Scenario: The installed BB envelope has no machine code
- **WHEN** Loop must recognize an exact BB rejection, missing thread or failed-call turn but the installed SDK exposes only diagnostic text
- **THEN** Loop matches only the documented supported-BB envelope and fails closed on any unrecognized wording
- **AND** status names the unavailable/unsupported envelope and preserves the handoff and claims

### Requirement: Owner controls for Loop execution

Loop SHALL apply owning-parent context and exact target checks to parent CLI controls, including start, stop, questions, answers, advance, resume, close, release and resolution. Advance SHALL progress only from an exact completed attempt's saved acceptance. Continuation and resume SHALL require the applicable current-input and settlement checks. External cancellation SHALL be confined to its execution.

#### Scenario: Parent controls receive BB CLI context

- **GIVEN** BB 0.52.0 passes request-supplied thread context to the plugin CLI under its local access policy
- **WHEN** a parent command addresses a delivery or preparation
- **THEN** Loop checks the supplied context against its recorded owner and applicable project, environment and exact target before exercising authority
- **AND** a missing, worker or different parent context cannot exercise the owner's authority even when the target ID is correct
- **AND** the operator guidance documents that this coordinates cooperating participants and does not authenticate thread identity against a local client that can forge the CLI context

#### Scenario: Inspect a running or paused change
- **WHEN** the owner requests status
- **THEN** the result identifies the change, phase, attempt, responsible child, latest outcome, and any blocker or pending decision

#### Scenario: Stop while work is active
- **WHEN** the owner stops a run
- **THEN** Loop records the owner stop, then requests cancellation only for an individually verified original active turn or exact queued first message, and the parent reports the recorded outcome
- **AND** the workspace remains claimed until all loop-owned work is confirmed quiescent, and an unresolved archive intent continues to protect the shared main-spec root during inspection

#### Scenario: A worker or another parent attempts to control the run
- **WHEN** a worker or another parent attempts an owner-only Loop control operation
- **THEN** Loop rejects the operation and preserves the handoff and its write authority

#### Scenario: External cancellation and subsequent worker activity

- **WHEN** an external client cancels the exact worker or BB later attempts a retry or continuation on that worker
- **THEN** Loop attributes the interruption to the execution and preserves its claim and unresolved intent
- **AND** the additional turn receives no Loop clearance or write authority, and only an eligible explicit owner resume can authorize a fresh worker

#### Scenario: Reload or duplicate completion
- **WHEN** the plugin reloads with an active child, or a delayed or duplicate result arrives
- **THEN** the parent consults Loop status and BB worker evidence, and each notification of confirmed closeout refers to the same durable handoff outcome, including after loss of a delivery acknowledgement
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
- **GIVEN** the bound execution is recorded as terminal and a worker appears idle
- **WHEN** the owner requests ordinary resume while the worker has queued delivery or retry, an interaction pending or resolving, active background work, or an unsettled foreground command
- **THEN** Loop identifies the blocking run, call, worker, and available activity details
- **AND** Loop preserves the handoff and its claims, records no scope decision or attempt reservation, and submits zero Loop runs

#### Scenario: An older or replaced worker remains unsettled
- **GIVEN** the attached worker is settled and an earlier worker is attributable to the bound run or a recorded predecessor, including an unexpected hidden or archived worker
- **WHEN** the owner requests ordinary resume and the earlier worker or a process it previously reported is still live or cannot be proven settled on the pinned host
- **THEN** Loop reports the implicated run, call, worker, and available process or activity evidence, retains the claims, and makes no resume mutation or submission

#### Scenario: Ordinary resume cannot establish complete execution coverage
- **WHEN** ordinary resume encounters an incomplete, conflicting, or nonterminal execution history, uncertain worker inventory, missing call, worker or retry provenance, or missing prior writer or process evidence
- **THEN** Loop identifies the gap and the implicated run, call, or worker when known, retains the claims and saved evidence, and makes no resume mutation or submission

#### Scenario: BB reports a failed worker whose execution is still uncertain
- **GIVEN** an attached worker's recorded call is terminal and the worker reports `error/error`, even after BB archives the worker or reports that a stop completed
- **WHEN** the owner requests ordinary resume without independent proof that the worker and its work have settled
- **THEN** Loop identifies the worker and the settlement blocker, preserves the claims, and makes no resume mutation or submission
- **WHEN** the worker later appears idle and a foreground command from the failed turn still lacks settlement evidence
- **THEN** Loop reports the unmatched foreground operation and still makes no resume mutation or submission
- **AND** settlement inspection leaves worker and task control to the owner

#### Scenario: A previously failed worker later settles
- **GIVEN** complete evidence accounts for the exact bound terminal attempt, all direct predecessors, their calls and workers, and proves all their work and processes settled
- **WHEN** the owner explicitly requests ordinary resume and the other submission checks pass
- **THEN** the winning reservation can submit once through the eligible ordinary route and retains the original failed call in its ancestry
- **AND** the preserved failure remains inspectable when a later clean verification and settled native archive allow the checkout to be released and reused

#### Scenario: Resume uses status for a handoff outside ordinary submission
- **WHEN** the owner requests resume of an unresolved unbound dispatch, a closed handoff or a handoff with archive intent
- **THEN** Loop uses the existing owner status or archive reconciliation path and submits zero Loop runs
- **AND** only the matching explicit resume of a proven never-dispatched reservation can complete that reservation's original launch

#### Scenario: The owner explicitly resumes after a proved no-worker rejection

- **WHEN** the owner requests ordinary resume of a terminal rejected attempt without a decision awaiting delivery and its exact rejection proves no worker was created and no work can still dispatch
- **THEN** Loop applies the existing resume eligibility, input and full predecessor settlement checks
- **AND** an eligible resume reserves a fresh attempt and keeps the rejected attempt and diagnostic inspectable
- **AND** a rejection alone cannot qualify for Verify-only resume, advance delivery or resend the original spawn

#### Scenario: An archived failure has no verdict
- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, without a saved continuation acceptance
- **WHEN** a unique accepted request and terminal failed turn explain the recorded failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for successor clearance, explicit owner resume and checkout release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** missing, conflicting or changing worker evidence, an unresolved earlier or replacement worker or a possible later dispatch still blocks

#### Scenario: A stop competes with continuation

- **WHEN** an owner stops during a check, submission or outage, even with a peer archive hold
- **THEN** Loop persists the owner stop before requesting cancellation, blocks further clearance and transition, and retains the claims
- **AND** a late binding is recorded for inspection and cancellation only, and only explicit eligible owner resume can restart delivery
- **AND** while no worker is attached there is no worker target for cancellation, and a proved rejection needs no worker cancellation
- **AND** Loop records a pending cancellation with an exclusive bounded claim tied to the exact attempt and worker before dispatch and records acknowledgement only when BB answers
- **AND** a failed or uncertain cancellation leaves the owner stop in force with its diagnostic, and any existing explicit owner recheck can target only the same worker with fresh proof that the original turn is still running
- **AND** concurrent requests send at most once while the claim is active, an acknowledged cancellation is not resent, and a late response or stale read cannot replace or clear newer state
- **AND** status reports the cancellation state and shows the retry command only for an eligible pending request without an active claim

#### Scenario: Work stopped partway through edits
- **WHEN** an interrupted Review, Revise, Apply or Repair leaves no reusable result and the owner resumes after full settlement
- **THEN** Loop preserves partial edits and outstanding findings, compares the live plan, task state and implementation with the last trusted inputs and routes through fresh independent Review or required Revise and Review
- **AND** the next writer accounts for partial work before editing, with changes outside authority or uncertain effects held as an owner decision
- **AND** a checkbox alone never proves implementation or authorizes archive
- **AND** a result saved before the worker reply was lost is reused only from Loop's exact saved acceptance, and otherwise a fresh independent assessment runs

#### Scenario: Reassessment is interrupted again
- **GIVEN** an Apply that checked a box and partially edited the implementation, then failed without a verdict
- **WHEN** a new owner-authorized Apply attempt or the fresh Review is also interrupted before a reusable result and the owner resumes again after a reload
- **THEN** the resumed attempt keeps the original interruption, the inputs last trusted before the first untrusted write and the outstanding findings, and the next writer still inspects the existing diff first
- **AND** the newly checked box is not treated as proof, and a fresh independent Verify remains required before archive
#### Scenario: Review follows an interrupted writer
- **WHEN** a Review follows an interrupted writer
- **THEN** Review `next` is its judgment that the remaining work is acceptable and in scope; Review returns `escalate` for uncertain or out-of-authority effects
- **AND** Loop independently applies its observed plan/main-spec drift veto, snapshots and native assessment

#### Scenario: An exact cancellation returns a reply or times out

- **WHEN** BB acknowledges an exact stop requested by the owning parent
- **THEN** the CLI reports the actual response for that invocation with the current handoff status, without inferring settlement or replaying an older acknowledgement
- **WHEN** the worker stop returns an error or the call does not answer
- **THEN** the command reports the failed or uncertain cancellation and keeps the owner stop effective even when the server has no Node or BB CLI on its PATH

#### Scenario: The exact Stop target can be verified during an inventory outage
- **GIVEN** Loop has the original dispatch acknowledgement for an individually verifiable active or queued child
- **WHEN** owner Stop cannot list the full project worker inventory
- **THEN** Loop persists the stop and can attach the exact child for cancellation only and claim one cancellation of that worker, including when an eligible exact child is bound late
- **AND** absent or conflicting individual proof yields no guessed target, and clearance, continuation and release still require their full proofs

#### Scenario: The exact queued cancellation witness is unavailable
- **WHEN** a stopped first message disappears from the queue and no matching durable BB cancellation fact or exact original dispatch outcome is available
- **THEN** status names the missing witness and keeps the execution and settlement held
- **AND** the owning parent reports the implicated attempt and uses exact status for inspection, and neither a different queue event, an acknowledgement, queue disappearance nor thread archival proves cancellation

#### Scenario: An interrupted baseline is held for an explicit action
- **GIVEN** settled interrupted work left outside-authority effects or lacks a trusted baseline that can be proved
- **WHEN** the owning parent inspects the hold
- **THEN** Loop identifies the exact handoff, attempt, decision and candidate workspace fingerprint
- **AND** adopting those inputs requires an explicit affirmative action tied to that decision and fingerprint, with any free-text explanation recorded only as evidence
- **AND** a different caller, generic answer, stale decision or changed fingerprint confers no adoption authority at the action or at resume
- **AND** the resumed attempt must match the authorized fingerprint through its first clearance, and changed inputs leave the baseline decision inspectable with no grant
- **AND** the parent can leave the hold pending or restore the exact trusted baseline and resume after the applicable proofs, and independent Review and Verify still govern delivery

#### Scenario: A Revise attempt ended before receiving a grant
- **WHEN** the exact accepted Review iterate predecessor still matches live inputs and the interrupted Revise had no grant
- **THEN** Loop uses that trusted checkpoint and ordinary settled resume without asking the owner to adopt a baseline
- **AND** changed or unproved inputs retain the applicable hold

#### Scenario: Another Revise ends before clearance after a fresh Review

- **GIVEN** a prior interruption remains recorded and a later Review iterate led to the current Revise, which ended before receiving a grant
- **WHEN** the owner requests ordinary resume
- **THEN** Loop checks the full live input fingerprint against the current Revise attempt's exact accepted Review predecessor
- **AND** matching inputs allow ordinary settled resume, while changed or unproved inputs retain a baseline hold and create no successor, including when only planning inputs changed

#### Scenario: A recorded answer needs exact resume
- **WHEN** the owning parent records a nonblank answer with its source for the current handoff, attempt and decision
- **THEN** Loop retains one immutable resolution and starts nothing
- **AND** only explicit resume naming the exact completed run, attempt, every governing decision and one permitted operation can consume the answers together
- **AND** missing, extra, duplicate, stale or unanswered decisions prevent reservation and leave every resolution intact
- **AND** a bare resume, Verify-only request, advance, stale answer or mismatched operation cannot consume or replay it
- **AND** baseline adoption remains a separate explicit fingerprint action and cannot answer a question or bypass drift

#### Scenario: Controls race while a decision is pending
- **WHEN** an answer, Stop, duplicate advance, scoped resume or inspection overlaps another control or loses a reply
- **THEN** Loop checks the latest binding, complete decision set, answers, stop, permissions, settlement and applicable inputs at reservation, commits consumption and the sole successor together and preserves compatible evidence
- **AND** a competing stop or conflicting proof prevents stale dispatch, and a fresh owner-directed restart after Stop must acknowledge the saved stop separately from the answer
- **AND** late permission evidence remains attributable and cannot be resolved by a Loop answer
- **AND** reload and exact inspection recover the winning state without another answer, reservation or spawn

#### Scenario: A scoped successor requests its first clearance
- **WHEN** the resumed call first requests clearance after the accepted answer
- **THEN** Loop requires the same qualified full input fingerprint, complete decision set, answers, chosen operation, predecessor proof and all live clearance gates
- **AND** replaced inputs, a conflicting observation, an interrupted baseline without applicable authority or an unaccounted writer leave the claim held with zero new grants
- **AND** compatible observations of the original dispatch permit one eligible grant

#### Scenario: Only the current owning parent can present a decision
- **WHEN** a caller requests a human interaction or submits its result
- **THEN** Loop checks BB's parent context, pinned project, environment and host, current handoff, bound run, attempt, call, pending human decision and original evidence
- **AND** missing or changed proof, a different parent, a worker, a stale presentation, a resolved decision or a closed handoff grants no response or action
- **AND** a supplied thread selector alone cannot authorize either step, and the saved interaction source supplies no independent proof of personal identity

#### Scenario: An answer races another tab or a control
- **WHEN** a response competes with a duplicate, a different response, cancellation, owner Stop, late denial, changed source evidence or a newer delivery of the same change
- **THEN** only the first valid receipt for the exact current presentation can be saved and a stale result neither replaces saved facts nor resolves another question
- **AND** a preceding Stop or conflicting evidence prevents stale action, while compatible notice progress preserves the receipt and original attempt
- **AND** a saved response cannot clear Stop, resolve a permission, adopt a baseline, accept an inspection, abandon a submission or close a delivery

#### Scenario: The parent interprets a saved response
- **WHEN** the owning parent resolves the decision by reference to its current receipt
- **THEN** Loop revalidates the target and source and saves the interpretation separately without accepting a replacement for the submitted value
- **AND** an unresolved receipt or clarification blocks consumption, and the exact decision resume checks the complete set of resolutions against their sources again
- **AND** after reload or loss of the result or reservation acknowledgement, exact inspection recovers the recorded state and only qualified recovery can complete delivery of the answer

#### Scenario: The owner retains control of delegated work
- **WHEN** an exception suspends a grant
- **THEN** only an eligible explicit owning-parent continuation for that exact predecessor and any governing decisions can restore it within the original scope
- **AND** a replay or inspection cannot confer authority and a delivery admitted without the grant stays parent-driven
- **WHEN** an owner Stop, execution cancellation or closure takes effect
- **THEN** Loop revokes delegated authority and delayed completions cannot restore it
- **AND** any later eligible explicit recovery retains the existing controls without silently restoring delegation

#### Scenario: Stop overlaps a delegated successor
- **WHEN** Stop wins before dispatch commitment
- **THEN** Loop preserves the Stop and starts no worker through the stale transition
- **WHEN** a spawn was already committed
- **THEN** Loop accounts for at most one call and any late acknowledgement on its exact attempt, refuses stale clearance and preserves the claims until full settlement
- **AND** cancellation still needs the exact verified live turn or queued first message, including fresh dispatch evidence after queue inspection, and uncertainty leaves work held

### Requirement: Current evidence governs live phase actions and Stop

Loop SHALL require fresh proof for clearance, new result acceptance, native Archive authorization and Stop cancellation. Loop SHALL check the latest durable facts that govern each action when recording its grant, acceptance, intent or cancellation claim. It SHALL preserve contradictory evidence across reload and stale observations. Compatible progress on the same target SHALL allow an otherwise eligible action to proceed.

#### Scenario: An overlapping inspection records competing activity

- **GIVEN** a worker action or a Stop request has read proof of the unique original live turn
- **WHEN** an overlapping inspection, including after reload, records a competing turn start or another request and accepted input on the same turn before the first action commits
- **THEN** Loop grants no new clearance, accepts no new result, authorizes no native Archive invocation and sends no BB cancellation through the stale action
- **AND** the conflict survives a later save of the older clean observation, even if the original request and turn still match
- **AND** an explicit owner Stop remains saved and the applicable claims stay held

#### Scenario: Contradictory activity is visible in an incomplete dispatch history

- **GIVEN** clearance, new result acceptance, Archive authorization or owner or panel Stop has read fresh proof of its exact target
- **WHEN** a concurrent observer records a partial dispatch observation that positively contradicts that proof, including when the original request is absent or the history cannot establish a unique dispatch
- **THEN** the same dispatch eligibility check at each commit uses the latest durable observation and refuses the stale action
- **AND** stale or empty reads and reload preserve the conflict. Loop records no grant, acceptance, invocation authorization, intent, native PID, archive hold or cancellation claim for the refused action and sends no BB cancellation
- **AND** an explicit owner Stop stays saved, including when the queued message disappears, and historical settlement still requires its own proof

#### Scenario: A concurrent observation confirms the original dispatch

- **GIVEN** a worker action or Stop has fresh proof of the original live turn and its other gates pass
- **WHEN** an overlapping inspection records compatible partial facts for that dispatch before the action commits, including a matching request alone or matching turn facts without the original request
- **THEN** Loop preserves the compatible facts, grants clearance once, accepts the new result once, authorizes the one Archive invocation or claims and sends the eligible cancellation, as applicable
- **AND** an unrelated notice or cleanup receipt leaves eligibility intact

#### Scenario: Evidence for a live action is incomplete

- **WHEN** a fresh read is empty or partial and cannot prove the exact live turn required for the action
- **THEN** Loop grants no clearance, accepts no new result, authorizes no native invocation and sends no active-turn cancellation
- **AND** status can record dispatch evidence and supplies no missing authority for the action

#### Scenario: A queued Stop target changes before cancellation

- **GIVEN** Stop is proving the exact queued first message and the queue proof was valid when read
- **WHEN** a fresh BB read or a concurrent durable observation shows the original dispatch has begun before the cancellation claim
- **THEN** that Stop sends no BB cancellation and does not switch to the now-active target
- **AND** an explicit owner Stop remains saved, while an unchanged exact queue with complete proof remains eligible under the existing gates

#### Scenario: BB activity changes beyond the local cancellation decision

- **WHEN** Loop requests BB's thread-wide Stop after claiming a cancellation for a verified target
- **THEN** Loop records the actual BB response for that claim and preserves the owner Stop when applicable
- **AND** the response gives no guarantee that only the originally verified turn was affected and supplies no settlement proof
