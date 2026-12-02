# Spec Delta

## ADDED Requirements

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

### Requirement: Exact abandonment of an unbound initial submission
On explicit owner instruction, the owning parent SHALL be able to issue `bb openspec-loop close <handoff> --abandon-unbound <attempt>`. A successful abandonment SHALL record durable `owner-closed` with submission outcome unknown and release only that reservation.

#### Scenario: The initial launch outcome is unknown
- **WHEN** the exact initial reservation is open, has no predecessor, binding, clearance, execution evidence or archive intent, and the owning parent requests abandonment by handoff and attempt
- **THEN** Loop records the unknown submission outcome, closes the claim and permits a fresh start
- **AND** the old handoff and attempt remain inspectable after re-acquisition, reload and stock history expiry

#### Scenario: Binding races abandonment
- **WHEN** a unique stock match is being bound while the owning parent requests exact abandonment
- **THEN** if binding commits first, abandonment is refused and normal settlement governs
- **AND** if abandonment commits first, even a delayed successful stock launch cannot bind or obtain Loop write authority or affect a new claim

#### Scenario: Abandonment is ineligible
- **WHEN** a request uses a wrong parent, handoff or attempt, identifies an unbound resume, or encounters a binding, clearance, execution evidence or intent
- **THEN** Loop refuses abandonment and preserves the claim and evidence
- **AND** an unbound resume remains on the inspection path because predecessor work exists

### Requirement: Writer settlement before checkout release
For any bound handoff, Loop SHALL release checkout ownership only after accounting for the exact run, its complete terminal resume ancestry and all prior authorized writers. Normal close, confirmed archive release and explicit inspected resolution SHALL use this rule. Terminal stock status, a superseded attempt and elapsed time alone are insufficient.

Only an open, unresolved and unconfirmed handoff SHALL be eligible for inspected resolution.

#### Scenario: A prior command outlives its authorization
- **WHEN** a current or predecessor worker, including a hidden or replaced worker, still has queued work, a pending or resolving interaction, active background work or a known command that is live or of uncertain status
- **THEN** Loop retains ownership and identifies the relevant run, worker or process on the pinned host
- **AND** an inspected resolution also retains the archive hold until settlement and exact observation are established

#### Scenario: Replay and retry coverage are uncertain
- **WHEN** a bound handoff cannot account for every relevant call, worker or retry, or cannot prove a workerless cached call derives from accounted-for execution
- **THEN** checkout release is withheld until positive settlement evidence is available

#### Scenario: An older resume erased writer evidence
- **GIVEN** a pre-upgrade resume erased a predecessor's clearance or process evidence, and stock shows an idle zero-retry replacement but its superseded writer is absent from the thread listing
- **WHEN** ordinary close, confirmed archive release or explicit inspected resolution cannot independently account for the original grant and settle its writer and commands
- **THEN** Loop identifies the coverage gap, keeps the checkout claim and any archive hold, and preserves any previously recorded confirmed archive outcome for reporting

#### Scenario: An inspection survives archive confirmation or closure
- **GIVEN** resolution can commit only after settlement and disk re-observation against the unchanged durable handoff with its exact attempt, intent and recorded observation
- **WHEN** an inspected resolution races archive confirmation and confirmation commits first, or an owner repeats resolution for a closed handoff
- **THEN** Loop preserves the winning disposition and evidence and performs no release through inspected resolution, even if disk matches the old observation again
- **AND** an open confirmed archive keeps its exact hold until confirmed archive settlement releases it

## MODIFIED Requirements

### Requirement: Explicit handoff from exploration
The loop SHALL start only on the owner's instruction to run a named change through archive, with its agreed scope and acceptance criteria available to the workers.

#### Scenario: Exploration includes a probe
- **WHEN** a focused probe returns evidence during exploration and the owner continues discussing scope
- **THEN** the parent can use that evidence without the loop creating a change or dispatching a plan author

#### Scenario: Owner starts a run
- **WHEN** the owner starts a new named change from a parent thread with a usable OpenSpec environment
- **THEN** the parent skill invokes the trusted BB CLI without requesting a second confirmation
- **AND** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID and can inspect stock progress or failure
- **AND** if stock dispatches Propose, the plan author begins in that environment
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open
- **THEN** the plugin returns the pending handoff while submission is unresolved or the same bound workflow ID once available, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero stock runs or workers

