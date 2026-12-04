# Spec Delta

## ADDED Requirements

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

#### Scenario: An interrupted Verify qualifies for direct entry

- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock attempt ended in a failed live Verify before Loop accepted a verdict for that call
- **AND** stock's preceding successful live Apply matches Loop's accepted `done` by attempt, call, worker, exact result, and full snapshot fingerprint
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

#### Scenario: Fresh Verify returns a verdict

- **WHEN** direct Verify checks the candidate
- **THEN** the fresh independent worker receives the outstanding accepted Verify findings and repair evidence
- **AND** an accepted findings verdict remains outstanding for owner-authorized continuation through the existing repair route, with no Archive on that attempt
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the supported historical entry modes and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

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

- **WHEN** the recorded intent lacks required verification evidence, nonblank checks, baseline inventory or expected inventory
- **THEN** Loop reports which proof is missing, retains the root hold and issues zero repeat writes

#### Scenario: Recorded baseline disagrees with Verify

- **WHEN** the required proof exists and the recorded baseline inventory produces a digest different from the verified main-spec digest
- **THEN** Loop reports a baseline mismatch with the expected Verify digest and the observed digest of the recorded inventory, retains the root hold and issues zero repeat writes

#### Scenario: A canonical file differs from the expected archive result

- **WHEN** a file's content or mode differs from the expected post-archive inventory, including a mode-only change with identical bytes
- **THEN** Loop reports the affected spec path and the differing values, retains the physical root hold and issues zero repeat writes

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

#### Scenario: An older resume erased writer evidence
- **GIVEN** a pre-upgrade resume erased a predecessor's clearance or process evidence, and stock shows an idle zero-retry replacement but its superseded writer is absent from the thread listing
- **WHEN** ordinary close, confirmed archive release or explicit inspected resolution cannot independently account for the original grant and settle its writer and commands
- **THEN** Loop identifies the coverage gap, keeps the checkout claim and any archive hold, and preserves any previously recorded confirmed archive outcome for reporting

#### Scenario: An inspection survives archive confirmation or closure
- **GIVEN** resolution can commit only after settlement and disk re-observation against the unchanged durable handoff with its exact attempt, intent and recorded observation
- **WHEN** an inspected resolution races archive confirmation and confirmation commits first, or an owner repeats resolution for a closed handoff
- **THEN** Loop preserves the winning disposition and evidence and performs no release through inspected resolution, even if disk matches the old observation again
- **AND** an open confirmed archive keeps its exact hold until confirmed archive settlement releases it
