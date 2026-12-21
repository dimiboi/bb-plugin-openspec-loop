# Spec Delta

## MODIFIED Requirements

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings, both at submission and when a saved verdict is consumed. Verify SHALL run and report all agreed final checks on the final candidate before reporting clean. Its free-text checks are notes that Loop SHALL NOT parse or require.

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

- **WHEN** the verifier reports clean with a finding
- **THEN** the loop explains the invalid result and the verifier can correct it before Archive becomes eligible

#### Scenario: An invalid saved Verify verdict survives restart

- **WHEN** the coordinator recovers a pending clean Verify result with findings
- **THEN** the loop withholds Archive and returns the verdict to the verifier for correction
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with zero findings can advance once the freshness checks pass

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
- **THEN** its assignment directs the verifier to run all agreed final checks on that candidate, even if an earlier worker ran them, and to report them in its checks before reporting clean
- **AND** Loop runs no check of its own, and accepts a clean result with zero findings whatever its checks say, including an empty list

#### Scenario: A check depends on the canonical specs that archive changes
- **WHEN** a repository has a check whose result depends on the canonical specs that archive changes, such as documentation coverage of spec requirements
- **THEN** no Apply, Repair or Verify assignment carries a direction specific to that check, such as running it on an archived scratch copy
- **AND** the repository's own agreed checks and contributor guidance cover it, and Verify runs it like any other agreed final check

### Requirement: Main-spec proof across host RPC

Loop SHALL digest ordered path, mode and content values with Verify's encoding regardless of object key order across host RPC or persistence. For fresh and recorded intents, confirmation SHALL require native archive proof and verification evidence from a fresh disk observation after the invocation and all potentially writing activity settle. Release SHALL require full settlement, including any reporting operation that overlapped confirmation. Use the shared proof for both.

#### Scenario: Fresh closeout with a populated canonical tree

- **WHEN** a verified change archives against a populated canonical spec tree, the invocation and earlier writers settle, and a fresh observation matches the recorded archive and expected spec result after the intent crosses host RPC
- **THEN** Loop immediately records a confirmed archive with its checks after exactly one live native archive invocation, then releases the physical main-spec root hold when writer settlement is proven

#### Scenario: A predecessor can still change a matching result

- **GIVEN** the native invocation has settled and a diagnostic read appears to match the verified result while a predecessor command is live or remains uncertain under the shared settlement proof
- **WHEN** archive proof is requested
- **THEN** Loop withholds confirmation, retains the checkout and archive hold, and identifies the earlier execution blocker
- **WHEN** that command changes a verified file and then settles
- **THEN** a fresh disk observation detects the mismatch, preserves the inspection and both claims, and issues zero additional native archive invocations

#### Scenario: An Archive call keeps its child across foreground activity

- **GIVEN** a diagnostic read appears to match and the observed Archive call and child stay the same
- **WHEN** a corrective turn can replace the observing turn, or a foreground command remains live or uncertain even after stock accepts the worker's result
- **THEN** Loop uses no matching diagnostic as confirmation, reports the settlement blocker and retains the checkout and archive hold
- **AND** after full settlement the owning parent's status can confirm from a fresh matching read or report a new discrepancy, with zero repeat Archive invocations

#### Scenario: A recorded intent survives loss of the native response

- **WHEN** the response is lost after the move, prior work has settled, and an already-recorded populated intent with reordered entry keys describes the verified baseline and matching result on disk
- **THEN** recovery confirms the same archive and releases the physical root hold after writer settlement, with exactly one live native archive invocation across the original attempt and recovery
- **AND** repeated observation of that outcome issues zero further archive writes

#### Scenario: Required closeout proof is absent

- **WHEN** the recorded intent lacks required verification evidence, baseline inventory or expected inventory
- **THEN** Loop reports which proof is missing, retains the root hold and issues zero repeat writes

#### Scenario: Recorded baseline disagrees with Verify

- **WHEN** the required proof exists and the recorded baseline inventory produces a digest different from the verified main-spec digest
- **THEN** Loop reports a baseline mismatch with the expected Verify digest and the observed digest of the recorded inventory, retains the root hold and issues zero repeat writes

#### Scenario: A newly generated spec has the known Purpose-spacing variation

- **GIVEN** the expected post-archive inventory contains a regular canonical `spec.md` that was absent from the verified baseline
- **AND** the file has the expected mode and contains a unique top-level `## Purpose` heading immediately followed by its first top-level paragraph, with zero or one empty LF line in between
- **WHEN** the fresh observation's raw digest differs, but toggling that one empty line in memory gives the exact recorded expected digest
- **THEN** Loop treats that file as matching for post-archive confirmation after all other archive proof and settlement checks pass
- **AND** Loop leaves the observed file on disk and uses its raw bytes for observation consistency and release evidence

#### Scenario: An open recorded inspection is rechecked

- **WHEN** owner status rechecks an open archive intent and the fresh settled observation now satisfies all archive proof under that rule
- **THEN** Loop confirms the archive and releases the checkout and spec-root holds subject to the existing release proof
- **AND** it makes zero additional native archive invocations and zero writes to the archived artifacts or canonical specs

#### Scenario: A canonical file differs from the expected archive result

- **WHEN** content differs from the expected post-archive inventory outside the proven Purpose-spacing variation, or a file's mode differs, including a mode-only change with identical bytes
- **THEN** Loop reports the affected spec path and the differing values, retains the physical root hold and issues zero repeat writes

## REMOVED Requirements

### Requirement: Declared final checks pinned at start

**Reason**: Requiring every checkout to declare its final checks made start refuse repositories without setup, to guard against a risk no delivery had shown.

**Migration**: None. Starting no longer needs `openspec-loop.json`; a leftover file is ignored and can be deleted. Handoffs started by earlier versions are abandoned.

### Requirement: Loop runs the final checks at Verify clearance

**Reason**: Loop no longer executes repository commands at Verify. The independent verifier runs the agreed final checks.

**Migration**: None. Starting no longer needs `openspec-loop.json`; a leftover file is ignored and can be deleted. Handoffs started by earlier versions are abandoned.

### Requirement: Failed final checks are Verify findings

**Reason**: With no Loop-run checks there are no recorded runs to turn into findings. A failing check the verifier runs is reported as a finding by the verifier.

**Migration**: None. Starting no longer needs `openspec-loop.json`; a leftover file is ignored and can be deleted. Handoffs started by earlier versions are abandoned.

### Requirement: Clean Verify requires recorded passing runs

**Reason**: A clean Verify again needs zero findings, and Archive relies on the accepted Verify, freshness and native archive proof without recorded runs.

**Migration**: None. Starting no longer needs `openspec-loop.json`; a leftover file is ignored and can be deleted. Handoffs started by earlier versions are abandoned.
