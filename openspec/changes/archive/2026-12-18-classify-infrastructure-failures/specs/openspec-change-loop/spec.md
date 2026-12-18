## MODIFIED Requirements

### Requirement: Automatic retry of a failed worker call
For a failed or refused Review, Revise, Apply, Repair or Verify call, Loop SHALL allow one fresh retry of that step per round after writer settlement, unless a pinned recovery policy defers it for a classified infrastructure failure. A retry following a saved revision or accepted single-phase result SHALL receive no further write clearance for that result. A failed retry SHALL stop the attempt. Archive and reconcile Inspect SHALL have no automatic retry.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends failed, including a provider refusal, and Loop proves the failed worker settled
- **THEN** unless a pinned recovery policy defers it for a classified infrastructure failure, a fresh worker receives the same assignment, the same prior evidence and the failure's stock error
- **AND** Loop records the retry or deferral in status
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

#### Scenario: Recovery policy is pinned at admission
- **WHEN** Loop admits a new delivery
- **THEN** it pins a versioned recovery policy on the handoff
- **AND** a handoff admitted without one keeps owner-controlled recovery, and an upgrade, read or resume never adds the policy

#### Scenario: A transport failure is deferred
- **WHEN** a delivery with a pinned recovery policy has a Review, Revise, Apply, Repair or Verify call fail with a temporary transport failure the workflow recognizes at dispatch time
- **THEN** the workflow starts no immediate fresh retry and the attempt ends with the classification recorded, without consuming a finding round or revision allowance
- **AND** the coordinator reconfirms the attribution from the worker's terminal failure before any later recovery relies on it
- **AND** when it cannot reconfirm, status records the workflow's signal as an unconfirmed deferral with the reason, leaves disposition unchanged, and no later recovery relies on it

#### Scenario: Failure classification is narrow
- **WHEN** Loop classifies a failed call
- **THEN** only structured provider or host facts, or without structured metadata a narrow transport signature such as `ENOTFOUND` in the matched terminal provider error, qualify as temporary infrastructure
- **AND** model text, test or tool output, authentication refusals, owner cancellation, checker failures, code failures and unexplained timeouts never qualify
