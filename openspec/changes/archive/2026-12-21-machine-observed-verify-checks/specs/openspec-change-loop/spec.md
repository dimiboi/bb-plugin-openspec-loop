# Spec Delta

## ADDED Requirements

### Requirement: Declared final checks pinned at start

Each implementation checkout SHALL declare its final checks in a Loop-owned file at the checkout root. Each entry has a unique ID, a nonblank command and a positive timeout. Start SHALL read, validate and pin the list on the handoff, and every attempt of that handoff SHALL use the pinned list.

#### Scenario: The checkout declares its final checks

- **WHEN** the owner starts a change in a checkout whose checks file lists valid entries
- **THEN** Loop pins the list on the handoff with each check's ID, command and timeout
- **AND** every later attempt of that handoff, including resume and direct Verify, uses the pinned list

#### Scenario: The checkout has no usable declaration

- **WHEN** the checks file is missing, unreadable or not valid JSON, its list is empty, an entry has a blank command or a timeout that is not a positive integer, or two entries share an ID
- **THEN** start refuses, names the problem and explains how to declare checks
- **AND** Loop creates no reservation, claim or stock submission

#### Scenario: A delivery edits the checks file

- **WHEN** Apply or Repair edits the checks file, for example to add a new test suite
- **THEN** the current handoff keeps the list pinned at its start, and the edit is not a finding in itself
- **AND** the edited list applies from the next handoff started in that checkout

### Requirement: Loop runs the final checks at Verify clearance

At Verify begin, Loop SHALL run every pinned check on the current candidate before it grants clearance. It SHALL record each run's check ID, command, exit code or timeout, duration, output tail and the workspace fingerprint before and after it, stop every process the check started, and give the verifier the recorded runs.

#### Scenario: Verify begins on a candidate with no recorded runs

- **WHEN** a Verify worker requests clearance and the current attempt has no recorded runs for the candidate's fingerprint
- **THEN** after the existing clearance gates pass, Loop starts the pinned checks in the background, one at a time in the pinned checkout
- **AND** begin returns pending with the progress of the checks, and the worker waits read-only and requests clearance again
- **AND** when every pinned check has a recorded run, clearance returns the runs to the verifier with the rest of its evidence

#### Scenario: A check exceeds its timeout

- **WHEN** a check is still running when its declared timeout expires
- **THEN** Loop stops the check and every process it started, and records the run as timed out with its duration and output tail

#### Scenario: A check finishes

- **WHEN** a check exits, passing or failing
- **THEN** Loop stops any process the check started that is still running before it records the run or starts the next check
- **AND** a process that escaped the check is still found by the existing detached-process settlement

#### Scenario: The handoff stops while checks run

- **WHEN** the owner stops the handoff, or Loop is about to release its checkout claim, while a check is running
- **THEN** Loop stops every check process of that handoff and confirms they exited before it releases the checkout
- **AND** if Loop cannot confirm they exited, it keeps the checkout held and reports the unsettled check

#### Scenario: Verify requests clearance again on the same candidate

- **WHEN** a Verify retry, replacement or re-verification in the same attempt requests clearance on a fingerprint that already has recorded runs
- **THEN** Loop reuses the recorded runs and does not run any check again, whether the runs passed or failed

#### Scenario: A later attempt verifies the same candidate

- **WHEN** an owner-started resume or direct Verify opens a new attempt on a fingerprint with runs recorded in an earlier attempt
- **THEN** Loop runs the pinned checks again for the new attempt

#### Scenario: The host loses a running check

- **WHEN** the host restarts or loses its background job before every pinned check has a recorded run
- **THEN** the next clearance request starts the missing runs, because no result was ever recorded for them

#### Scenario: Loop restarts while checks run

- **WHEN** Loop reloads a handoff whose Verify clearance is waiting for check runs
- **THEN** the recorded runs survive the reload and the next clearance request continues from them

### Requirement: Failed final checks are Verify findings

Loop SHALL treat a failed run of a pinned check on the verified candidate as a located Verify finding. A run fails when the check exits nonzero, times out, or the workspace fingerprint after it differs from the one before. Loop SHALL NOT rerun a failed check automatically.

#### Scenario: A check exits nonzero

- **WHEN** a Verify worker submits a non-blocked result and a recorded run on the verified fingerprint has a nonzero exit or timed out
- **THEN** Loop records the result as findings, adding one finding per failed run that names the check and command, gives the exit code or timeout with the output tail, and expects the check to exit zero
- **AND** the result takes the existing repair route, and a fresh Verify on the repaired candidate runs the checks again

#### Scenario: A check changes the checkout

- **WHEN** the fingerprint after a run differs from the fingerprint before it
- **THEN** Loop records a finding that names the check and expects it to leave the pinned checkout unchanged
- **AND** the changed candidate cannot be reported clean, because the existing freshness checks refuse a result on changed inputs

