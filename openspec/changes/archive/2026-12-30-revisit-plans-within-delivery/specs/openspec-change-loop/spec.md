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

- **WHEN** an initial launch, resume, advance or eligible recovery of a never-dispatched reservation reaches dispatch after the parent is deleted, archived, moved outside the pinned project or environment, or the environment is unavailable, belongs elsewhere or runs on another host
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

### Requirement: Parent-authorized phase transitions

Loop SHALL run one phase per authorized attempt and choose each successor from the fixed rules for the saved outcome, qualified recovery or explicitly resolved exception. Worker prose and copied receipts SHALL confer no authority. Lifecycle handling SHALL record execution facts and can notify or clean up the exact worker, while the parent retains delivery controls.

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
- **AND** no such path can grant clearance, accept a phase verdict, record an owner or scope decision, submit work, progress the phase, resume, authorize or observe a native archive for closeout, or release a claim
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
