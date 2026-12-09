# Spec Delta

## ADDED Requirements

### Requirement: Automatic plan revision within the approved scope
When the planning content or relevant main specs differ from the reviewed plan, or Apply reports blocked with a proposed plan revision, Loop SHALL route the change to Revise and a fresh independent Review without recording an owner decision, whoever made the change. Loop SHALL allow at most two automatic plan revisions per handoff.

#### Scenario: Apply proposes a plan revision
- **WHEN** Apply or Repair reports blocked with plan revision and a proposed revision, and the handoff has an automatic revision left
- **THEN** Loop records no owner decision and Revise receives the proposed revision as a finding with the approved plan, the brief and recorded owner answers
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
- **AND** status gives an ordinary resume as the recovery action, and the parent reports the stop as needing only that resume, with no decision to answer
- **AND** the next ordinary resume selects entry `revise` for that revision, with the recorded proposed revision delivered to Revise as its finding, followed by independent Review, Apply and Verify

#### Scenario: Automatic decisions are not owner answers
- **WHEN** Loop records an automatic revision
- **THEN** workers do not receive it in their owner answers, and direct Verify's owner-answer comparisons ignore it
- **AND** Loop still delivers the revision's finding to Revise through a field separate from the owner answers
- **AND** a rerouted attempt whose final Verify fails live still qualifies for direct Verify

#### Scenario: A within-scope revision is cleared
- **WHEN** Review clears the revised plan as within-scope
- **THEN** the implementer revisits the affected completed tasks under the revised plan before Verify checks the result
- **AND** Apply receives that instruction whether the attempt began with or without an owner answer, in the same attempt as the revision or after resume

### Requirement: Review classifies plan revisions against the approved scope
Review of a plan revised after an earlier Review SHALL classify the revision as within-scope or beyond-scope, with a reason. Scope SHALL be the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers, narrowed by any explicit constraint in the brief. Loop SHALL treat a beyond-scope revision that was made automatically as an owner decision that quotes Review's reason.

#### Scenario: The revision stays within scope
- **WHEN** Review clears a revised plan and the revision keeps the approved proposal's Why and What Changes, its named acceptance criteria and its write scope, and contradicts no recorded owner answer or explicit constraint in the brief
- **THEN** its verdict reports the revision as within-scope, with a reason
- **AND** Apply can proceed under the existing clearance rules

#### Scenario: The revision goes beyond scope
- **WHEN** the revision changes a named acceptance criterion, adds or drops a requirement the approved proposal covers, widens what workers may change beyond the change's scope, or contradicts a recorded owner answer
- **THEN** Review reports the revision as beyond-scope, with a reason
- **AND** for an automatic revision, Loop records an owner decision under a new ID quoting the reason and the proposed revision, and Apply waits for the answer and a fresh independent Review
- **AND** after the owner answers an automatic revision's decision, resume selects entry `revise` so Revise receives the answer before that Review

#### Scenario: The revision breaks an explicit constraint in the brief
- **WHEN** the brief states an explicit constraint, such as leaving the CLI unchanged, and the revision would break it, even though the approved proposal does not mention the constraint
- **THEN** Review reports the revision as beyond-scope and quotes the constraint, since an explicit constraint is a stated limit on what may change or how

#### Scenario: The brief only instructs delivery of the plan
- **WHEN** the brief only instructs delivery of the plan, such as implementing the change as written and carrying it through archive
- **THEN** the brief imposes no constraint, however the instruction is worded, and Review judges the revision against the approved proposal and recorded owner answers alone

#### Scenario: Review rules an owner-answered revision beyond scope
- **WHEN** Review clears a plan revised after an owner-answered revision decision and reports it beyond-scope
- **THEN** Loop treats the recorded owner answer as the authority, records the revision as reviewed and raises no new decision
- **AND** the verdict's reason is retained in the evidence

#### Scenario: Review cannot tell
- **WHEN** the approved plan, the recorded owner answers and the brief's explicit constraints do not settle whether the revision is within scope
- **THEN** Review reports the revision as beyond-scope and states what is unclear

#### Scenario: A Review after a revision omits the classification
- **WHEN** a Review verdict for a revised plan reports clean without a scope classification
- **THEN** Loop treats the verdict as invalid and the reviewer can correct it before Apply becomes eligible

