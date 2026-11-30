# Spec Delta

## ADDED Requirements

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action. The existing native authorization, settlement and closeout proof requirements SHALL govern execution and reporting.

#### Scenario: Fresh Archive clearance

- **WHEN** the current live Archive worker receives clearance and the handoff has no recorded archive intent
- **THEN** its sole next action is `run-helper`, with instructions to run the installed Loop skill's `archive.mjs` in the foreground with the current handoff and attempt as its two arguments
- **AND** the helper must obtain native authorization against current verified inputs before any live native archive

#### Scenario: Fresh worker calls observe too early

- **WHEN** the same cleared Archive worker calls `observe` before an intent exists
- **THEN** Loop returns the same `run-helper` action and explains that observation requires a recorded intent
- **AND** this response makes zero writes, preserves clearance and lets that worker continue in the same call
- **AND** when the worker follows the correction on eligible inputs and observes the settled matching result, it reports a confirmed archive after exactly one live native archive invocation

#### Scenario: Archive intent already exists

- **WHEN** an Archive worker receives begin clearance with a recorded intent, including on an authorized recovery attempt
- **THEN** its sole next action is `observe`, and the worker issues zero additional native archive invocations
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition

- **WHEN** settled observation returns a confirmed archive or an inspection report
- **THEN** the worker submits the confirmed archive path and recorded checks as `done`, or the inspection evidence as `blocked`, directly to stock Workflows without a Loop phase `result` call
- **AND** inspection retains the existing unresolved hold and performs zero native archive writes
