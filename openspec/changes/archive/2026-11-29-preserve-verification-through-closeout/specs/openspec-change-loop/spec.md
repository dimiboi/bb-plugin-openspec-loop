# Spec Delta

## MODIFIED Requirements

### Requirement: Independent plan review
The loop SHALL give the plan author and read-only reviewer distinct child threads in the parent's workspace and reuse each across revision rounds. Review SHALL accept a clean verdict only with zero findings, including when consuming a saved result.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports actionable findings against the current artifacts
- **THEN** the original author receives the findings and the original reviewer reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer explicitly clears that version

#### Scenario: Propose is interrupted after creating the change
- **WHEN** a stopped or interrupted Propose attempt has created the change directory and the loop can verify that the directory belongs to that attempt
- **THEN** the original author completes the remaining planning artifacts from the existing work before Review

#### Scenario: Ownership of an existing proposal is uncertain
- **WHEN** the loop cannot verify that an existing change directory belongs to the interrupted proposal attempt
- **THEN** the loop pauses and asks the owner to resolve the discrepancy before editing the directory

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply receives writer clearance, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding

- **WHEN** the reviewer submits a clean verdict with a finding, or the coordinator encounters that combination in an unconsumed saved Review result after restart
- **THEN** Apply remains ineligible and the reviewer can correct the result for the current inputs
- **AND** a clean Review with zero findings can clear the plan without a verification check list

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct child threads in the parent's workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings and at least one check containing a non-whitespace character, both at submission and when a saved verdict is consumed.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement
- **THEN** the original implementer receives the finding and the original verifier checks the resulting work before sync can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its verdict is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** a requirement, design decision, or task meaning changes after Apply starts, even if the affected tasks are already checked
- **THEN** the loop returns material scope changes to the owner and reopens plan review
- **AND** the implementer revisits the affected completed tasks under the revised and independently cleared plan before the verifier checks the result

#### Scenario: Verify submits an invalid clean verdict

- **WHEN** the verifier reports clean with a finding, an empty checks list, or only whitespace in the checks
- **THEN** the loop explains the invalid result and the verifier can correct it before Sync becomes eligible

#### Scenario: An invalid saved Verify verdict survives restart

- **WHEN** the coordinator recovers a pending clean Verify result with findings or without a nonblank check
- **THEN** the loop withholds Sync and returns the verdict to the verifier for correction
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with a nonblank check can advance once the freshness checks pass

### Requirement: Verified sync and archive
The loop SHALL complete only after it confirms the named archive and rechecks that the implementation and main specs still match the verification and Sync evidence. The original instruction authorizes ordinary sync and archive within scope. Verify SHALL bind the named change’s staged entries in a separate Git planning store through delivery. Immediately before recording completion and releasing claims, the loop SHALL reconfirm the move for every supported evidence version.

#### Scenario: Sync then archive
- **WHEN** the verified change has complete tasks and applicable deltas
- **THEN** the implementer syncs them, confirms their effects while the change is active, and archives once
- **AND** the parent receives the archive path, verification evidence, main-spec outcome, and Git status, including any uncommitted work

#### Scenario: The plugin reloads before the final report reaches the parent
- **WHEN** completion is recorded and the plugin reloads before final report delivery, including while the report is queued behind an active parent turn
- **THEN** the loop recovers the saved report and reconciles its original delivery in the parent thread
- **AND** an already queued or delivered report is reused and its status remains inspectable

#### Scenario: Already synced or no delta
- **WHEN** all expected delta effects already exist or OpenSpec recognizes an explicit spec omission with no delta files
- **THEN** closeout records that evidence and proceeds to archive without requesting a routine confirmation

#### Scenario: The archive destination is occupied before Sync
- **WHEN** the host-resolved archive destination already exists before Sync
- **THEN** the loop reports the collision and performs no main-spec writes

#### Scenario: Sync is interrupted across multiple capabilities
- **WHEN** a Sync attempt writes only some of its expected capability updates before interruption
- **THEN** recovery verifies complete effects and unrelated content against the original baseline and continues only unapplied, unchanged capabilities
- **AND** an unexpected file state blocks further writes until reconciled

#### Scenario: Main specs change after Sync
- **WHEN** main specs change between the recorded Sync result and Archive, including in a separate store
- **THEN** the loop blocks Archive until the changes have been reconciled against the current verification and Sync evidence

#### Scenario: Delivery evidence drifts after the archive move
- **WHEN** the archive is confirmed but the implementation or main specs have changed before completion, including during lost-response recovery
- **THEN** the parent receives the archive path and the evidence discrepancy
- **AND** the loop leaves the archive in place and keeps delivery pending reconciliation

#### Scenario: Archive cannot safely complete
- **WHEN** a delta set is unresolved, required tracking inputs are unavailable, work is incomplete, or a conflicting archive destination remains
- **THEN** the loop reports the discrepancy and keeps the active change available for correction

#### Scenario: Delivery ends at archive
- **WHEN** the owner authorized the ordinary run through archive
- **THEN** the loop leaves Git commits, pushes, merges, and BB child-thread archival to separate instructions

#### Scenario: Only the staged tasks change before Sync

- **GIVEN** Verify cleared a change in a separate Git planning store
- **WHEN** the staged copy of its `tasks.md` changes before Sync while its working copy stays byte-identical
- **THEN** the coordinator requires fresh Verify before Sync can proceed

#### Scenario: A staged-only edit occurs after a worker receives clearance

- **WHEN** staged entries for the verified change drift after Sync write or Archive launch clearance and before the worker executes the granted command
- **THEN** the stale Sync command leaves the main spec untouched and the stale Archive launcher starts zero OpenSpec archive processes

#### Scenario: Staged plan evidence changes after the move

- **WHEN** the move is confirmed and staged entries for this change differ from Verify in the separate store at delivery
- **THEN** the parent receives the archive path and index discrepancy, the claims remain held, and completion stays pending

#### Scenario: An independently claimed sibling stages its own plan

- **WHEN** a peer stages a change under its own claimed directory in the same store while this change's verified inputs remain stable
- **THEN** this change's Verify receipt remains valid through Sync, Archive and final delivery under the existing shared-store coordination rules

#### Scenario: Move evidence changes during final validation

- **WHEN** the active path reappears, even as an empty directory, or the recorded archive no longer matches the verified artifacts after initial move confirmation and during final validation
- **THEN** the final check detects the discrepancy under every supported evidence version
- **AND** the loop retains the recorded archive path and claims, reports the discrepancy to the parent, and withholds completion and further archive moves

#### Scenario: Delivery resumes from an older receipt

- **WHEN** an interrupted closeout uses an older evidence format
- **THEN** the existing rules for fresh Verify, safe Sync recovery, historical proof and post-move reconciliation apply to its original receipts
- **AND** delivery can complete once when those rules pass and the final check confirms the active path is absent and the same archive matches the verified artifacts
