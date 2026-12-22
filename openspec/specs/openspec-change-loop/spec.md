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
- **THEN** the assignment tells the worker to report its working folder in the pinned environment, which is the pinned checkout, and every additional writable folder it was given, such as a registered store's folder
- **AND** it tells the worker to report an unrestricted policy only when its permission policy has no folder limit
- **AND** reported scope can identify a missing root but cannot grant permissions. Host access alone cannot establish that the worker can write a separate store

#### Scenario: A reported writable scope misses a required root
- **WHEN** a worker requests begin clearance and its reported scope covers neither the pinned checkout nor the planning root, or misses one of them
- **THEN** clearance is refused before any workspace edit
- **AND** the refusal names the first missing root and the folders the worker reported, and says to report the working folder and any additional writable folder that contains the missing root
- **AND** the worker can request clearance again in the same call with a corrected scope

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
- **THEN** the assignment directs Verify to report all actionable failures already established by that check together, without extending the investigation to collect more findings
- **AND** the verifier promptly submits located evidence and the expected correction for each finding once its commands settle, without starting remaining expensive checks on that candidate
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
- **AND** a pass skips handoffs whose next check is not yet due and rotates the remaining due handoffs so every one is eventually checked, and a recorded reason or its removal applies only to the attempt and run the pass observed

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

The loop SHALL carry each round’s actionable findings to the implementation repair call and then to a fresh verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Every Apply or Repair prompt SHALL direct the worker to preserve reviewed artifacts except for checking off existing tasks, record notes and checks in its result, and request a plan revision through a blocked result before editing the plan.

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
- **AND** Archive becomes eligible only after the verifier independently reports a clean result for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer reports a blocked result requesting the plan revision before editing the plan, and the coordinator routes it to the owner because a changed acceptance criterion is beyond-scope, then obtains independent review of the revised plan

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to report a blocked result with the proposed revision before editing if the work requires a plan change, for Loop to route

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and plan-revision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair assignment delivers the outstanding findings through authenticated begin clearance with the same editing, reporting and plan-revision instructions as initial Apply

#### Scenario: A long repair report needs no second copy
- **WHEN** an implementer records a long repair explanation and checks after an independent Verify found defects
- **THEN** stock carries only the issued compact result, with no second copy for the worker to abbreviate or paraphrase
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

- **WHEN** a launch is about to enter dispatch, whether from start, resume, advance, an infrastructure recovery, a background pass or the completion of an expired reservation, and the owning parent is archived, deleted or no longer in the pinned project and environment, or the pinned environment is not ready, belongs to another project or runs on another host
- **THEN** Loop dispatches nothing and charges no recovery slot, keeps the reservation and claims with a diagnostic naming the cause, and a recovery reservation restores its predecessor without the slot
- **AND** a lookup that fails transiently has the same effect: a kept non-recovery reservation completes only through an eligible owner resume after its lease expires, and a restored recovery reservation can be re-reserved by a later trigger when due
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
- **AND** every other path, including untargeted status, start and its replays, resume, advance and background passes, never uses the history-free proof for the missing portion and retains the holds with the blocker, while full-history confirmation stays unchanged on every path
- **AND** timeout, missing mandatory proof, deleted owner, conflicting identity or uncertain activity retains the holds and exposes a specific blocker, without another archive invocation

#### Scenario: Two observers record an identical archive inspection

- **GIVEN** two observers start from the same open handoff and intent with no confirmed outcome
- **WHEN** one records an inspection and the other tries to record the identical inspection while the rest of the handoff is unchanged, ignoring only the independently written reconciliation and quarantine records that a background pass may write or clear
- **THEN** Loop SHALL atomically recognize the saved inspection, report its discrepancies without a spurious settlement error and retain both holds

#### Scenario: Parent and background settle one archive intent together

- **GIVEN** the owning parent's advance or status, a background pass or an owner resolution settles a handoff's archive intent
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

