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

#### Scenario: A delay expires while the laptop sleeps
- **WHEN** more than ten minutes or a stock run deadline has passed
- **THEN** Loop retains the existing clearance deadline and rechecks actual activity before taking any recovery action
- **AND** mere age never qualifies as transient infrastructure evidence

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume or an eligible automatic recovery to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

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
- **AND** checkpoint revalidation applies only to that first clearance; later calls in the attempt (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks, which use the canonical equivalence rather than byte-equality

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
- **AND** a repair block that requests a plan revision stops a direct Verify attempt, which has no Revise or Review calls, even when Loop recorded it as an automatic revision; Loop records no owner decision, and the next ordinary resume routes the revision through entry `revise` with no owner decision, then Review, Apply and Verify
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the other supported entries and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

#### Scenario: Both archived Verify workers failed during an outage

- **GIVEN** a matching accepted Apply checkpoint, two archived Verify provider failures without a verdict, matching declines of further provider retries, complete command exits in the first worker and no commands or clearance in the second
- **WHEN** the shared proof passes and the owner explicitly requests ordinary or `--verify-only` resume
- **THEN** Loop starts one fresh independent Verify from Apply without repeating Review or Apply first, contacting the former workers or discarding their failures
- **AND** the same proof applies to a handoff created before this behavior
- **AND** changed inputs, answers or identity invalidate direct entry and require the applicable review or inspection route
- **AND** an eligible automatic recovery under a pinned recovery policy uses the same direct entry and checkpoint checks before dispatch and at first clearance

### Requirement: Owner-visible recovery action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the strict recovery action supported by current evidence or the blocker that prevents it. Assessing recovery SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

#### Scenario: Proven settlement and matching Apply

- **WHEN** the owner requests status and the shared settlement proof and strict Verify-only checkpoint checks pass
- **THEN** status identifies the matching accepted Apply and shows `bb openspec-loop resume <handoff> --verify-only --json` with the actual handoff ID
- **AND** the checkout remains held, and status distinguishes an eligible scheduled recovery from a required owner action

#### Scenario: One missing exit requires the owner's decision

- **WHEN** one exact interrupted local command in the bound failed Verify meets the existing exception criteria and every other settlement and strict checkpoint check passes
- **THEN** status identifies the failed run, call, archived worker, pinned host, command ID, command line, cwd, linked stopped task and execution family
- **AND** it says termination of the full process family and the end of write activity remain unproven
- **AND** it shows the existing Verify-only command with the actual handoff, failed-run and command IDs and an empty `--risk-acceptance ''` value, with instructions for the owner to supply their own rationale
- **AND** running the displayed template unchanged is rejected without recording an audit or submitting work
- **AND** the original missing exit and stock errors remain visible, with no acceptance recorded

#### Scenario: Another blocker takes precedence

- **WHEN** a known writer or retry remains, evidence is incomplete or ambiguous, or the accepted checkpoint no longer matches
- **THEN** status reports the relevant blocker and withholds both strict recovery actions
- **AND** a known writer retains its available run, call, worker and task or process details so the owner can settle it and recheck
- **AND** a settled input mismatch directs the owner to the applicable ordinary resume or decision path

#### Scenario: Known writer and unavailable exception witness

- **WHEN** a known writer remains and the interrupted command witness is absent or ambiguous
- **THEN** status identifies the implicated run, call, worker and available task, terminal session or process details even if ordinary settlement stops at a worker state error
- **AND** status withholds both strict recovery actions

#### Scenario: Inspection preserves the decision boundary

- **WHEN** the owner inspects an eligible handoff repeatedly with unchanged evidence
- **THEN** status reports the same action and leaves the attempt, claims, recorded exception and submission count unchanged
- **AND** any later resume checks the evidence again and requires the owner's explicit text for a new exception

#### Scenario: Durable handoff evidence changes during inspection

- **WHEN** the durable handoff evidence changes during assessment, including closure, intent, decisions or audit, while the bound run and attempt remain the same
- **THEN** status withholds the recovery advice computed from the earlier evidence and shows recovery advice only if a fresh assessment supports it
