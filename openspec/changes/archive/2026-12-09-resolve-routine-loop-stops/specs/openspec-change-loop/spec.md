# Spec Delta

## ADDED Requirements

### Requirement: Automatic retry of a failed worker call
When a live Review, Revise, Apply, Repair or Verify call fails or the provider refuses it, Loop SHALL start one fresh worker for the same step in the same attempt, once the failed worker is proven settled. The limit is one retry per workflow call, that is per step per round. A failure of the retry call SHALL stop the attempt for the owner. Propose, Archive and reconcile Inspect calls SHALL NOT be retried automatically.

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

#### Scenario: Propose, Archive and Inspect are not retried
- **WHEN** a Propose, Archive or reconcile Inspect call fails
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt stops for the owner with both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call

### Requirement: One fresh retry before a block reaches the owner
When Apply, Repair or Verify reports blocked and Loop has no pending decision, drift or requested plan revision, Loop SHALL give that call one fresh worker before recording an owner decision, identifying a retry only from stock history. If the retry blocks, Loop SHALL record the retry's requested decision, else the first block's. If the retry fails in stock, Loop SHALL record the first block's requested decision, if any. Both reports, or the first report and the stock error, are evidence.

#### Scenario: A worker cannot complete a check
- **WHEN** Apply, Repair or Verify reports a blocked result that stock history shows is not a retry, with no pending decision, no drift and no plan revision
- **THEN** Loop records no owner decision for it and a fresh worker receives the same assignment with the blocked report as prior evidence, once the earlier worker is proven settled under the same clearance rules as a failed call, with the 10-minute window starting when Loop accepted the blocked verdict rather than when the call ended in stock
- **AND** Loop records the automatic retry in status

#### Scenario: A retry worker misstates what it retries
- **GIVEN** a call is a retry by stock history
- **WHEN** its worker omits or changes the retried-call value and then reports blocked
- **THEN** Loop still treats it as a retry, records the owner decision with both reports, and starts no further retry

#### Scenario: A later round blocks after an earlier retry
- **GIVEN** an earlier step in the attempt was retried
- **WHEN** a later Repair or Verify call in another round reports its first block without a plan revision
- **THEN** that call also receives one fresh retry

#### Scenario: A pending decision forces the block
- **GIVEN** an Apply decision is already pending on the handoff, or drift is detected
- **WHEN** Loop forces the call's verdict to blocked from that decision
- **THEN** the block is not retryable, Loop dispatches no retry, and the existing decision route applies

#### Scenario: The fresh worker blocks too
- **WHEN** the fresh worker for that step also reports blocked
- **THEN** Loop records the retry's requested decision, else the first block's requested decision, with both reports as evidence, and the attempt stops as it does today

#### Scenario: Only the first block asked a question
- **GIVEN** the first block requested an owner decision and the retry blocks without one
- **THEN** the first block's decision reaches the owner with both reports as evidence

#### Scenario: The retry of a block fails
- **GIVEN** the first block requested an owner decision and Loop marked it retryable
- **WHEN** the retry call fails in stock with no accepted result, for example from a crash, a refusal or an invalid result after stock's corrective retries
- **THEN** Loop records the first block's requested decision with the first block's report and the retry's stock error as evidence
- **AND** owner status reports that decision for the stopped attempt and Loop starts no further automatic retry

#### Scenario: The retry of a block that asked no question fails
- **GIVEN** the first block requested no owner decision and Loop marked it retryable
- **WHEN** the retry call fails in stock
- **THEN** Loop records no decision and the attempt stops for the owner with the first block's report and the retry's stock error, as a failed retry does today

#### Scenario: Neither block asked a question
- **WHEN** both blocks request no decision
- **THEN** Loop records no decision and the attempt stops as a transient block does today

#### Scenario: The block requests a plan revision
- **WHEN** a blocked result sets plan revision
- **THEN** no fresh retry starts and the existing decision route applies

### Requirement: Isolated live checks
Apply, Repair and Verify assignments SHALL direct workers not to install into, reconfigure or otherwise change the owner's running applications, installed plugins or user configuration. Workers SHALL make live checks on isolated instances they start and stop themselves, or report blocked naming the check.

#### Scenario: A task needs a live check
- **WHEN** a worker needs to observe behavior in a running application
- **THEN** its assignment directs it to an isolated instance it starts and stops itself
- **AND** if no isolated instance can provide the observation, the worker reports blocked naming the check and leaves the owner's environment unchanged

### Requirement: Accepted evidence across steps and attempts
Loop SHALL keep the latest accepted result of each phase across all attempts of a handoff and give that record to every later worker call, including calls in the same attempt that follow an accepted result, alongside the immediate prior evidence. Each entry SHALL identify its phase, attempt and whether the inputs it was accepted on still match the current inputs.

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

### Requirement: Review checks the plan against phase rules
Review SHALL report as findings any tracked task that requires Apply to edit planning artifacts beyond marking its checkbox, and any tracked task whose acceptance needs the change to be archived first. Propose and Revise assignments SHALL direct writers to plan within these rules.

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
Loop SHALL record each automatic retry and re-route with its kind, reason, run, call, worker and time, and show the record in status. The parent SHALL report these steps as progress and SHALL NOT ask the owner to act on them.

#### Scenario: Loop retried a worker on its own
- **WHEN** Loop started a fresh worker after a failed call or a first block, or routed direct Verify findings to repair
- **THEN** status lists the step with its kind, reason, run, call, worker and time
- **AND** the parent's next report mentions it as progress, with no owner question

## MODIFIED Requirements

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
- **THEN** the parent links to that original approval and the loop waits for BB's resolution

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** successive attempts return the same unresolved finding against unchanged inputs, or the bounded review budget is exhausted
- **THEN** the parent receives the outstanding findings and can decide whether to continue, change direction, or stop

#### Scenario: Apply retries while a decision is outstanding
- **GIVEN** Loop recorded an Apply decision during a clearance request or when accepting a result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance and refuses to acknowledge opening the selected Apply skill under any earlier clearance
- **AND** for a valid result submitted under an existing clearance, Loop accepts a blocked verdict, retains valid process reports on the call, and records zero new applied snapshots

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** after the existing resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: Stock Workflows receives the accepted Apply block
- **WHEN** an Apply or Repair worker forwards Loop's accepted blocked verdict verbatim as its stock result and that verdict is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision, or it is the block of a retry call)
- **THEN** the workflow stops at that call and dispatches no subsequent Verify for that attempt
- **AND** a first retryable block instead proceeds to the one fresh retry of that step and dispatches no Verify before it

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict and a Verify worker requests clearance
- **THEN** Loop rejects that clearance on the conflicting evidence

#### Scenario: Apply retries a transient block
- **WHEN** Apply reports a transient block that records no owner decision and the blocker clears
- **THEN** Apply can retry and complete under the normal clearance and result checks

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
- **AND** checkpoint revalidation applies only to that first clearance; later calls in the attempt (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks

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
- **AND** the attempt stops for the owner when those limits are reached, when a repair or Verify block is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision, or it is the block of a retry call), or when a call's automatic retry fails or is denied clearance, with no Archive on that attempt
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the supported historical entry modes and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

