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
- **THEN** BB presents the approval in the original worker and the operation waits for BB's resolution
- **AND** stock call history identifies that worker. The human uses the original interaction to approve or deny the action, and a Loop scope answer cannot resolve it.

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** a checker in a new receipt-based workflow still reports findings after repair against the same checked workspace fingerprint, even with entirely different wording, or the bounded review budget is exhausted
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
- **WHEN** an Apply or Repair worker forwards Loop's issued blocked receipt and routing fields and that verdict stops the run (Loop forced it from a pending Apply decision or drift, it requests a plan revision that Loop recorded as an owner decision, or it is the block of a retry call)
- **THEN** the workflow stops at that call and dispatches no subsequent Verify for that attempt
- **AND** a plan-revision block that Loop recorded as an automatic revision does not stop the workflow in an attempt that can run Revise and Review: the workflow reroutes through Revise, independent Review, Apply and Verify in the same attempt, and only a revision past the automatic limit or ruled beyond-scope stops it
- **AND** a first retryable block instead proceeds to the one fresh retry of that step and dispatches no Verify before it

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict in kind, findings, or evidence and a Verify worker requests clearance
- **THEN** Loop rejects that clearance on the conflicting evidence

#### Scenario: Apply retries a transient block
- **WHEN** Apply reports a transient block that records no owner decision and the blocker clears
- **THEN** Apply can retry and complete under the normal clearance and result checks

#### Scenario: An automatic revision is not an outstanding Apply decision
Loop records automatic revision progress separately from owner decisions.
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** Revise and a fresh independent Review have handled that revision's ID and Review cleared it
- **THEN** Apply's begin and opened clearance, and Apply's retryability, recognize the reviewed revision without any owner answer
- **AND** before that Review, Apply stays blocked on the unreviewed revision

#### Scenario: The rerouted Revise and Review are cleared
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** the rerouted Revise or Review requests begin or opened clearance
- **THEN** Loop compares the call against the handoff's current automatic revision ID, not the attempt's `revisionId`, and grants clearance

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports findings under the new full-run protocol
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or revision continuation
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid clean result remains eligible on the same inputs

### Requirement: Automatic plan revision within the approved scope
When the planning content or relevant main specs differ from the reviewed plan, or Apply or Repair submits a validated blocked plan revision request, Loop SHALL route the change to Revise and a fresh independent Review without recording an owner decision, whoever made the change. Loop SHALL allow at most two automatic plan revisions per handoff.

#### Scenario: Apply proposes a plan revision
- **WHEN** Apply or Repair reports blocked with plan revision and a proposed revision, and the handoff has an automatic revision left
- **THEN** in a capable workflow the same run continues without an owner decision and Revise receives the proposed revision as a finding with the approved plan and recorded owner answers
- **AND** a fresh independent Review checks the revised plan before Apply continues
- **AND** Loop records the automatic revision in status

#### Scenario: The plan changes outside Review
- **WHEN** a clearance or resume observes planning content, other than checkbox state, or relevant main specs that differ from the reviewed plan, whether a Loop worker, the owner or another thread changed them
- **THEN** Revise receives the observed difference as a finding, on resume as well as in an attempt, and keeps, rewrites or undoes the change
- **AND** a fresh independent Review checks the result before any Apply or Verify proceeds

#### Scenario: A proposed revision offers alternatives
- **WHEN** the revision finding offers more than one way to resolve the plan
- **THEN** Revise chooses an alternative that keeps the acceptance criteria named in the approved plan, when one exists

#### Scenario: The automatic revision limit is reached
- **WHEN** a plan revision is needed after the handoff has used two automatic revisions
- **THEN** Loop records an owner decision as today, listing the earlier automatic revisions with their findings and Review verdicts

#### Scenario: Apply proposes a plan revision in a direct Verify attempt
- **WHEN** a Repair call in a direct Verify attempt reports blocked with a plan revision and the handoff has an automatic revision left
- **THEN** Loop records the automatic revision and the attempt stops with no owner decision, since that attempt has no Revise or Review call
- **AND** the same settled completion rules apply as for an accepted revision with a lost reply
- **AND** the successor starts with Revise for that revision, with the recorded proposed revision delivered to Revise as its finding, followed by independent Review, Apply and Verify

#### Scenario: Automatic decisions are not owner answers
- **WHEN** Loop records an automatic revision
- **THEN** Loop creates no simulated answer and keeps the revision separate from genuine answers throughout direct Verify comparisons and worker assignments
- **AND** Loop still delivers the revision's finding to Revise through a field separate from the owner answers
- **AND** a rerouted attempt whose final Verify fails live still qualifies for direct Verify

