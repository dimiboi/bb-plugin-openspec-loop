# Spec Delta

## MODIFIED Requirements

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the implementation repair call and then to a fresh verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Every Apply or Repair prompt SHALL direct the worker to preserve reviewed artifacts except for checking off existing tasks, record notes and checks in its result, and seek an owner decision before revising the plan.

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
- **THEN** the implementer reports the required decision before editing the plan and the coordinator obtains the owner's decision and independent review of any revised plan

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to report a blocked result with the proposed revision for the owner before editing if the work requires a plan change

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and owner-decision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair prompt delivers the outstanding findings with the same editing, reporting and owner-decision instructions as initial Apply