- **GIVEN** the expected post-archive inventory contains a regular canonical `spec.md` that was absent from the verified baseline
- **AND** the file has the expected mode and contains a unique top-level `## Purpose` heading immediately followed by its first top-level paragraph, with zero or one empty LF line in between
- **WHEN** the fresh observation's raw digest differs, but toggling that one empty line in memory gives the exact recorded expected digest
- **THEN** Loop treats that file as matching for post-archive confirmation after all other archive proof and settlement checks pass
- **AND** Loop leaves the observed file on disk and uses its raw bytes for observation consistency and release evidence

#### Scenario: An open recorded inspection is rechecked

- **WHEN** owner status rechecks an open archive intent and the fresh settled observation now satisfies all archive proof under that rule
- **THEN** Loop confirms the archive and releases the checkout and spec-root holds subject to the existing release proof
- **AND** it makes zero additional native archive invocations and zero writes to the archived artifacts or canonical specs

#### Scenario: A canonical file differs from the expected archive result

- **WHEN** content differs from the expected post-archive inventory outside the proven Purpose-spacing variation, or a file's mode differs, including a mode-only change with identical bytes
- **THEN** Loop reports the affected spec path and the differing values, retains the physical root hold and issues zero repeat writes

### Requirement: Owner-visible closeout disposition

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify stock execution status and the release of this handoff's checkout claim separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: Stock finishes with unresolved inspection

- **WHEN** the bound stock run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the stock run status separately and preserve access to the full discrepancies
- **AND** status reports the checkout as held and preserves the archive hold

#### Scenario: A historical Archive result still says it is waiting

- **GIVEN** stock records `awaiting-writer-settlement` or Loop still lists a recorded writer process while the current disposition is `inspection` and current status reports no settlement blocker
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

- **WHEN** the Archive call returns `awaiting-writer-settlement` and the owning parent cannot yet prove full settlement for the recorded intent
- **THEN** status and the parent report show the pending disposition, the settlement blocker when available, the held checkout and the separate stock execution status
- **AND** after settlement, a fresh observation determines whether the archive is confirmed or inspection is required

#### Scenario: Stock completion wakes the origin

- **WHEN** BB delivers a completion notice for the bound run to its idle originating parent
- **THEN** the parent asks Loop to advance the completed run when an accepted revision is eligible, and reports any launched successor or the recorded disposition, inspection reason and stock execution status separately
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same bound run
- **THEN** the parent can replay the completed run ID and obtains the existing reservation or its recorded outcome, with no second submission or archive invocation for that completion
- **WHEN** a completion notice cannot be matched to the currently bound run of a Loop handoff owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action and use its assignment's stock result protocol. The existing native authorization, settlement and closeout proof requirements SHALL govern execution and reporting.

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

- **WHEN** an Archive worker receives begin clearance with a recorded intent, including on an authorized recovery attempt
- **THEN** its sole next action is `observe`, and the worker issues zero additional native archive invocations
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition

- **WHEN** an Archive worker calls `observe` with a recorded intent after successful helper execution or on an observe-only assignment
- **THEN** Loop returns a stock-schema-valid `workflowResult` with kind `awaiting-writer-settlement`, and the worker forwards that value verbatim directly to stock Workflows without a Loop phase `result` call
- **AND** the Archive schema also accepts a `blocked` error result, and worker observations convey neither durable confirmation nor durable inspection
- **AND** the owning parent's status uses fresh evidence after writer settlement to determine the closeout disposition

#### Scenario: The Archive helper fails before intent

- **WHEN** the helper exits nonzero before an archive intent is recorded
- **THEN** the worker reports the exact available helper diagnostic and exit status through the Archive error path and the parent attributes it to the Archive call
- **AND** the call ends without a pending-settlement result, another helper launch or archive confirmation, and the checkout claim remains held

#### Scenario: The Archive helper fails after intent

- **WHEN** the helper exits nonzero after an archive intent is recorded
- **THEN** stock and the parent retain the exact available helper diagnostic and exit status as Archive execution evidence
- **AND** recovery observes disk after settlement and performs zero further native archive invocations
- **AND** a fresh discrepancy is reported with its exact evidence and both claims remain held, or a fresh matching observation confirms the archive subject to the existing release proof

#### Scenario: The helper cannot report an exit
- **WHEN** an Archive helper is interrupted and its exit is unknown
- **THEN** Loop preserves available diagnostics and requires independent process settlement and native archive proof before confirmation
- **AND** uncertainty retains the applicable holds and an existing intent permits observation only

