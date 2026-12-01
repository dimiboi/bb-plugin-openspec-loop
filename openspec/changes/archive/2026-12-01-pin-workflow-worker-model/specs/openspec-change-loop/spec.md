# Spec Delta

## MODIFIED Requirements

### Requirement: Stock workflow execution

Loop SHALL submit a named change to stock BB Workflows in the origin environment. Each call SHALL receive its phase, change, brief, pinned paths, applicable decisions and prior findings. Workers SHALL operate with normal plugin context and inherited permissions. The current workflow SHALL explicitly select Codex `gpt-6.2-sol` with `medium` reasoning for every live worker.

#### Scenario: Workflows is available

- **WHEN** the parent hands off an eligible change
- **THEN** the parent receives an inspectable workflow run ID and progress, and the first assignment is Propose or Review according to the intake mode

#### Scenario: Workflows is unavailable

- **WHEN** the stock workflow entry point cannot validate or start the supplied source
- **THEN** the parent receives the failure before any phase edits the workspace

#### Scenario: Concurrent preparation and a lost launch acknowledgement

- **WHEN** two parent invocations prepare the same handoff and the stock launch acknowledgement to the winning invocation is lost
- **THEN** only that invocation submits to Workflows, and the duplicate inspects the pending handoff
- **AND** the first worker waits for the unique matching stock run to be bound and for its own BB thread to match that run's live call before editing
- **AND** missing or conflicting proof leaves the handoff pending with zero further submissions

#### Scenario: A parent uses a different model or provider

- **WHEN** an eligible parent hands off a change using a different provider, model, or reasoning level
- **THEN** live Propose, Review, Revise, Apply, Verify, and Archive calls all use the pinned Codex selection, including repair and retry calls
- **AND** the parent keeps its own selection and BB applies the inherited effective permission policy to workers
- **AND** Loop prepares phase skills from sources available to Codex workers

#### Scenario: The selected model is unavailable

- **WHEN** the host catalog rejects the pinned provider, model, or reasoning level during workflow validation
- **THEN** the parent receives the reason and Loop reserves no new submission and dispatches no worker
- **WHEN** the catalog changes after validation and rejects the selection at dispatch
- **THEN** stock Workflows records the rejected phase and selection error on the failed run in stock history
- **AND** stock Workflows creates no call record or worker for the rejected dispatch

#### Scenario: An owner resumes a handoff submitted before the change

- **WHEN** an owner explicitly resumes a settled handoff that used inherited worker selection
- **THEN** each live call in the resumed run uses the pinned Codex selection and stock preserves the earlier history
- **AND** Loop prepares the Codex skill selections before reserving an attempt that can run skill-backed phases
- **AND** a resume devoted to observing an existing archive intent requires no phase skill selection and preserves all existing closeout proof requirements
