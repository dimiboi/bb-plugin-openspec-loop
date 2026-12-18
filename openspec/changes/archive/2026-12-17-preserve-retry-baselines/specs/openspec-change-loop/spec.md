## MODIFIED Requirements

### Requirement: Automatic retry of a failed worker call
For a failed or refused Review, Revise, Apply, Repair or Verify call, Loop SHALL allow one fresh retry of that step per round after writer settlement. A retry following a saved revision or accepted single-phase result SHALL receive no further write clearance for that result. A failed retry SHALL stop the attempt. Archive and reconcile Inspect SHALL have no automatic retry.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends failed, including a provider refusal, and Loop proves the failed worker settled
- **THEN** a fresh worker receives the same assignment, the same prior evidence and the failure's stock error
- **AND** Loop records the automatic retry in status

#### Scenario: The failed worker is still settling
- **WHEN** the retry worker requests clearance while the failed worker is not yet proven settled and less than 10 minutes have passed since the failed call ended in stock
- **THEN** clearance is pending, the retry worker waits read-only and requests clearance again, and no write starts until settlement is proven

#### Scenario: The failed worker cannot be proven settled
- **WHEN** the failed worker's settlement is not proven 10 minutes after the failed call ended in stock
- **THEN** clearance is denied, no fresh worker starts and the attempt stops with the settlement blocker and the failure

#### Scenario: Archive and Inspect are not retried
- **WHEN** an Archive or reconcile Inspect call fails
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt stops for the owner with both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call

#### Scenario: A replaced earlier worker still has queued work
- **GIVEN** a failed or refused call whose recorded worker is settled, and an earlier archived or hidden worker of the same call that a stock restart replaced, with no provider retry attempts counted
- **WHEN** the retry worker requests clearance while that earlier worker has a queued retry or is otherwise not proven settled
- **THEN** clearance is pending within the 10-minute window and denied after it, the diagnostic names the run, call and unsettled worker, and no write starts
- **WHEN** every worker stock attributes to the earlier call is proven settled
- **THEN** the retry worker receives clearance

#### Scenario: A retry inherits the first writer's baseline
- **GIVEN** a failed or blocked Apply, Repair or Revise call that edited the workspace without an accepted result, and its automatic retry in the same stock run
- **WHEN** the retry receives clearance
- **THEN** Loop keeps the inputs from before the first writer's first write as the step's baseline, while the retry's own input checks use its fresh clearance inputs
- **AND** a resume after the retry is also interrupted records that baseline as the trusted inputs, and the edits are not trusted
- **AND** a Revise retry whose result leaves implementation or canonical-spec changes relative to that baseline is refused, while plan-only changes are accepted