#### Scenario: Aliases and linked worktrees contend by physical root
- **WHEN** separate parents start simultaneously from environments or checkout options that resolve to the same Git worktree root on one host and plugin database
- **THEN** exactly one reservation can submit and only its bound first worker can obtain clearance, even when the requests use separate database connections
- **WHEN** the parents use different linked worktree roots without another parent, active-change, legacy or archive-hold conflict
- **THEN** each worktree can progress independently

#### Scenario: A claim appears during preflight
- **WHEN** a request reaches mutable preflight and another invocation reserves the conflicting claim before that preflight fails, including when the winner creates or revises the plan
- **THEN** Loop returns the exact same-parent replay or the applicable ownership conflict from that reservation
- **AND** with no claim conflict the original preflight failure remains actionable

#### Scenario: A store remaps during admission
- **GIVEN** the early identity lookup sees one physical store and a later admission resolution selects a different physical store
- **WHEN** a peer in a different linked worktree claims the same active change in the second store and admission fails on that store before returning a workspace
- **THEN** Loop classifies the failure using the keys actually resolved for the failing check, reports the second store's active-change claim with the owning parent and inspection instructions, and dispatches no stock run

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand a named active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection
- **AND** if stock dispatches a first worker, its assignment is independent Review
- **AND** that assignment identifies the selected artifacts and carries the owner's original instruction, including constraints, as the brief

#### Scenario: Provider has all workflows except Propose
- **WHEN** the provider offers Update Change, Apply, Verify, and the native archive command but lacks Propose
- **THEN** an eligible existing plan can enter Review, and ordinary start reports the missing Propose workflow

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks

#### Scenario: Ordinary start encounters a plan
- **WHEN** ordinary start encounters an existing change directory without a matching open run
- **THEN** it rejects the request without implicitly taking ownership of that plan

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

### Requirement: Stock workflow execution

Loop SHALL submit to stock BB Workflows in the originating owner and project context. Binding and clearance SHALL require the pinned environment and exact submission identity. Each call SHALL receive phase, change, brief, pinned paths, applicable decisions and prior findings. Workers SHALL use normal plugin context, inherited permissions and explicit Codex `gpt-6.2-sol` with `medium` reasoning. Launch SHALL preserve supported payloads. Discovery SHALL prove retention and listing coverage.

#### Scenario: Workflows is available

- **WHEN** the parent hands off an eligible change
- **THEN** if stock dispatches a first worker, its assignment is Propose or Review according to the intake mode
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

- **WHEN** a start carries a supported 16,000-character quote-heavy brief or a resume carries supported saved evidence large enough to exceed a process argument limit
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

- **WHEN** an eligible parent hands off a change using a different provider, model, or reasoning level
- **THEN** live Propose, Review, Revise, Apply, Verify, and Archive calls all use the pinned Codex selection, including repair and retry calls
- **AND** the parent keeps its own selection and BB applies the inherited effective permission policy to workers
- **AND** Loop prepares phase skills from sources available to Codex workers

#### Scenario: The selected model is unavailable

- **WHEN** the host catalog rejects the pinned provider, model, or reasoning level during workflow validation
- **THEN** the parent receives the reason and Loop reserves no new submission and dispatches no worker
- **WHEN** the catalog changes after validation and rejects the selection at dispatch
- **THEN** stock Workflows records the rejected phase and selection error on the failed run in stock history
- **AND** stock Workflows creates no call record or worker for the rejected dispatch

#### Scenario: An owner resumes a handoff submitted before the change

- **WHEN** an owner explicitly resumes a settled handoff that used inherited worker selection
- **THEN** if resume dispatches a run, each live call uses the pinned Codex selection and stock preserves the earlier history
- **AND** Loop prepares the Codex skill selections before reserving an attempt that can run skill-backed phases

#### Scenario: An owner resumes a bound handoff with an archive intent

- **WHEN** the owning parent requests resume for a bound handoff with an existing archive intent
- **THEN** Loop reconciles through owner status under the existing closeout proof requirements with no phase skill selection, zero new stock runs and zero new native archive invocations
- **AND** that rule applies when settlement is blocked, when status confirms the archive and when status reports inspection
- **AND** an Archive worker already assigned to the intent remains observe-only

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
- **WHEN** the owner requests close, including after a resume performed before this change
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

### Requirement: Interrupted native archive

After an uncertain closeout Loop SHALL inspect recorded evidence and disk before any further write. It SHALL recognize a proven completed archive and leave ambiguous, partial or conflicting files in place for owner inspection.

