# Spec Delta

## MODIFIED Requirements

### Requirement: Independent plan review
The loop SHALL give the plan reviser and the read-only reviewer distinct workflow calls in the pinned workspace. Review SHALL accept `next` only with zero findings and `iterate` only with one or more findings, including when consuming a saved result. The reviewer SHALL independently assess the complete plan against applicable canonical requirements and scenarios and for consistency among its own artifacts. Loop SHALL provide the canonical requirements and the proposed change as Review evidence.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports findings against the current artifacts with destination `iterate`
- **THEN** a revision call receives each finding with its location, evidence and expected correction, and a fresh independent Review reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer returns `next` with zero findings for that version

#### Scenario: First Review of a handed-off plan
- **WHEN** the first Review assesses a handed-off plan
- **THEN** the reviewer measures the proposal, design, spec deltas and tasks against applicable canonical requirements and scenarios and against each other
- **AND** for a prepared handoff the reviewer also checks the plan against the original agreed outcome, constraints and acceptance criteria supplied at clearance, with any authorized amendments
- **AND** a directly started plan without a promoted preparation is reviewable using its admitted artifacts, applicable canonical requirements and any recorded owner answers

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply begins, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding
- **WHEN** the reviewer returns `next` with a finding, or `iterate` with no findings
- **THEN** Loop returns the validation error to the same worker before accepting any result, and Apply remains ineligible
- **WHEN** Loop encounters that combination in a saved Review result
- **THEN** Loop refuses to consume it, reports it to the parent and keeps Apply ineligible
- **AND** a Review `next` with zero findings can clear the plan without a verification check list

#### Scenario: A modified requirement omits a retained scenario
- **WHEN** a MODIFIED block omits a scenario from the matching canonical requirement that the plan intends to retain, even when strict change validation passes
- **THEN** Review identifies the delta path, requirement and missing scenario, and returns `iterate` with the plan finding before Apply
- **AND** the next Review compares the complete revised block against the canonical requirement and assesses the full plan again
- **AND** Loop provides the canonical and proposed requirements for that judgment without inferring the meaning of scenario headings

#### Scenario: Review receives current native clearance evidence
- **WHEN** Loop provides the current Review call with its native assessment at clearance
- **THEN** the reviewer uses that assessment for strict validation and isolated native archive and addresses any clearance findings while independently reviewing the full plan
- **AND** the reviewer performs any agreed additional check whose expected result the clearance assessment does not establish
- **AND** Loop rechecks input freshness and repeats its native assessment when recording a non-escalated Review result
- **AND** a failed native prerequisite remains a separate blocker even when Review returned `next` with zero findings

#### Scenario: Native reassessment fails after a clean Review
- **GIVEN** Review submits a valid `next` result with zero findings on current inputs
- **WHEN** Loop's native reassessment at result recording fails
- **THEN** Loop saves the Review result and its evidence unchanged with zero reviewer findings and records the native failure separately
- **AND** the native failure keeps Apply ineligible and does not create a model finding or automatic revision

#### Scenario: A clean Review identifies a revision that needs new authority
- **WHEN** Review finds a revised plan requires new authority and returns `escalate` with its reason
- **THEN** Loop preserves the reason verbatim and keeps Apply ineligible until the parent/owner resolves the decision and a fresh independent Review returns `next` for the plan

#### Scenario: An authorized change removes a criterion
- **WHEN** a proposed change removes a canonical criterion with authority under the approved scope
- **THEN** Review uses the canonical requirement, proposed change and relevant scope evidence to judge the removal
- **AND** a missing heading alone does not force revision, and strict validation and isolated archive checks still apply

#### Scenario: The prepared plan omits an agreed criterion
- **WHEN** the current plan omits an applicable criterion from the prepared brief and the omission can be repaired within the owner's authority
- **THEN** Review returns a located finding before Apply and identifies what the plan must cover
- **AND** Revise receives the finding and original brief, and a fresh independent Review checks the revised plan against the applicable scope evidence

#### Scenario: An owner amends a different prepared criterion
- **GIVEN** a prepared handoff with an omitted criterion and a different criterion that the owner subsequently amends through an authorized scope answer
- **WHEN** the handoff is reloaded and an explicit settled resume delivers the answer to Revise, followed by a fresh independent Review
- **THEN** both workers receive the unchanged original brief and the authorized answers in their recorded order
- **AND** the later authorized direction governs the amended criterion, and the omitted criterion remains in scope
- **AND** the reviewer judges whether the full plan reflects both criteria and escalates if the revision needs further authority

#### Scenario: An assignment guides reporting about prepared scope
- **WHEN** Loop assigns Review or Revise for a prepared handoff
- **THEN** the assignment instructs the worker to cite affected artifact locations and paraphrase the applicable scope in its results, decision requests and diagnostics
- **AND** the assignment instructs the worker to omit the raw brief and verbatim excerpts from result text, including findings, and from decision evidence and diagnostics
- **AND** Loop validates the existing result schema and preserves accepted worker text as submitted

### Requirement: Ownership during brief preparation
The system SHALL durably reserve the owning parent, pinned host, implementation checkout and named change before a delivery parent writes planning files. A preparation SHALL confer planning authority only. It SHALL be distinct from an admitted workflow and SHALL respect active checkout, change and native archive claims.

#### Scenario: Concurrent parents prepare or start
- **WHEN** overlapping parents attempt to prepare or start conflicting work
- **THEN** only the winning owner can proceed and the other receives the conflict before planning writes or worker submission
- **AND** an archive reservation and conflicting preparation cannot both succeed on the same physical planning root

#### Scenario: The same parent resumes preparation
- **WHEN** the same parent returns with the same brief after an interruption
- **THEN** Loop returns the same preparation for its pinned change and allows the parent to finish missing artifacts
- **AND** a conflicting brief, changed pinned directory identity or foreign owner cannot take over that preparation

#### Scenario: Preparation is promoted
- **WHEN** the owning parent starts the prepared change
- **THEN** Loop requires complete native plan admission and atomically promotes the preparation into the ordinary delivery handoff
- **AND** promotion preserves the exact original brief under the preparation ID, which becomes the handoff ID
- **AND** failed admission preserves the preparation and performs zero submissions
- **AND** repeated or concurrent starts return the same reservation and run ID with at most one independent Review submission

#### Scenario: The owner abandons preparation
- **WHEN** its owner releases an unpromoted preparation
- **THEN** Loop releases its reservation without removing plan files or dispatching a worker
- **AND** a release cannot close an admitted delivery handoff

#### Scenario: The preparation receipt is owner-scoped
- **WHEN** the parent prepares work or requests the preparation receipt before promotion
- **THEN** the owning parent can read the original brief in that receipt and another thread cannot read it through preparation status
- **WHEN** the owning parent looks up that ID after promotion
- **THEN** it receives the ordinary handoff report and Loop adds no brief content from the preparation to that report

### Requirement: Accepted evidence across phase runs
Loop SHALL keep the latest accepted outcome of each phase across all phase runs of a handoff and give that record to every later phase worker call. Each entry SHALL identify its phase, run, attempt, call, worker and whether the inputs it was accepted on still match the current inputs.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without serializing workspace or skill metadata, rechecks, prior evidence, the prepared brief or owner answers
- **AND** successful begin supplies the workspace, selected skills, rechecks, prior outcomes and genuine owner answers once for the call, preserving the order of actual owner answers

#### Scenario: A later phase run follows an Apply acceptance
- **GIVEN** an earlier phase run's accepted Apply outcome records checks that passed
- **WHEN** a later Verify or successor run requests clearance
- **THEN** the call receives that outcome with its phase, run, attempt, call and input match
- **AND** the call does not treat the absence of that evidence from planning artifacts as missing evidence

#### Scenario: Loop restarts between phase runs
- **WHEN** Loop reloads a pending handoff
- **THEN** the accepted evidence record is intact and the next worker receives it

#### Scenario: A continuation needs earlier calls
- **WHEN** Loop reconstructs a decision, repair, resume or continuation after later calls have replaced the latest result
- **THEN** Loop supplies the relevant saved outcomes, including destination, reasons, findings and checks, with the original call identities and input matches
- **AND** only a saved acceptance matching the exact call supplies accepted evidence
- **AND** status distinguishes the execution outcome from the full accepted phase result

#### Scenario: The prepared brief is clearance evidence
- **WHEN** the exact live Review or Revise worker for a prepared handoff receives successful begin clearance
- **THEN** it receives the exact original brief from the promoted preparation, including after reload
- **AND** recorded owner answers for that attempt remain separate and ordered, so the latest authorized direction on a criterion governs
- **WHEN** attachment is pending, the caller is refused, the assignment is for another phase, or the handoff has no promoted preparation
- **THEN** Loop supplies no original brief from the preparation in the phase response
- **WHEN** Loop builds worker launch arguments, delivery reports, diagnostics or forwarded phase evidence
- **THEN** Loop adds no brief content from the preparation
- **AND** saved worker results and authorized owner answers retain their existing transport
