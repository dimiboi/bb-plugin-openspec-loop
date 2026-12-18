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
- **THEN** the attempt ends and reports both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call, and any later recovery successor requires fresh eligibility checks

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
- **AND** when it cannot reconfirm, status records the workflow's signal as an unconfirmed deferral with the reason and leaves disposition unchanged, and no recovery relies on it until a fresh eligibility check confirms it from the exact worker, call and failed turn

#### Scenario: Failure classification is narrow
- **WHEN** Loop classifies a failed call
- **THEN** only structured provider or host facts, or without structured metadata a narrow transport signature such as `ENOTFOUND` in the matched terminal provider error, qualify as temporary infrastructure
- **AND** model text, test or tool output, authentication refusals, owner cancellation, checker failures, code failures and unexplained timeouts never qualify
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