#### Scenario: A within-scope revision is cleared
- **WHEN** Review clears the revised plan as within-scope
- **THEN** the implementer revisits the affected completed tasks under the revised plan before Verify checks the result
- **AND** Apply receives that instruction whether the attempt began with or without an owner answer, in the same attempt as the revision or after resume

#### Scenario: Prose mentions a revision
- **WHEN** a result mentions a plan revision only in prose
- **THEN** the text triggers no automatic revision

#### Scenario: Checker rounds across attempts
- **WHEN** a revision reroutes work or continues in a successor
- **THEN** each checker keeps its progress and limit of eight rounds across the transition
- **AND** ordinary resume starts fresh checker rounds, direct Verify retains progress and neither replenishes the handoff's revision allowance

### Requirement: Review classifies plan revisions against the approved scope
Review of a plan revised after an earlier Review SHALL classify the revision as within-scope or beyond-scope, with a reason. Scope SHALL be the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers. Loop SHALL require a human decision quoting Review's reason for any revision beyond existing authority.

#### Scenario: The revision stays within scope
- **WHEN** Review clears a revised plan and the revision keeps the approved proposal's Why and What Changes, its named acceptance criteria and its write scope, and contradicts no recorded owner answer
- **THEN** its verdict reports the revision as within-scope, with a reason
- **AND** Apply can proceed under the existing clearance rules

#### Scenario: The revision goes beyond scope
- **WHEN** the revision changes a named acceptance criterion, adds or drops a requirement the approved proposal covers, widens what workers may change beyond the change's scope, or contradicts a recorded owner answer
- **THEN** Review reports the revision as beyond-scope, with a reason
- **AND** for a revision requiring new authority, Loop records an owner decision under a new ID quoting the reason and the proposed revision, and Apply waits for the answer and a fresh independent Review
- **AND** after the owner answers an automatic revision's decision, the owning parent continues with Revise so it receives the answer before that Review

#### Scenario: Review rules an owner-answered revision beyond scope
- **WHEN** Review clears a plan revised under the recorded answer for this same revision and reports it beyond the original scope
- **THEN** Loop treats the recorded owner answer as the authority, records the revision as reviewed and raises no new decision
- **AND** the verdict's reason is retained in the evidence

#### Scenario: Review cannot tell
- **WHEN** the approved plan and the recorded owner answers do not settle whether the revision is within scope
- **THEN** Review reports the revision as beyond-scope and states what is unclear

#### Scenario: A Review after a revision omits the classification
- **WHEN** a Review verdict for a revised plan reports clean without a scope classification
- **THEN** Loop treats the verdict as invalid and the reviewer can correct it before Apply becomes eligible

#### Scenario: A criterion disappears from the current plan
- **WHEN** a revision removes an acceptance criterion visible only in the original approved material
- **THEN** independent Review can read the original approved proposal and acceptance material alongside the revised plan, outstanding findings and genuine answers, including after continuation
- **AND** Review judges the change directly without a code-generated catalogue of criteria or relying on a digest to establish scope
- **AND** an answer for a different revision cannot grant new authority

### Requirement: Completion-driven revision recovery

When an accepted automatic Apply or Repair revision cannot continue because its reply was lost or direct Verify cannot run Revise, Loop SHALL reuse settled completion from the owning parent or server coordinator to start one full workflow at Revise. Replays and overlapping triggers SHALL produce at most one successor per completed run. Discretionary choices SHALL return to the owning parent.

#### Scenario: An accepted revision loses its stock response
- **WHEN** Apply records a revision within the automatic limit, its final stock response is lost, and the owning parent receives completion or the coordinator observes the completed run
- **THEN** after confirming settlement Loop sends the saved revision to one Revise worker, then an independent Review worker
- **AND** a within-scope revision returns to Apply and independent Verify, reaches one verified native archive and releases the checkout without a human message or approval

#### Scenario: Notices overlap or the submission acknowledgement is lost
- **WHEN** early, simultaneous or repeated notices identify the same completed run, including after the parent's first submission loses its acknowledgement
- **THEN** the outstanding reservation is reused and can bind only to matching stock evidence, with no second dispatch and no advancement of an unrelated or later run

#### Scenario: BB archives the writer in error after it records the revision
- **WHEN** stock reports a failed Apply call and BB archives its worker in error after Loop saved the accepted revision
- **THEN** Loop can use the matching accepted result, terminal failed turn and complete settlement evidence to advance
- **AND** an unresolved foreground operation, outstanding task, pending interaction or unverified process keeps the checkout held

#### Scenario: The revision would drop an acceptance criterion
- **WHEN** independent Review judges an automatic revision beyond the agreed scope
- **THEN** Loop records one unanswered decision and no implementation proceeds
- **AND** one owner answer permits Revise and fresh independent Review before Apply continues, even when the completion is replayed