## MODIFIED Requirements

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings and at least one check containing a non-whitespace character, both at submission and when a saved verdict is consumed. Verify SHALL run and record all agreed final checks before reporting clean.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement
- **THEN** a repair call receives the finding and an independent verifier checks the resulting work before Archive can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its verdict is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** a requirement, design decision, or task meaning changes after Apply starts, even if the affected tasks are already checked
- **THEN** the loop reopens plan review through Revise and a fresh independent Review, and brings the change to the owner only when Review finds it beyond-scope or the automatic revision limit is reached
- **AND** the implementer revisits the affected completed tasks under the revised and independently cleared plan before the verifier checks the result

#### Scenario: Verify submits an invalid clean verdict

- **WHEN** the verifier reports clean with a finding, an empty checks list, or only whitespace in the checks
- **THEN** the loop explains the invalid result and the verifier can correct it before Archive becomes eligible

#### Scenario: An invalid saved Verify verdict survives restart

- **WHEN** the coordinator recovers a pending clean Verify result with findings or without a nonblank check
- **THEN** the loop withholds Archive and returns the verdict to the verifier for correction
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with a nonblank check can advance once the freshness checks pass

#### Scenario: The project declares test prerequisites
- **WHEN** Apply, Repair, or Verify prepares to run repository tests in a project that declares a runtime pin or dependency prerequisites
- **THEN** its assignment directs the worker to select and verify the declared runtime when pinned and check that required dependencies are usable in the actual test environment before testing

#### Scenario: A focused check can expose a defect before the matrix
- **WHEN** Apply, Repair, or Verify is preparing an expensive test matrix and a relevant lower-cost check can expose a candidate defect
- **THEN** its assignment directs the worker to run the focused check first

#### Scenario: Verify reproduces a defect before final checks finish
- **WHEN** Verify reproduces a defect in the current candidate that prevents acceptance
- **THEN** the verifier promptly submits located evidence and the expected correction as findings once its commands settle, without starting remaining expensive checks on that candidate
- **AND** the result takes the existing repair route and a fresh independent Verify checks the repaired candidate

#### Scenario: A test prerequisite prevents verification
- **WHEN** an unmet test prerequisite prevents Verify from establishing that the candidate is acceptable or reproducing a candidate defect
- **THEN** the verifier reports a blocked result identifying the prerequisite and the affected checks

#### Scenario: The final candidate is ready for its agreed checks
- **WHEN** Verify finds the current candidate eligible for final validation
- **THEN** the verifier runs all agreed final checks on that candidate and records their results before reporting clean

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
- **WHEN** an Apply or Repair worker forwards Loop's accepted blocked verdict verbatim as its stock result and that verdict is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision that Loop recorded as an owner decision, or it is the block of a retry call)
- **THEN** the workflow stops at that call and dispatches no subsequent Verify for that attempt
- **AND** a plan-revision block that Loop recorded as an automatic revision does not stop the workflow in an attempt that can run Revise and Review: the workflow reroutes through Revise, independent Review, Apply and Verify in the same attempt, and only a revision past the automatic limit or ruled beyond-scope stops it
- **AND** a first retryable block instead proceeds to the one fresh retry of that step and dispatches no Verify before it

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict and a Verify worker requests clearance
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

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the implementation repair call and then to a fresh verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Every Apply or Repair prompt SHALL direct the worker to preserve reviewed artifacts except for checking off existing tasks, record notes and checks in its result, and request a plan revision through a blocked result before editing the plan.

#### Scenario: All tracked tasks are complete when Verify finds defects

- **WHEN** Verify reports in-scope defects with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the independent verifier receives the findings to recheck

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds a remaining or new defect
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Archive becomes eligible only after the verifier independently reports a clean result for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer reports a blocked result requesting the plan revision before editing the plan, and the coordinator routes it to the owner because a changed acceptance criterion is beyond-scope, then obtains independent review of the revised plan

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to report a blocked result with the proposed revision before editing if the work requires a plan change, for Loop to route

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and plan-revision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair prompt delivers the outstanding findings with the same editing, reporting and plan-revision instructions as initial Apply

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
- **AND** a repair block that requests a plan revision stops a direct Verify attempt, which has no Revise or Review calls, even when Loop recorded it as an automatic revision; Loop records no owner decision, and the next ordinary resume routes the revision through entry `revise` with no owner decision, then Review, Apply and Verify
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the supported historical entry modes and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof
