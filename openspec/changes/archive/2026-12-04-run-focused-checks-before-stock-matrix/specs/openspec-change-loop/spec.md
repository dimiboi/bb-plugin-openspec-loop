# Spec Delta

## MODIFIED Requirements

### Requirement: Independent plan review
The loop SHALL give the plan author and read-only reviewer distinct workflow calls in the pinned workspace. Review SHALL accept a clean verdict only with zero findings, including when consuming a saved result. The reviewer SHALL independently assess the complete plan against the agreed brief and applicable canonical requirements and scenarios.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports actionable findings against the current artifacts
- **THEN** a revision call receives each finding with its location, evidence and expected correction, and a fresh independent Review reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer explicitly clears that version

#### Scenario: Propose is interrupted after creating the change
- **WHEN** a stopped or interrupted Propose attempt has created the change directory and the loop can verify that the directory belongs to that attempt
- **THEN** the next authorized proposal call completes the remaining planning artifacts from the existing work before Review

#### Scenario: Ownership of an existing proposal is uncertain
- **WHEN** the loop cannot verify that an existing change directory belongs to the interrupted proposal attempt
- **THEN** the loop pauses and asks the owner to resolve the discrepancy before editing the directory

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply begins, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding

- **WHEN** the reviewer submits a clean verdict with a finding, or the coordinator encounters that combination in an unconsumed saved Review result after restart
- **THEN** Apply remains ineligible and the reviewer can correct the result for the current inputs
- **AND** a clean Review with zero findings can clear the plan without a verification check list

#### Scenario: A modified requirement omits a retained scenario

- **WHEN** a MODIFIED block omits a scenario from the matching canonical requirement that the plan intends to retain, even when strict change validation passes
- **THEN** Review identifies the delta path, requirement and missing scenario, and returns the plan for revision before Apply
- **AND** the next Review compares the complete revised block against the canonical requirement and assesses the full plan again

#### Scenario: Review receives current native clearance evidence
- **WHEN** Loop provides the current Review call with its native assessment at clearance
- **THEN** the reviewer uses that assessment for strict validation and isolated native archive and addresses any clearance findings while independently reviewing the full plan
- **AND** the reviewer performs any agreed additional check whose expected result the clearance assessment does not establish
- **AND** Loop rechecks input freshness and repeats its native assessment when recording a non-blocked Review result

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
- **THEN** the loop returns material scope changes to the owner and reopens plan review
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
