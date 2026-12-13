# Spec Delta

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
- **WHEN** an Apply or Repair worker forwards Loop's accepted blocked verdict as its stock result in a canonically equivalent form and that verdict is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision that Loop recorded as an owner decision, or it is the block of a retry call)
- **THEN** the workflow stops at that call and dispatches no subsequent Verify for that attempt
- **AND** a plan-revision block that Loop recorded as an automatic revision does not stop the workflow in an attempt that can run Revise and Review: the workflow reroutes through Revise, independent Review, Apply and Verify in the same attempt, and only a revision past the automatic limit or ruled beyond-scope stops it
- **AND** a first retryable block instead proceeds to the one fresh retry of that step and dispatches no Verify before it

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict in kind, findings, or evidence and a Verify worker requests clearance
- **THEN** Loop rejects that clearance on the conflicting evidence
- **AND** a stock copy that differs from the accepted verdict only in benign forwarding drift as defined by the canonical equivalence requirement is not a conflict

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

## ADDED Requirements

### Requirement: Canonical verdict equivalence

A stock phase result SHALL count as Loop's recorded verdict when kind, findings and scope match exactly and evidence matches exactly after stripping Loop's fingerprint prefix from either side, only where that exact prefix is present. Any other difference in these fields refuses clearance and names the differing field.

#### Scenario: Evidence forwarded without its prefix clears

- **WHEN** a worker returns its original submission instead of Loop's accepted copy, so stock evidence lacks the fingerprint prefix Loop recorded
- **THEN** the next phase's clearance succeeds

#### Scenario: Changed verdict still refuses

- **WHEN** a stock result differs from Loop's record in kind, findings, evidence wording, or scope
- **THEN** clearance refuses and names the differing field

### Requirement: Abbreviation equivalence for checks and scope reason

A stock `checks` list SHALL count as Loop's recorded list when it has the same length and each stock string is nonblank and contained in the recorded string at the same index. A stock `scopeReason` SHALL count when its presence matches the recorded one and the stock string is contained in the recorded string.

#### Scenario: Benign forwarding drift clears

- **WHEN** a worker returns Loop's accepted verdict with an abbreviated check string or trimmed scope reason
- **THEN** the next phase's clearance succeeds and Loop's own record remains authoritative for Archive

#### Scenario: Rewritten checks still refuse

- **WHEN** a stock check is blank, reordered, dropped, added, or substituted with unrelated text
- **THEN** clearance refuses and names the differing check

### Requirement: Loop annotations are never invented

A worker SHALL NOT add `reroute` on an Apply result or `retryable` on any result that Loop did not record; a worker MAY omit a Loop-recorded annotation. `reroute` outside Apply is inert and ignored, so an invented `reroute` on a non-Apply result clears. An invented `reroute` on an Apply result or an invented `retryable` refuses clearance and names the annotation field.

#### Scenario: Invented annotation refuses

- **WHEN** a worker's stock result adds `reroute` on an Apply result or adds `retryable` that Loop did not record
- **THEN** clearance refuses and names the annotation field

#### Scenario: Invented reroute outside Apply clears

- **WHEN** a worker's stock result adds `reroute` on a non-Apply result
- **THEN** the next phase's clearance succeeds and the invented `reroute` is ignored

#### Scenario: Omitted annotation clears

- **WHEN** a worker returns its original submission without a Loop-recorded `retryable` or `reroute`
- **THEN** the next phase's clearance succeeds

### Requirement: Worker stops on refused clearance

A worker whose `begin` clearance is refused SHALL stop without editing any file and return blocked with the exact refusal error. Stock Workflows does not enforce this; the instruction is prompt-level and the next clearance still refuses unrecorded work.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the worker edits nothing, returns blocked quoting the refusal, and the run stops at Archive at the latest

### Requirement: Recovery from an evidence-mismatch block

A handoff blocked at Archive by a stock/recorded verdict mismatch SHALL recover through ordinary resume, which starts a fresh attempt whose first clearance has no predecessor to compare and whose settlement proof does not compare stock and recorded results. `--verify-only` remains available only where its exact Apply checkpoint qualifies; otherwise ordinary resume is the documented path.

#### Scenario: Ordinary resume unsticks a bricked handoff

- **GIVEN** a handoff whose latest recorded verdict is frozen behind unrecorded later calls
- **WHEN** the owning parent runs ordinary resume after full settlement
- **THEN** a fresh attempt replays the phases under canonical equivalence and the run can reach Archive without data migration
