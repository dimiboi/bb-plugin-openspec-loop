# Spec Delta

## ADDED Requirements

### Requirement: OpenSpec skill selection by worker phase

The loop SHALL invoke the installed OpenSpec skill for the assigned phase with the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment assigned by the coordinator.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** the coordinator spawns a child or sends a new assignment to an existing child
- **THEN** the child receives the skill selection and named change specified below
- **AND** each new round carries the findings, decisions and authorized work relevant to its phase

| Phase | Skill |
| --- | --- |
| Propose | `/openspec-propose` |
| Revise | `/openspec-update-change` |
| Apply | `/openspec-apply-change` |
| Verify | `/openspec-verify-change` |
| Sync | `/openspec-sync-specs` |
| Archive | `/openspec-archive-change` |

#### Scenario: Plan review or re-review is due

- **WHEN** an author submits a proposed or revised plan
- **THEN** the independent reviewer receives the brief and a read-only plan review assignment and returns findings or clearance for that version

#### Scenario: A skill is unavailable

- **WHEN** the selected worker environment cannot invoke the required skill
- **THEN** the loop identifies the phase and missing skill before that worker makes changes

#### Scenario: A retry or reload occurs during closeout

- **WHEN** a Sync or Archive assignment is retried or recovered
- **THEN** the coordinator reconciles the original attempt and grants only outstanding work to the cleared worker
- **AND** Sync uses the authorized pending deltas and Archive credits a confirmed move once, including when the earlier response was lost

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the original implementer and then to the original verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Apply may update existing task checkboxes to record completion.

#### Scenario: All tracked tasks are complete when Verify finds defects

- **WHEN** Verify reports in-scope defects with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the original verifier receives the findings to recheck

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds a remaining or new defect
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Sync becomes eligible only after the verifier independently reports a clean result for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer reports the required decision before editing the plan and the coordinator obtains the owner's decision and independent review of any revised plan