### Requirement: Owner closure of a settled handoff

The owning parent SHALL be able to issue `bb openspec-loop close <handoff-or-run>` on explicit owner instruction. Loop SHALL release the parent and workspace claims only for an open handoff whose exactly bound attempt and every predecessor in its stock resume chain are proven settled before archive intent is recorded. This operation SHALL write only handoff metadata and SHALL never release an archive hold.

#### Scenario: Assessed Archive stopped before authorization

- **GIVEN** stock succeeded with a blocked Archive verdict after assessment, all work settled, no intent exists, and the change has since been directly archived and merged
- **WHEN** the owner closes by bound run ID
- **THEN** the same parent can start a different change in the same checkout and close issues zero workspace or spec writes
- **AND** the old handoff records the owner's choice, preserves the assessment and blocked result, and makes no archive confirmation

#### Scenario: Owner moves on from an unanswered decision

- **GIVEN** stock succeeded with a blocked Apply verdict and an unanswered authentication design decision, all work settled, and the checkout contains partial edits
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

Loop SHALL report `owner-closed` as a distinct disposition and show the stock execution status separately. The original identifiers, attempt, last phase, result or blocker, decision and evidence SHALL remain available for 30 days after closure, as set by the retention of closed handoffs.

#### Scenario: Inspect after starting new work or reloading

- **WHEN** the parent inspects the old handoff ID or its bound run ID after starting another change or reloading the plugin
- **THEN** status identifies the original change and attempt, last phase, original result or blocker and decision, including an unanswered decision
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

### Requirement: Parent returns after a bound workflow launch

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. On completion the parent SHALL advance or recognize an already advanced eligible revision or recovery and report its successor. Other terminal runs and unproven bindings use existing status and recovery paths.

#### Scenario: An active run is bound

- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent promptly reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the receipt says that BB will wake the originating thread when the workflow finishes and that the parent will report archive confirmation and checkout release or the blocker shown by Loop
- **AND** for a delivery with the pinned recovery policy, the receipt says that Loop may start up to three automatic infrastructure successors and advance saved revisions in the background within the approved scope, and that the owner can stop it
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

- **WHEN** a completion arrives after Loop has already recovered or advanced that attempt in the background
- **THEN** the parent reports the saved successor or final disposition, keeps original failures attributable and makes no additional launch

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
- **AND** the original receipt or saved outcome remains available and the inspection makes zero new stock submissions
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

### Requirement: Complete worker discovery for checkout release

Loop SHALL establish complete worker coverage across the bound run and its resume ancestry before any operation releases the checkout. When paged discovery leaves coverage uncertain, Loop SHALL identify the inventory gap and retain the checkout claim and any archive hold.

#### Scenario: A replacement worker appears after the first page

- **GIVEN** a settled run has a predecessor with a hidden, archived replacement worker on a later page of a multi-page inventory
- **WHEN** the owner requests release while that worker has a running command
- **THEN** Loop identifies the blocking predecessor, call and worker and retains the claim
- **WHEN** discovery accounts for every worker and all settlement and operation-specific checks subsequently pass
- **THEN** the requested release can complete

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

- **GIVEN** the stock repair counter increased when an invalid result was rejected in the current turn
- **WHEN** stock evidence proves that no additional executable request was sent and every other settlement check passes
- **THEN** the repair increment leaves settlement eligible
- **WHEN** the counter and retained view cannot distinguish the in-turn rejection from an unaccounted corrective send
- **THEN** the shared proof reports the run, call, worker, and coverage gap, keeps the claims held, and permits zero resume mutations or submissions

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

### Requirement: Owner acceptance of one missing command exit

Loop SHALL accept an explicit risk acknowledgment from the owning parent only for one exactly identified interrupted local command lacking a recorded exit in an archived failed Verify worker. The recorded decision SHALL apply only to that operation in that handoff's settlement proof.

#### Scenario: An owner explicitly requests the exception

