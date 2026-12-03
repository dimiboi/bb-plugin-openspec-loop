# Spec Delta

## ADDED Requirements

### Requirement: Supported BB runtime

Loop SHALL declare BB 0.51.0 and Plugin SDK 0.6.216 as its minimum supported versions.

#### Scenario: BB evaluates plugin compatibility

- **WHEN** BB checks the plugin manifest
- **THEN** BB 0.51.0 with SDK 0.6.216 satisfies the declared minimums and BB 0.50.x falls below them

### Requirement: Failure attribution in parent status

For a bound run, ordinary Loop status and the originating parent’s completion report SHALL identify the stock run phase and any reported run error. They SHALL attribute any relevant call error, verdict and worker to the call that produced them. The owner SHALL receive available failure evidence while the handoff is open.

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