#### Scenario: Writers cannot yet be proven settled
- **WHEN** a completion arrives before settlement or a required observation is unavailable
- **THEN** the checkout stays held and no successor starts until settlement is proven
- **AND** if bounded observation ends with the blocker still present, the blocker appears in status, and the parent reports the affected run and blocker for inspection whenever it next acts

#### Scenario: The owner stops the run
- **WHEN** the owner has stopped an attempt or stock has cancelled it
- **THEN** its completion cannot start a successor automatically

#### Scenario: The coordinator advances without a parent completion
- **WHEN** an accepted revision's run has completed, writers are proven settled and no parent has handled the completion, including after sleep or restart
- **THEN** the server coordinator advances the saved revision with the same transition, keyed by the completed run, and records at most one successor
- **AND** a parent completion that arrives later recognizes the saved successor and starts nothing more
- **AND** a settlement blocker found during background observation leaves the claims held and is shown in status by its live settlement inspection with no parent report required

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** Loop accepts a verdict in the revision workflow
- **THEN** the worker returns the full workflow receipt and typed routing fields for the exact acceptance
- **AND** all checks from a clean Verify reach archive and existing blocked, retry and Archive observation rules apply

#### Scenario: A worker must return only the issued receipt
- **WHEN** a completed call supplies a copied verdict or omits or alters required receipt data
- **THEN** the result grants no clearance

#### Scenario: A full workflow hands off to single-phase recovery
- **WHEN** an accepted revision would previously have required single-phase recovery
- **THEN** a capable run continues internally or an eligible settled completion starts one full run at Revise without per-phase runs

#### Scenario: Clearance for a revision and its retry
- **WHEN** a revision continues within a run or after settlement
- **THEN** Loop preserves the saved proposal, outstanding findings, repair history and checker progress
- **AND** an absent or invalid required predecessor, receipt or routing field grants no clearance, including on retry
- **AND** a failed call with a genuinely lost response still requires the existing exact saved acceptance and settlement proof


### Requirement: Receipt-only result transport

For Review, Revise, Apply including Repair, and Verify, a stock result SHALL clear a successor only as the receipt Loop issued for the exact saved acceptance. Loop SHALL use its saved verdict, never a copy from stock, and SHALL NOT compare, normalise or accept a copied verdict.

#### Scenario: A copied verdict refuses

- **WHEN** a worker returns a full verdict to stock instead of Loop's receipt, even one identical to Loop's record
- **THEN** clearance refuses with the existing evidence-mismatch error and no write, archive or release follows

#### Scenario: Full runs route on the committed verdict
- **WHEN** Loop accepts a Review, Revise, Apply including Repair, or Verify result on a newly submitted full workflow
- **THEN** Loop validates and saves the full structured verdict once before issuing a compact receipt bound to its version, handoff, attempt, run, phase, call, worker, checked workspace fingerprint, verdict and routing decisions
- **AND** the worker returns only that receipt, verdict kind and essential typed routing fields to stock, without evidence, findings, checks or scope prose
- **AND** decisions about the next phase, retry, revision or checker progress use structured facts, never parsing, comparing or regenerating evidence prose

#### Scenario: A receipt or routing field does not match
- **WHEN** a result is missing, altered, substituted from another acceptance, replayed against a different identity, or accompanied by missing, extra or changed routing fields
- **THEN** Loop refuses successor clearance on that result, including after reload and a retry of the refused clearance
- **AND** neither a full verdict nor checker correction can replace the missing proof, and no such result enables a write, archive or release

#### Scenario: A worker fails before it can return a receipt refusal

- **GIVEN** a full receipt run where a successor fails before returning its refused clearance to stock
- **WHEN** its retry requests clearance
- **THEN** Loop SHALL check the actual predecessor's identity, entire receipt and routing fields against the durable acceptance again, including after reload
- **AND** a missing or mismatched proof leaves the handoff and grants unchanged and cannot authorize a write, Verify, Archive or release
- **AND** a valid predecessor allows the ordinary settled retry, preserving the existing rules for a first call without a predecessor and for a result already accepted before its return was lost

#### Scenario: Required history is missing before a receipt grant

- **GIVEN** a receipt run whose current attempt has an accepted predecessor required for clearance
- **WHEN** the worker or a replacement requests clearance and the required call or result is missing at the initial or final live check, or the required evidence for the clearance response cannot be prepared
- **THEN** Loop SHALL refuse before recording authority and leave the handoff, clearance, automatic steps and writer grants unchanged
- **AND** a failed worker cannot turn an incomplete history into proof of a first call
- **AND** valid first calls, existing clearances, settled retries after an accepted result with a lost return and direct Verify keep their existing evidence and settlement rules