- **GIVEN** the exact failed run, call, archived worker, and interrupted local command are bound to the handoff, pinned host, and failed turn, with independent stock evidence identifying the local execution
- **AND** the request names the bound failed run and command and supplies the owner's scoped risk acknowledgment
- **WHEN** the owner requests explicit Verify-only recovery and the exact Apply checkpoint, workspace, owner answers, and all other settlement evidence qualify
- **THEN** Loop durably records the decision with the exact identities and original stock failure and reserves at most one successor through the normal stock submission path
- **AND** the durable audit retains the observed facts about the interrupted execution, the owner's exact acceptance for the one missing exit, and explicit limits on what the observations establish, including residual uncertainty about full process-family termination and the end of write activity
- **AND** Loop preserves the failed run, call and worker lifecycle and absence of an exit code, and reports the recorded decision with the handoff
- **AND** the archived failure alone provides no proof of settled execution, retries, or other activity

#### Scenario: The recorded exception is consumed

- **WHEN** Loop first clears the direct Verify call or later relies on the record while checking settlement for the same handoff
- **THEN** Loop revalidates the decision against the exact host, archived worker, failed lifecycle and interrupted operation and accounts for all other workers, dispatches, retries, activities, and processes
- **AND** at first Verify clearance Loop again requires the exact accepted Apply evidence, full pinned snapshot and unchanged owner answers
- **AND** later closeout still requires a fresh accepted clean Verify for native Archive, normal archive confirmation, and settlement of the complete ancestry with only the recorded command exception applied

#### Scenario: The owner repeats or conflicts with an exception request

- **WHEN** the owning parent requests status or repeats the exact approved request, including after reload, native archive confirmation, and release of both holds
- **THEN** Loop reports the same handoff and durable exception audit with zero additional reservations or submissions and preserves the existing incident record
- **WHEN** a request names broader, stale or conflicting evidence, is submitted by another thread, or relies on an unresolved risk outside the exact command
- **THEN** Loop refuses the request, retains the claims and accepted evidence, and issues no new exception or submission

### Requirement: Owner-visible recovery action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the strict recovery action supported by current evidence or the blocker that prevents it. Assessing recovery SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

#### Scenario: Proven settlement and matching Apply

- **WHEN** the owner requests status and the shared settlement proof and strict Verify-only checkpoint checks pass
- **THEN** status identifies the matching accepted Apply and shows `bb openspec-loop resume <handoff> --verify-only --json` with the actual handoff ID
- **AND** the checkout remains held, and status distinguishes an eligible scheduled recovery from a required owner action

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

### Requirement: Isolated live checks
Apply, Repair and Verify assignments SHALL direct workers not to install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. Workers SHALL make live checks on isolated instances they start and stop themselves, or report blocked naming the check.

#### Scenario: A task needs a live check
- **WHEN** a worker needs to observe behavior in a running application
- **THEN** its assignment directs it to an isolated instance it starts and stops itself
- **AND** if no isolated instance can provide the observation, the worker reports blocked naming the check and leaves the owner's environment unchanged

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
- **AND** Loop continues reconciliation once the worker settles, with no owner action
- **AND** the parent reports settling as progress without asking the owner to act

#### Scenario: Settling exceeds the window
- **WHEN** the worker has not settled 10 minutes after the run ended
- **THEN** status reports the settlement blocker with its existing run, call, worker and task details

#### Scenario: Lifecycle evidence conflicts
- **WHEN** the worker's lifecycle evidence conflicts, such as two terminal outcomes for one turn
- **THEN** status reports the settlement blocker immediately

### Requirement: Automatic recovery steps in status
Loop SHALL record each automatic retry and re-route with its kind, reason, time and available run, call and worker identifiers, and show the record in status. The parent SHALL report these steps as progress and SHALL NOT ask the owner to act on them.

#### Scenario: Loop retried a worker on its own
- **WHEN** Loop started a fresh worker after a failed call or a first block, or routed direct Verify findings to repair
- **THEN** status lists the step with its kind, reason, run, call, worker and time
- **AND** the parent's next report mentions it as progress, with no owner question

#### Scenario: A replacement fails before clearance
- **WHEN** stock records a retry dispatch but the worker never obtains clearance
- **THEN** Loop reports that dispatch once with its failure and distinguishes dispatched, cleared and completed work, including after reload
- **AND** status distinguishes provider retries, stock replacements and Loop retries without counting one dispatch twice
- **AND** a step whose run, call or worker was never observed omits that identifier and names it as missing

