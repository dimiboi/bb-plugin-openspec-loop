# Spec Delta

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
- **THEN** the winning reservation can submit once through the existing ordinary resume route and retains the original failed call in its ancestry
- **AND** the preserved failure remains inspectable when a later clean verification and settled native archive allow the checkout to be released and reused

#### Scenario: Resume uses status for a handoff outside ordinary submission

- **WHEN** the owner requests resume of an unbound or closed handoff or a handoff with archive intent
- **THEN** Loop uses the existing owner status or archive reconciliation path and submits zero stock runs

### Requirement: Failure attribution in parent status

For a bound run, ordinary Loop status and the originating parent’s completion report SHALL identify the stock run phase and any reported run error. They SHALL attribute any relevant call error, verdict and worker to the call that produced them. The owner SHALL receive available failure evidence while the handoff is open. Loop SHALL preserve exact stock errors and report a separate provider cause only with stock evidence of which turn caused the call's terminal failure.

#### Scenario: A worker fails inside Verify

- **WHEN** stock reports a provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the existing recovery controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** stock history records a clean Verify call followed by failure entering Archive before creation of an Archive call or worker
- **THEN** status and the completion report identify Archive as the failed phase, give the stock dispatch error and identify that no Archive worker started
- **AND** the prior verdict and worker are attributed to Verify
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

## ADDED Requirements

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

- **GIVEN** supported BB 0.51.0 pruning leaves a sequence gap and the pinned retention contract and independent stock evidence account for all dispatches, request acceptances or rejections, turn lifecycles, and operations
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
