# Spec Delta

## MODIFIED Requirements

### Requirement: Supported planning and implementation locations
The loop SHALL operate on a pinned implementation checkout and a writable OpenSpec planning root using the built-in `spec-driven` schema contract.

#### Scenario: A store has no declared implementation repository
- **WHEN** the planning root is a store and OpenSpec cannot identify its implementation repository
- **THEN** the owner explicitly selects the pinned checkout before a worker can make workspace edits
- **AND** the loop checks the store's write access separately from the checkout's

#### Scenario: A root or schema is unusable
- **WHEN** the declared implementation repository differs from the pinned checkout, a required root is outside the worker's writable scope, or the schema does not support the expected task or delta layout
- **THEN** the loop reports the blocker before making workspace edits

#### Scenario: A worker reports its writable scope
- **WHEN** a Revise, Apply or Archive assignment directs the worker to request begin clearance
- **THEN** the assignment asks for the pinned workspace identifiers and, when it must report additional folders, absolute paths of folders it was actually given. It never asks the worker to declare an unrestricted policy
- **AND** Loop derives the required checkout and planning paths from its pinned workspace and checks them against BB's permission state or host observations. Worker-reported roots can only make a check fail closed and never grant permission

#### Scenario: A reported writable scope misses a required root
- **WHEN** a clearance request carries an invalid or missing required root identifier, or Loop observes that the required path is unavailable
- **THEN** clearance is refused before any workspace edit
- **AND** the refusal names the required path and returns to the same worker for correction in the same call

#### Scenario: A worker reports uncertain processes
- **WHEN** a worker reports an uncertain process with a phase result
- **THEN** the process is a typed process identifier accepted only with a blocked result
- **AND** malformed process evidence is rejected in the same call before any result is saved
- **AND** host-observed process and terminal state remains the settlement authority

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
- **WHEN** the reviewer returns `next` with a finding, or `iterate` with no findings, or Loop encounters that combination in a saved Review result
- **THEN** Loop returns the validation error to the same worker before accepting any result, and Apply remains ineligible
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

## ADDED Requirements

### Requirement: Three-destination phase outcomes
Loop SHALL accept a model phase result only as an object with `destination` equal to `next`, `iterate` or `escalate`, a nonblank `reason`, and optional `findings` and `checks`. Loop SHALL validate the destination against the live phase, preserve the payload verbatim and use no prose for routing, permission, settlement or classification.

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
- **WHEN** Revise returns `next`
- **THEN** Loop runs a fresh independent Review
- **WHEN** Apply returns `next`
- **THEN** Loop runs Verify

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

### Requirement: Typed process and permission evidence
Loop SHALL accept worker process evidence as typed process identifiers and SHALL derive permission scope from BB or host observations, never from worker-declared roots or an unrestricted flag.

#### Scenario: A worker sends natural-language process text
- **WHEN** a blocked result includes `processes: ["PID 1234 (vite)"]` instead of a typed process entry
- **THEN** Loop rejects the result in the same call with a validation error before saving any acceptance
- **AND** the worker can resubmit with a typed process identifier in the same call

#### Scenario: A worker claims an unrestricted policy
- **WHEN** a worker requests clearance with `unrestricted: true` or with a root such as `/`
- **THEN** Loop grants no permission and no clearance from that claim
- **AND** Loop uses BB's permission state or host observations, and the work remains subject to BB's actual permission enforcement

#### Scenario: Host evidence disagrees with a worker report
- **WHEN** a worker reports a process that the host later observes exited, or omits a process that the host observes running
- **THEN** host-observed process and terminal evidence governs settlement
- **AND** worker reports remain supplemental evidence

### Requirement: Structured upstream failure evidence
Loop SHALL classify stock, worker and provider failures from structured event fields, machine error codes and provider metadata, not from diagnostic message text.

