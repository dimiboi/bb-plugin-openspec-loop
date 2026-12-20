# Spec Delta

## ADDED Requirements

### Requirement: Receipt-only result transport

For Review, Revise, Apply including Repair, and Verify, a stock result SHALL clear a successor only as the receipt or acknowledgement Loop issued for the exact saved acceptance. Loop SHALL use its saved verdict, never a copy from stock, and SHALL NOT compare, normalise or accept a copied verdict.

#### Scenario: A copied verdict refuses

- **WHEN** a worker returns a full verdict to stock instead of Loop's receipt or acknowledgement, even one identical to Loop's record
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
- **WHEN** an Apply or Repair worker forwards Loop's issued blocked receipt and routing fields, or on a single-phase run its issued acknowledgement, and that verdict is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision that Loop recorded as an owner decision, or it is the block of a retry call)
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
An automatic plan revision is pre-answered by Loop, so it is not an outstanding owner decision.
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** Revise and a fresh independent Review have handled that revision's ID and Review cleared it
- **THEN** Apply's begin and opened clearance, and Apply's retryability, treat that decision as resolved even though its ID is not among the attempt's recorded owner answers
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
- **THEN** a fresh attempt replays the phases under its own submitted protocol with exact receipt or acknowledgement validation and the run can reach Archive without data migration

### Requirement: Completion-driven revision recovery

After accepting an automatic Apply revision, Loop SHALL let the owning parent or the server coordinator advance the bound stock run using its saved decision once writers settle. Each subsequent revision phase SHALL have its own stock run. Replays and overlapping triggers SHALL produce at most one successor per run.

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

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** a new single-phase Review, Revise, Apply or Verify worker submits a verdict and Loop accepts it
- **THEN** the worker may return Loop's compact acknowledgement to stock and the coordinator resolves it to the full saved verdict for that exact handoff, run, attempt, phase, call and worker
- **AND** an acknowledgement without a matching committed result grants no clearance, a copied full verdict grants no clearance, and all checks from a clean Verify reach archive
- **AND** blocked workers without a saved result, retry limits and Archive observations retain their existing handling

#### Scenario: A worker must return only the issued receipt
- **WHEN** Loop accepts a result on an acknowledgement-based step, including an accepted retryable block
- **THEN** the stock result requires one opaque receipt encoding the bound acceptance and retry decision; an omitted or altered receipt cannot advance the handoff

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

#### Scenario: A full workflow hands off to single-phase recovery
- **WHEN** a full receipt-based run records an automatic revision during repair and Loop advances it after settlement
- **THEN** Loop carries the saved revision, outstanding findings, repair history and checker progress into the existing single-phase protocol
- **AND** a completed call with an invalid receipt cannot authorize the transition, while a failed call with a genuinely lost response still requires the existing exact saved acceptance and settlement proof

## REMOVED Requirements

### Requirement: Canonical verdict equivalence
**Reason**: It compared a worker's copied verdict with Loop's record, which made routing depend on whether a model reproduced its own text. Its receipt scenarios move to the added "Receipt-only result transport" requirement.
**Migration**: None. Workers relay Loop's receipt or acknowledgement.

### Requirement: Abbreviation equivalence for checks and scope reason
**Reason**: It defined which differences between two model-written copies of a verdict count as benign. Results no longer travel as copies, so there is nothing to compare.
**Migration**: None. Workers relay Loop's receipt or acknowledgement, and Loop uses its saved verdict.

### Requirement: Loop annotations are never invented
**Reason**: It guarded copied verdicts against invented `reroute` and `retryable` fields. Receipt and acknowledgement runs take these fields only from Loop's saved acceptance.
**Migration**: None. Receipt validation already refuses changed or extra routing fields.