#### Scenario: Delivery is interrupted
- **WHEN** an owner inspects an open handoff
- **THEN** status reports the recovery state, cause, last trusted checkpoint, automatic budget used and remaining, deadline or next check, required action and protected resources separately from stock status, disposition and checkout release
- **AND** repeated status reads make no stock dispatch and spend no automatic budget
- **AND** the owner closeout card shows the saved-record portion only and reports the required action as unavailable when none is saved
- **AND** a missing observation is identified as unavailable and never reported as a successful check
- **AND** a quarantine with restored proof is still reported as quarantined with its explicit resume action until that resume commits, and where live recovery advice differs from saved deferral state, the live advice decides the reported state, next check and action

### Requirement: Automatic plan revision within the approved scope
When the planning content or relevant main specs differ from the reviewed plan, or Apply or Repair submits a validated blocked plan revision request, Loop SHALL route the change to Revise and a fresh independent Review without recording an owner decision, whoever made the change. Loop SHALL allow at most two automatic plan revisions per handoff.

#### Scenario: Apply proposes a plan revision
- **WHEN** Apply or Repair reports blocked with plan revision and a proposed revision, and the handoff has an automatic revision left
- **THEN** in a capable workflow the same run continues without an owner decision and Revise receives the proposed revision as a finding with the approved plan and recorded owner answers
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
- **AND** the same settled completion rules apply as for an accepted revision with a lost reply
- **AND** the successor starts with Revise for that revision, with the recorded proposed revision delivered to Revise as its finding, followed by independent Review, Apply and Verify

#### Scenario: Automatic decisions are not owner answers
- **WHEN** Loop records an automatic revision
- **THEN** Loop creates no simulated answer and keeps the revision separate from genuine answers throughout direct Verify comparisons and worker assignments
- **AND** Loop still delivers the revision's finding to Revise through a field separate from the owner answers
- **AND** a rerouted attempt whose final Verify fails live still qualifies for direct Verify

#### Scenario: A within-scope revision is cleared
- **WHEN** Review clears the revised plan as within-scope
- **THEN** the implementer revisits the affected completed tasks under the revised plan before Verify checks the result
- **AND** Apply receives that instruction whether the attempt began with or without an owner answer, in the same attempt as the revision or after resume

#### Scenario: Prose mentions a revision
- **WHEN** a result mentions a plan revision only in prose
- **THEN** the text triggers no automatic revision

#### Scenario: Checker rounds across attempts
- **WHEN** a revision reroutes work or continues in a successor
- **THEN** each checker keeps its progress and limit of eight rounds across the transition
- **AND** ordinary resume starts fresh checker rounds, direct Verify retains progress and neither replenishes the handoff's revision allowance

### Requirement: Review classifies plan revisions against the approved scope
Review of a plan revised after an earlier Review SHALL classify the revision as within-scope or beyond-scope, with a reason. Scope SHALL be the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers. Loop SHALL require a human decision quoting Review's reason for any revision beyond existing authority.

#### Scenario: The revision stays within scope
- **WHEN** Review clears a revised plan and the revision keeps the approved proposal's Why and What Changes, its named acceptance criteria and its write scope, and contradicts no recorded owner answer
- **THEN** its verdict reports the revision as within-scope, with a reason
- **AND** Apply can proceed under the existing clearance rules

#### Scenario: The revision goes beyond scope
- **WHEN** the revision changes a named acceptance criterion, adds or drops a requirement the approved proposal covers, widens what workers may change beyond the change's scope, or contradicts a recorded owner answer
- **THEN** Review reports the revision as beyond-scope, with a reason
- **AND** for a revision requiring new authority, Loop records an owner decision under a new ID quoting the reason and the proposed revision, and Apply waits for the answer and a fresh independent Review
- **AND** after the owner answers an automatic revision's decision, the owning parent continues with Revise so it receives the answer before that Review

#### Scenario: Review rules an owner-answered revision beyond scope
- **WHEN** Review clears a plan revised under the recorded answer for this same revision and reports it beyond the original scope
- **THEN** Loop treats the recorded owner answer as the authority, records the revision as reviewed and raises no new decision
- **AND** the verdict's reason is retained in the evidence