#### Scenario: Upstream wording changes
- **WHEN** BB or a provider changes a corrective, archive, unknown-run, resume-rejection or provider error message without changing its machine code or event fields
- **THEN** Loop's settlement, attribution and ownership decisions do not change
- **AND** if the required structured field is unavailable, Loop reports the evidence as unavailable and keeps the hold without guessing

#### Scenario: A provider failure has structured metadata
- **WHEN** a terminal provider error carries an HTTP status or provider code
- **THEN** Loop uses those fields for classification and display
- **AND** message text never upgrades an unknown error into an automatic retry
- **AND** known structured refusal codes always prevent recovery

### Requirement: OpenSpec-owned plan and archive evidence
Loop SHALL derive task completion and plan meaning from OpenSpec's structured task output and SHALL canonicalize native archive output with one documented rule applied to both expected and observed content, rather than a private Markdown interpretation.

#### Scenario: Equivalent task marker forms
- **WHEN** a worker writes an OpenSpec-recognized unchecked or checked task using a supported Markdown list form
- **THEN** OpenSpec's typed task output determines whether the task is done and which line it occupies
- **AND** marking that task done does not change the plan meaning or create a plan-revision decision

#### Scenario: A real plan meaning change
- **WHEN** planning content other than an allowed checkbox change differs from the reviewed plan
- **THEN** Loop detects the changed meaning and blocks automatic progress for a parent/owner decision
- **AND** it does not automatically route to Revise

#### Scenario: Archive formatting differs benignly
- **WHEN** the archived spec main file differs from the scratch expected inventory only by the documented formatting canonicalization
- **THEN** Loop compares the canonicalized expected and observed values
- **AND** any other difference remains an inspection with both claims held

### Requirement: Decisions and escalation outcomes

The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption. An outstanding decision SHALL retain its ID and original evidence and block the next non-escalation phase until a fresh owner-authorized bound attempt receives the answer. Material changes SHALL also require Revise and independent Review.

#### Scenario: Worker needs fresh authorization
- **WHEN** a worker needs a new external write, additional permission, or a material scope decision
- **THEN** it returns `escalate` with the request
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
- **GIVEN** Loop recorded an Apply decision during a clearance request or when accepting a result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance and an earlier skill delivery cannot authorize new Apply work
- **AND** for a valid result submitted under an existing clearance, Loop preserves the submitted result and any valid process reports, records the blocker separately, and records zero new applied snapshots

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
- **AND** a missing, conflicting or changing witness, an unresolved earlier or replacement worker or a possible later dispatch still blocks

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
- **AND** a result saved before stock lost its reply is reused only through the exact accepted-result protocol, and otherwise a fresh independent assessment runs

#### Scenario: Reassessment is interrupted again
- **GIVEN** an Apply that checked a box and partially edited the implementation, then failed without a verdict
- **WHEN** its retry or the fresh Review is also interrupted before a reusable result and the owner resumes again after a reload
- **THEN** the resumed attempt keeps the original interruption, the inputs last trusted before the first untrusted write and the outstanding findings, and the next writer still inspects the existing diff first
- **AND** the newly checked box is not treated as proof, and a fresh independent Verify remains required before archive

### Requirement: Verify-only owner action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the explicit Verify-only resume action supported by current evidence or the blocker that prevents it. Assessing recovery SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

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
- **WHEN** a known writer remains or the interrupted command witness is absent or ambiguous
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

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. On completion the parent SHALL advance the completed run using its exact ID and report the successor or final disposition. Other terminal runs and unproven bindings use existing status and recovery paths.

#### Scenario: An active run is bound
- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent promptly reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the receipt says that BB will wake the originating thread when the workflow finishes and that the parent will report archive confirmation and checkout release or the blocker shown by Loop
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
- **THEN** the parent inspects the same handoff using existing recovery and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run

#### Scenario: A completion notice repeats or a successor already exists
- **WHEN** a completion arrives after Loop has already advanced that run
- **THEN** the parent reports the saved successor or final disposition, keeps original failures attributable and makes no additional launch

## REMOVED Requirements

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