#### Scenario: Successful command response is lost

- **WHEN** the prior invocation and earlier writers have settled, the active path is absent, and the expected archive, main-spec result and verified implementation match a fresh disk observation
- **THEN** Loop reports success from that evidence with zero additional Archive invocations, even when workflow replay schedules a fresh call

#### Scenario: A partial or conflicting result remains

- **WHEN** only some main-spec changes are present, both active and archive paths exist, a path or digest disagrees, or earlier execution cannot be established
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

### Requirement: Main-spec proof across host RPC

Loop SHALL digest ordered path, mode and content values with Verify's encoding regardless of object key order across host RPC or persistence. For fresh and recorded intents, confirmation SHALL require native archive proof and verification evidence from a fresh disk observation after the invocation and all potentially writing activity settle. Release SHALL require full settlement, including any reporting operation that overlapped confirmation.

#### Scenario: Fresh closeout with a populated canonical tree

- **WHEN** a verified change archives against a populated canonical spec tree, the invocation and earlier writers settle, and a fresh observation matches the recorded archive and expected spec result after the intent crosses host RPC
- **THEN** Loop immediately records a confirmed archive with its checks after exactly one live native archive invocation, then releases the physical main-spec root hold when writer settlement is proven

#### Scenario: A predecessor can still change a matching result

- **GIVEN** the native invocation has settled and a diagnostic read appears to match the verified result while a predecessor command is live or of uncertain status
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

- **WHEN** the recorded intent lacks required verification evidence, nonblank checks, baseline inventory or expected inventory
- **THEN** Loop reports which proof is missing, retains the root hold and issues zero repeat writes

#### Scenario: Recorded baseline disagrees with Verify

- **WHEN** the required proof exists and the recorded baseline inventory produces a digest different from the verified main-spec digest
- **THEN** Loop reports a baseline mismatch with the expected Verify digest and the observed digest of the recorded inventory, retains the root hold and issues zero repeat writes

#### Scenario: A canonical file differs from the expected archive result

- **WHEN** a file's content or mode differs from the expected post-archive inventory, including a mode-only change with identical bytes
- **THEN** Loop reports the affected spec path and the differing values, retains the physical root hold and issues zero repeat writes

### Requirement: Owner-visible closeout disposition

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify stock execution status separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: Stock finishes with unresolved inspection

- **WHEN** the bound stock run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the stock run status separately and preserve access to the full discrepancies

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the stock execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the stock execution status, with no confirmed archive outcome

#### Scenario: Archive is confirmed before checkout release
- **WHEN** the owning parent inspects and the native invocation, the run, all its predecessors and their work are proven fully settled
- **THEN** Loop takes a fresh disk observation and immediately records the confirmed outcome if it proves the archive, before reporting it or attempting release
- **AND** Loop withholds further workspace write authority and releases the exact checkout claim and archive hold only after full settlement, so the checkout can be reused while the old outcome remains inspectable

#### Scenario: Archive confirmation overlaps a read-only reporting operation
- **WHEN** the native invocation has settled and the only unsettled operation is an active read-only reporting operation that BB can positively identify and fence
- **THEN** before observing and again before committing, Loop verifies authoritative evidence tying that exact operation to the run, attempt, call and worker, positive settlement of earlier foreground work in that worker, and an enforced fence against other write-capable activity through the commit
- **AND** if the fresh observation proves the archive and the same operation and fence still hold, Loop immediately records the confirmed outcome before reporting it
- **AND** the operation can finish reporting while status shows the durable outcome and the settlement blocker, the checkout claim and archive hold remain in place, and further workspace write authority is withheld
- **AND** Loop releases the exact checkout claim and archive hold only after full settlement, including settlement of the reporting operation

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action. The existing native authorization, settlement and closeout proof requirements SHALL govern execution and reporting.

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

- **WHEN** observation returns a confirmed archive or an inspection report
- **THEN** the worker submits the confirmed archive path and recorded checks as `done`, or the inspection evidence as `blocked`, directly to stock Workflows without a Loop phase `result` call
- **AND** inspection retains the existing unresolved hold and performs zero native archive writes
- **WHEN** the observing worker's settlement is required before confirmation, including on BB 0.50.1
- **THEN** it submits the pending settlement reason as `blocked` directly to stock so its call can settle, and the owning parent's status reports the closeout disposition after re-observing with full settlement
