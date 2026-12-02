# Spec Delta

## MODIFIED Requirements

### Requirement: Worker thread titles at creation

When creating a worker, Loop SHALL set its title to the assigned one-word action followed by a colon, one ASCII space and the run’s exact change name. The display label SHALL apply only at creation and SHALL preserve the worker’s phase and existing role identifiers.

#### Scenario: New workers for a named change

- **WHEN** a new plan for `return-after-workflow-handoff` passes its first Review and Verify and proceeds to native archive
- **THEN** the worker titles appear in dispatch order
  1. `Propose: return-after-workflow-handoff`
  2. `Review: return-after-workflow-handoff`
  3. `Apply: return-after-workflow-handoff`
  4. `Verify: return-after-workflow-handoff`
  5. `Archive: return-after-workflow-handoff`

#### Scenario: Reuse a worker created under the previous format

- **WHEN** a resumed workflow reuses a cached reviewer call titled `OpenSpec reviewer · add-search`
- **THEN** history retains that exact title and the next live Review worker is titled `Review: add-search`

#### Scenario: Review and revise a validated existing plan

- **WHEN** a validated existing plan for `return-after-workflow-handoff` enters the loop
- **THEN** its first worker is titled `Review: return-after-workflow-handoff`
- **WHEN** that Review returns actionable findings
- **THEN** the revision worker is titled `Revise: return-after-workflow-handoff` and the independent reviewer that follows is titled `Review: return-after-workflow-handoff`

#### Scenario: Repair a verification finding

- **WHEN** an Apply assignment receives outstanding Verify findings for `return-after-workflow-handoff`, either directly from Verify or carried into a resumed run
- **THEN** its worker is titled `Repair: return-after-workflow-handoff`
- **AND** the independent recheck is titled `Verify: return-after-workflow-handoff` and a subsequent fresh archive assignment is titled `Archive: return-after-workflow-handoff`

#### Scenario: Inspect an earlier archive attempt

- **WHEN** the workflow dispatches an Archive worker specifically to observe an earlier attempt for `return-after-workflow-handoff`
- **THEN** its title is `Inspect: return-after-workflow-handoff` and the assignment performs zero new native archive invocations
- **WHEN** the owner resumes a bound handoff with a recorded archive intent and Loop reconciles through owner status
- **THEN** no new worker appears
- **AND** `Confirmed archive` and `Owner inspection` remain outcomes of closeout