#### Scenario: Review cannot tell
- **WHEN** the approved plan and the recorded owner answers do not settle whether the revision is within scope
- **THEN** Review reports the revision as beyond-scope and states what is unclear

#### Scenario: A Review after a revision omits the classification
- **WHEN** a Review verdict for a revised plan reports clean without a scope classification
- **THEN** Loop treats the verdict as invalid and the reviewer can correct it before Apply becomes eligible

#### Scenario: A criterion disappears from the current plan
- **WHEN** a revision removes an acceptance criterion visible only in the original approved material
- **THEN** independent Review can read the original approved proposal and acceptance material alongside the revised plan, outstanding findings and genuine answers, including after continuation
- **AND** Review judges the change directly without a code-generated catalogue of criteria or relying on a digest to establish scope
- **AND** an answer for a different revision cannot grant new authority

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

Loop SHALL record a begin refusal at its source. A refused worker SHALL stop without edits or copying the error to stock. The refusal SHALL confer no authority.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops blocked and no clearance, writer grant or accepted verdict follows from the refusal

### Requirement: Recovery from an evidence-mismatch block

A handoff blocked at Archive by a stock/recorded verdict mismatch SHALL recover through ordinary resume, which starts a fresh attempt whose first clearance has no predecessor to compare and whose settlement proof does not compare stock and recorded results. `--verify-only` remains available only where its exact Apply checkpoint qualifies; otherwise ordinary resume is the documented path.

#### Scenario: Ordinary resume unsticks a bricked handoff

- **GIVEN** a handoff whose latest recorded verdict is frozen behind unrecorded later calls
- **WHEN** the owning parent runs ordinary resume after full settlement
- **THEN** a fresh attempt replays the phases under its own submitted protocol with exact receipt validation and the run can reach Archive without data migration

### Requirement: Completion-driven revision recovery

When an accepted automatic Apply or Repair revision cannot continue because its reply was lost or direct Verify cannot run Revise, Loop SHALL reuse settled completion from the owning parent or server coordinator to start one full workflow at Revise. Replays and overlapping triggers SHALL produce at most one successor per completed run. Discretionary choices SHALL return to the owning parent.

#### Scenario: An accepted revision loses its stock response
- **WHEN** Apply records a revision within the automatic limit, its final stock response is lost, and the owning parent receives completion or the coordinator observes the completed run
- **THEN** after confirming settlement Loop sends the saved revision to one Revise worker, then an independent Review worker
- **AND** a within-scope revision returns to Apply and independent Verify, reaches one verified native archive and releases the checkout without a human message or approval

#### Scenario: Notices overlap or the submission acknowledgement is lost
- **WHEN** early, simultaneous or repeated notices identify the same completed run, including after the parent's first submission loses its acknowledgement
- **THEN** the outstanding reservation is reused and can bind only to matching stock evidence, with no second dispatch and no advancement of an unrelated or later run
- **AND** if a concurrent callback reserves or binds a successor while the original notice is being checked, the delayed notice cannot resume that successor

#### Scenario: BB archives the writer in error after it records the revision
- **WHEN** stock reports a failed Apply call and BB archives its worker in error after Loop saved the accepted revision
- **THEN** Loop can use the matching accepted result, terminal failed turn and complete settlement evidence to advance
- **AND** an unresolved foreground operation, outstanding task, pending interaction or unverified process keeps the checkout held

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
- **AND** a stop recorded during a workspace check before reservation stays in force through completion and replay, with no automatic Revise reservation or dispatch
- **AND** only an eligible explicit owner resume can restart the stopped delivery

#### Scenario: The coordinator advances without a parent completion
- **WHEN** an accepted revision's run has completed, writers are proven settled and no parent has handled the completion, including after sleep or restart
- **THEN** the server coordinator advances the saved revision with the same transition, keyed by the completed run, and records at most one successor
- **AND** a parent completion that arrives later recognizes the saved successor and starts nothing more
- **AND** a settlement blocker found during background observation leaves the claims held and is shown in status by its live settlement inspection with no parent report required

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** Loop accepts a verdict in the revision workflow
- **THEN** the worker returns only the opaque receipt for the exact acceptance
- **AND** all checks from a clean Verify reach archive and existing blocked, retry and Archive observation rules apply

