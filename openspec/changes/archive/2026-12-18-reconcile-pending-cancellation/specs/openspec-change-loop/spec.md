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

#### Scenario: An archived failure has no verdict

- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, with no stock result and no saved continuation acceptance
- **WHEN** a unique accepted request and terminal failed turn explain the stock failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for retry clearance, explicit owner resume and checkout release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** a missing, conflicting or changing witness, an unresolved earlier or replacement worker or a possible later dispatch still blocks

#### Scenario: A stop competes with recovery
- **WHEN** the owner stops during a check, submission or outage, even with a peer archive hold
- **THEN** Loop persists the stop before requesting cancellation, blocks further clearance and automatic launches and reconciles outstanding cancellation when stock is reachable
- **AND** a late binding is recorded for inspection and cancellation only, and only explicit eligible owner resume can restart delivery
- **AND** a cancellation that fails or cannot reach stock leaves the stop in force, is recorded with its error and the command that retries it, and is cleared once stock shows the run cancelled or terminal
- **AND** a cancellation request is recorded as pending under a bounded claim before it is sent and as acknowledged only when stock answers, so a request interrupted by a crash, hang or reload is rechecked against stock after its claim expires and re-sent only for the same still-running run of the stopped handoff, concurrent checks send it at most once, an acknowledged request is not resent, and a late response cannot overwrite newer state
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