#### Scenario: A flaky check fails

- **WHEN** a check fails on a candidate where it passed before, without a related code change
- **THEN** the failure takes the repair route like any other finding, and Loop adds no retry

### Requirement: Clean Verify requires recorded passing runs

Loop SHALL accept a clean Verify only when every pinned check has a recorded passing run on the verified fingerprint, SHALL keep those runs with the accepted clean Verify, and SHALL authorize Archive only on them, in whichever attempt Archive runs. The verdict's free-text checks SHALL remain notes and SHALL NOT stand in for a recorded run.

#### Scenario: A verifier claims checks passed without a recorded run

- **WHEN** a verifier submits clean with free-text checks that claim the final checks passed, and a pinned check has no recorded passing run on the verified fingerprint
- **THEN** Loop refuses the result and records no clean Verify, and the handoff cannot reach Archive

#### Scenario: Runs were recorded on a different fingerprint

- **WHEN** the only passing runs for a pinned check were recorded on a fingerprint other than the verified one
- **THEN** Loop treats the check as having no passing run and refuses the clean Verify or the Archive

#### Scenario: Archive continues in a new attempt

- **WHEN** a clean Verify is accepted, the run ends, and the completion-driven continuation reaches Archive in a new attempt
- **THEN** Archive uses the passing runs kept with that Verify and does not require runs recorded in the new attempt

#### Scenario: Every pinned check passed on the verified candidate

- **WHEN** a verifier submits clean and every pinned check has a passing run on the verified fingerprint
- **THEN** Loop accepts the clean Verify, records the runs in the archive intent, and native archive can proceed once its other gates pass
- **AND** the confirmed outcome reports each run's check ID, command, exit code and duration

#### Scenario: A clean verdict has no free-text checks

- **WHEN** a verifier submits clean with zero findings and an empty checks list, and every pinned check has a passing run on the verified fingerprint
- **THEN** Loop accepts the clean Verify, and Archive can proceed once its other gates pass

#### Scenario: The archive intent lacks passing runs

- **WHEN** Archive is requested, or a recorded intent is reconciled, and the intent lacks a passing run of a pinned check on the verified fingerprint
- **THEN** Loop withholds or refuses to confirm Archive, names the missing check, and issues no archive write

## MODIFIED Requirements

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct workflow calls in the pinned workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings, both at submission and when a saved verdict is consumed. Its free-text checks are optional notes and SHALL NOT affect acceptance or routing. Loop SHALL run and record all declared final checks before the verifier assesses the candidate.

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
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with zero findings can advance once the freshness checks and recorded check runs pass

#### Scenario: The project declares test prerequisites
- **WHEN** Apply, Repair, or Verify prepares to run repository tests in a project that declares a runtime pin or dependency prerequisites
- **THEN** its assignment directs the worker to select and verify the declared runtime when pinned and check that required dependencies are usable in the actual test environment before testing

#### Scenario: A focused check can expose a defect before the matrix
- **WHEN** Apply, Repair, or Verify is preparing an expensive test matrix and a relevant lower-cost check can expose a candidate defect
- **THEN** its assignment directs the worker to run the focused check first

#### Scenario: Verify reproduces a defect before final checks finish
- **WHEN** Verify reproduces a defect in the current candidate that prevents acceptance
- **THEN** the verifier promptly submits located evidence and the expected correction as findings once its commands settle, without starting remaining expensive checks of its own on that candidate
- **AND** the result takes the existing repair route and a fresh independent Verify checks the repaired candidate

#### Scenario: A test prerequisite prevents verification
- **WHEN** an unmet test prerequisite prevents Verify from establishing that the candidate is acceptable or reproducing a candidate defect
- **THEN** the verifier reports a blocked result identifying the prerequisite and the affected checks

#### Scenario: The final candidate is ready for its agreed checks
- **WHEN** Verify clearance is granted on the current candidate
- **THEN** the verifier receives Loop's recorded runs of every declared final check on that candidate and judges the candidate's intent and quality with them
- **AND** its assignment does not direct it to run or report the declared final checks, and its own focused checks remain notes

#### Scenario: A check depends on the canonical specs that archive changes
- **WHEN** Apply or Repair runs a check whose result depends on the canonical specs, such as documentation coverage of spec requirements
- **THEN** its assignment directs the worker to also run that check on a scratch copy where the change is archived, outside the pinned checkout and planning root
- **AND** a failure there is reported like any other failing check, so the candidate does not pass checks that fail once the change is archived
- **AND** a repository with such a check declares a final check whose command archives a scratch copy itself, so Verify relies on a recorded run instead of a verifier's claim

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

- **WHEN** the recorded intent lacks required verification evidence, a passing recorded run of every pinned check on the verified fingerprint, baseline inventory or expected inventory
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