#### Scenario: A worker must return only the issued receipt
- **WHEN** a completed call supplies a copied verdict or omits or alters required receipt data
- **THEN** the result grants no clearance

#### Scenario: A full workflow hands off to single-phase recovery
- **WHEN** an accepted revision would previously have required single-phase recovery
- **THEN** a capable run continues internally or an eligible settled completion starts one full run at Revise without per-phase runs

#### Scenario: Clearance for a revision and its retry
- **WHEN** a revision continues within a run or after settlement
- **THEN** Loop preserves the saved proposal, outstanding findings, repair history and checker progress
- **AND** an absent or invalid required predecessor, receipt or bound route grants no clearance, including on retry
- **AND** a failed call with a genuinely lost response still requires the existing exact saved acceptance and settlement proof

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

- **WHEN** the pinned host cannot list processes or their open files
- **THEN** Loop keeps the claim and reports a process coverage blocker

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

Each Review, Revise, Apply, Repair and Verify worker's instructions SHALL forbid ending a turn before submitting the workflow result. They SHALL direct the worker to split a command that cannot finish within its foreground limit into smaller foreground commands, or to wait for it inside the same call. A worker that cannot wait for a command SHALL stop it, then report blocked and name it. When the phase `result` returns a correction, the worker SHALL follow it and submit again in the same call.

#### Scenario: A check runs longer than the foreground limit

- **WHEN** a worker needs a test suite that runs longer than its foreground command limit
- **THEN** the worker runs it as smaller foreground commands, or runs it in the background and waits for it inside the same call
- **AND** the worker submits its workflow result only after every command it started has exited

#### Scenario: A worker cannot wait for a command

- **WHEN** a command the worker started will not finish in this call
- **THEN** the worker stops it, reports blocked and names the stopped command and the checks it leaves unfinished

### Requirement: Phase results wait for the worker's background work

When a worker submits a phase `result` of any kind while BB reports live background tasks for that worker's thread, Loop SHALL refuse it with a correction naming each task by ID and description. Loop SHALL record nothing for a refused result: no verdict, no automatic retry, no owner decision and no handoff change. When BB cannot list the tasks, Loop SHALL accept the result as before.

#### Scenario: A worker reports while its test suite runs in the background

- **GIVEN** an Apply worker has started its full test suite as a background task
- **WHEN** it submits a blocked result saying the suite has not finished
- **THEN** Loop refuses the result with a correction naming the running task and telling the worker to wait for it or stop it, then submit again in the same call
- **AND** Loop records no verdict and starts no automatic retry for that call

#### Scenario: The worker submits again after its commands exit

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the task exits and the worker submits a done result in the same call
- **THEN** Loop accepts and records the result as it would any other result for that phase

#### Scenario: A worker stops a stuck command and reports blocked

- **GIVEN** Loop refused a worker's result because a background task was live
- **WHEN** the worker stops the task and submits a blocked result naming it
- **THEN** Loop accepts the blocked result and routes it under the existing blocked-result rules, including one fresh retry when those rules allow it

#### Scenario: BB cannot list the worker's background tasks

- **WHEN** a worker submits a result and BB's background-task listing for its thread fails
- **THEN** Loop accepts the result without the background-task check
- **AND** writer settlement still checks that worker's background tasks before releasing the checkout

### Requirement: Owner closeout card

Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held. Loop SHALL hide the card when the thread owns none.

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

#### Scenario: An automatic plan revision is not shown as an owner decision

- **GIVEN** an open handoff has an automatic plan revision, recorded as progress separately from owner decisions, and no owner decision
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
- **AND** this detail appears under the card's single hold reason and never adds or reorders a reason, so each handoff still shows the first reason in the fixed precedence that applies to its saved fields
- **AND** the card requires no stock or host call, omits raw errors and secrets, and the detail vanishes on closure
- **AND** a quarantine with restored proof stays shown as quarantined with its explicit resume action until that resume commits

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

- **WHEN** a phase worker's tool call or a background settlement step saves a record the owner holds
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
