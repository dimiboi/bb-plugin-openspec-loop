# Spec Delta

## ADDED Requirements

### Requirement: Recover missed completions on plugin load

On each load Loop SHALL make one bounded inspection of the current attached attempts of open deliveries that lack a saved completion. It SHALL record a verified terminal outcome on its original attempt and notify the owning parent through the existing completion notice. This inspection SHALL NOT launch work, renew delegation, start polling, reconcile Archive intent or release claims.

#### Scenario: BB saved the worker outcome before Loop could record it

- **GIVEN** BB has a terminal turn for the original request of a current attached worker and Loop still shows the attempt as unfinished
- **WHEN** Loop loads with access to that evidence and the owning parent
- **THEN** without a parent command, Loop records the original outcome and completion time and sends one notice for that run
- **AND** the same delivery shows the recovered result and any required parent action without another preview or an invented verdict
- **AND** a successful completion recovered this way still requires an eligible explicit parent action before a successor can start

#### Scenario: A live callback and startup inspection overlap

- **WHEN** both observe the same exact successful completion under a valid grant
- **THEN** if inspection saves it first, the callback cannot delegate from it and the parent receives one completion notice
- **AND** if the live callback saves it first, normal transition rules apply with at most one successor and no routine notice for a successful delegated launch
- **AND** later inspection, duplicate events and reload cannot repeat a claimed send, including one with uncertain delivery

#### Scenario: No completion can be recovered

- **WHEN** the worker is running, the evidence is unavailable or conflicting, or the attempt is no longer current
- **THEN** inspection cannot infer completion, send a completion notice from that observation or overwrite a newer attempt, Stop or disposition
- **AND** that observation does not prevent inspection of other eligible deliveries or handling of a later fresh completion

### Requirement: Delegation after a worker interruption

Loop SHALL suspend an existing full-delivery grant when structured BB evidence proves a server or host-daemon restart interrupted the exact original turn. Only eligible explicit recovery by the owning parent after full settlement SHALL carry that grant forward. Manual Stop, cancellation, ambiguous or otherwise unattributed interruption and closure SHALL revoke delegation.

#### Scenario: Explicit recovery preserves the original commission

- **GIVEN** the current granted attempt is interrupted by a proven restart without a Stop or cancellation
- **WHEN** Loop records the interruption
- **THEN** it retains the interrupted outcome and history, reports suspended continuation and notifies the parent once without starting another worker
- **WHEN** the owning parent explicitly resumes that delivery with all required decisions, settlement and input checks satisfied
- **THEN** the new attempt carries the original grant under the existing recovery route, including required independent checks of partial work
- **AND** its fresh eligible success can delegate one successor without another parent advance
- **AND** the same recovery on a delivery admitted without a grant stays parent-driven

#### Scenario: A restart cannot undo a stop or supply missing authority

- **WHEN** a manual stop, cancellation or closure competes with recovery, or the restart reason cannot be linked unambiguously to the interrupted turn
- **THEN** Loop preserves the restriction and reports revoked authority for an open previously granted delivery
- **AND** neither late evidence nor an otherwise permitted explicit recovery restores delegation
- **AND** if Stop wins before dispatch commitment, no worker is launched through the stale action

#### Scenario: Another request or a conflicting observation prevents delegation

- **WHEN** another request intervenes before the original interruption, even if BB accepts it on the same turn
- **THEN** Loop cannot attribute that interruption to a restart of the original request
- **WHEN** a later inspection finds a conflicting interruption for a previously recorded restart
- **THEN** Loop keeps the saved outcome, revokes delegation and prevents any stale recovery from reserving or dispatching a successor

## MODIFIED Requirements

### Requirement: Settlement of BB restart continuations

The shared proof SHALL require positive evidence that BB host-daemon restart continuations for every implicated worker can no longer enqueue or dispatch. It SHALL account for already queued or dispatched continuations and their delivery and turn settlement. Missing proof SHALL block ordinary resume and checkout release.

#### Scenario: A BB restart continuation can still enqueue or dispatch

- **GIVEN** the attempt is terminal and a restart continuation of its completed or interrupted request is held before recording a queue entry or request
- **WHEN** the owner attempts resume with a quiet queue and stable event tail but cannot prove that continuation can no longer dispatch
- **THEN** Loop identifies the run, call and worker and keeps the claims and evidence without recording a decision, reserving an attempt or launching a worker
- **AND** release also retains the checkout claim while the continuation remains uncertain

#### Scenario: An interrupted worker remains in the BB error state

- **GIVEN** BB reports `error/error` for a worker whose exact terminal turn was interrupted by a proven restart
- **WHEN** the owning parent explicitly requests recovery
- **THEN** the error state alone does not block settlement when the exact original request, terminal turn and complete predecessor chain are accounted for, all retry and restart paths are closed and all work has settled
- **AND** an eligible resume can reserve one fresh attempt while preserving the interruption, partial edits and outstanding findings without manufacturing a failed or successful result

#### Scenario: Cleanup sees a different turn with the same restart marker

- **WHEN** the worker history no longer matches the original dispatch and terminal turn
- **THEN** Loop leaves the worker unarchived even if the restart reason and sequence still match

#### Scenario: A restart leaves unresolved activity

- **WHEN** recovery lacks proof of retry or restart closure, a later request is unaccounted for, or commands, interactions, tasks, terminals or processes may still be active
- **THEN** Loop identifies the affected worker and blocker and retains the claims without a new reservation, dispatch or release
- **AND** an archive acknowledgement, a matching interruption reason or elapsed time alone cannot establish settlement
