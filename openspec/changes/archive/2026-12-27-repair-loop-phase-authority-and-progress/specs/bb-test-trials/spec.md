# BB test trials specification delta

## MODIFIED Requirements

### Requirement: Opt-in live completion probe

A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real Loop phase workers. A positive result SHALL require that BB woke the original parent after its first turn ended, and that the parent used the exact completion to dispatch the next authorized phase without a nudge.

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first phase finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent exact-ID advance and dispatch, distinct child identities, actual model selections and the observable result of both steps

#### Scenario: Continuation cannot be established
- **WHEN** the first step finishes but continuation needs a nudge, the event order cannot be established, or a run limit is reached
- **THEN** the report identifies the missing evidence or intervention and the probe cannot pass

#### Scenario: Requested model unavailable
- **WHEN** the disposable environment cannot authenticate or resolve a selected provider, model and reasoning level
- **THEN** the trial reports the affected selection as blocked and dispatches no substitute model

#### Scenario: An intervention or access failure lacks structured attribution
- **WHEN** a trial assesses completion delivery, an additional input, an interaction, or a provider access failure
- **THEN** it uses structured origin, actor or error facts correlated to the relevant request, turn or interaction
- **AND** a live notice requires a structured link from the exact completion send to the accepted BB request, and plugin origin, event order and an advance command cannot substitute for that link
- **AND** a provider access refusal requires the ordered request, turn start, acceptance, structured error and failed completion for the same execution
- **AND** message text cannot exempt an input, establish actor identity or turn an unknown failure into a provider access failure
- **AND** missing or ambiguous attribution is reported as unknown and cannot establish unattended continuation or a model-specific access refusal
- **AND** the persisted summary contains only safe classifications, counts and role aliases, with raw events, private identifiers and diagnostics excluded

#### Scenario: An exact parent advance lacks successful command evidence
- **WHEN** a native revision or brief-delivery trial assesses the owner's advance or Archive confirmation
- **THEN** it requires a completed command for the exact run with an explicit zero exit code and no error
- **AND** owner Archive confirmation also requires the matching confirmation and release receipt
