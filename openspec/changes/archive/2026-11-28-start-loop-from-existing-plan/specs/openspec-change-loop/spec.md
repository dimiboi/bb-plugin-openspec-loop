# Spec Delta

## Purpose

OpenSpec Loop lets a change owner delegate an agreed change through independent review, implementation, verification, and archive in BB.

## ADDED Requirements

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand a named active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** the parent returns a run ID and independent Review is the first worker assignment
- **AND** the assignment identifies the selected artifacts and carries the owner's original instruction, including constraints, as the brief

#### Scenario: Provider has all workflows except Propose
- **WHEN** the provider offers Update Change, Apply, Verify, Sync Specs and Archive but lacks Propose
- **THEN** an eligible existing plan can enter Review, and ordinary start reports the missing Propose workflow

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks

#### Scenario: Ordinary start encounters a plan
- **WHEN** ordinary start encounters an existing change directory without a matching open run
- **THEN** it rejects the request without implicitly taking ownership of that plan

### Requirement: Ownership and review of a handed-off plan

Loop SHALL bind first Review clearance to the plan and canonical main-spec baseline used for strict validation, including across peer Sync waits and resume. Loop SHALL apply the existing exclusivity and review freshness rules before allowing Apply. For an external plan, the first Revise SHALL create the designated Loop author. For an ordinary start, the Propose child SHALL remain the designated author.

#### Scenario: Duplicate or conflicting intake
- **WHEN** the same parent repeats the same instruction and options for its open run, concurrently or after Revise has changed the artifacts
- **THEN** it gets the same run ID and at most one first Review assignment
- **AND** a conflicting request or a competing parent claiming the checkout or change cannot displace the owning run

#### Scenario: Handoff mismatch before first Review dispatch
- **WHEN** Loop detects a mismatch with the accepted handoff before sending the first Review assignment
- **THEN** Loop pauses with the reason and withholds the assignment

#### Scenario: Handoff mismatch after dispatch
- **WHEN** the first reviewer receives the assignment and requests clearance before reading the plan, and the live inputs no longer match the handoff
- **THEN** Loop denies clearance and pauses with the reason, and the reviewer leaves the plan unread

#### Scenario: Review requests edits to an externally authored plan
- **WHEN** the independent reviewer reports actionable findings
- **THEN** the designated Loop author revises the existing artifacts and the same reviewer assesses the revision
- **AND** subsequent rounds reuse both children, and first Apply requires a clean review with tracking still eligible

#### Scenario: A prior review becomes stale
- **WHEN** the plan or other reviewed inputs change after a clean Review and before the first Apply receives write clearance
- **THEN** the changed inputs require fresh independent Review before implementation edits can begin

#### Scenario: Restart after accepting the handoff
- **WHEN** BB restarts after the handoff is recorded but before the first Review settles
- **THEN** Loop reconciles the existing run and its Review assignment using the recorded handoff, preserving the plan and any existing worker