### Requirement: Automatic retry of a failed worker call
For a failed or refused Review, Revise, Apply, Repair or Verify call, Loop SHALL allow one fresh retry of that step per round after writer settlement, unless a pinned recovery policy defers it for a classified infrastructure failure. A retry following a saved revision or an accepted result SHALL receive no further write clearance for that result. A failed retry SHALL stop the attempt. Archive and reconcile Inspect SHALL have no automatic retry.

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

### Requirement: Owner closeout card

Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held. Loop SHALL hide the card when the thread owns none.

#### Scenario: An owner decision is pending

- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as waiting for an owner decision and shows the decision's question

#### Scenario: Hold reasons follow a fixed precedence

- **GIVEN** an open handoff matches more than one hold reason
- **WHEN** the card lists it
- **THEN** it shows the first reason that applies, in this order:
  1. a pending owner decision;
  2. archive confirmed while the checkout is still held for writer settlement;
  3. inspection required, with the first recorded difference;
  4. an archive hold;
  5. a submission not yet proven bound to a stock run;
  6. stopped by the owner;
  7. the checkout held for delivery

#### Scenario: An automatic plan revision is not shown as an owner decision

- **GIVEN** an open handoff has an automatic plan revision, recorded as progress separately from owner decisions, and no owner decision
- **WHEN** the card lists that handoff
- **THEN** it does not show the handoff as waiting for an owner decision

#### Scenario: A preparation holds the checkout

- **GIVEN** the parent owns an active preparation that is neither released nor promoted to a handoff
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as held for plan preparation

#### Scenario: Nothing is open

- **GIVEN** every handoff the parent owns is closed, including archived, owner-resolved, owner-closed and stale-released handoffs, and it owns no active preparation
- **WHEN** the parent thread's composer is shown
- **THEN** Loop shows no card

#### Scenario: Recovery continues without a parent turn
- **WHEN** a saved recovery state changes
- **THEN** the owner's read-only card refreshes and shows waiting, scheduled recovery, owner intervention or quarantine with the cause, checkpoint and next check or action when available
- **AND** this detail appears under the card's single hold reason and never adds or reorders a reason, so each handoff still shows the first reason in the fixed precedence that applies to its saved fields
- **AND** the card requires no stock or host call, omits raw errors and secrets, and the detail vanishes on closure
- **AND** a quarantine with restored proof stays shown as quarantined with its explicit resume action until that resume commits

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume or an eligible automatic recovery to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

#### Scenario: An interrupted Verify qualifies for direct entry

- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock attempt ended in a failed live Verify before Loop accepted a verdict for that call
- **AND** stock's preceding successful live Apply matches Loop's accepted `done` by attempt, call, worker, exact result under its submitted protocol (including the authenticated receipt where issued), and full snapshot fingerprint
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
- **AND** checkpoint revalidation applies only to that first clearance; calls after that clearance has been granted (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks, which require exact receipt and routing validation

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
- **AND** a repair block that requests a plan revision stops a direct Verify attempt, which has no Revise or Review calls, even when Loop recorded it as an automatic revision; Loop records no owner decision, and one settled successor starts at Revise for that revision, followed by independent Review, Apply and Verify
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

#### Scenario: The initial direct Verify call fails before clearance

- **GIVEN** a direct Verify attempt using full-run receipts whose initial worker failed before Loop granted clearance, including after a checkpoint refusal
- **WHEN** a replacement requests the first clearance for that attempt
- **THEN** Loop SHALL revalidate the complete entry checkpoint, including predecessor settlement, the prior Apply under its submitted protocol, inputs, identity and owner answers
- **AND** a missing or conflicting proof keeps the claims held and grants no clearance, while a valid entry still requires the failed worker to settle
- **AND** after the first grant the existing later retry, repair and re-verification rules apply

### Requirement: Recovery from an evidence-mismatch block

A handoff blocked at Archive by a stock/recorded verdict mismatch SHALL recover through ordinary resume, which starts a fresh attempt whose first clearance has no predecessor to compare and whose settlement proof does not compare stock and recorded results. `--verify-only` remains available only where its exact Apply checkpoint qualifies; otherwise ordinary resume is the documented path.

#### Scenario: Ordinary resume unsticks a bricked handoff

- **GIVEN** a handoff whose latest recorded verdict is frozen behind unrecorded later calls
- **WHEN** the owning parent runs ordinary resume after full settlement
- **THEN** a fresh attempt replays the phases under its own submitted protocol with exact receipt validation and the run can reach Archive without data migration
