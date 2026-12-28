# Spec Delta

## MODIFIED Requirements

### Requirement: Opt-in live completion probe

A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real Loop phase workers. A positive result SHALL require that BB woke the original parent after its first turn ended, and that the parent used the exact completion to dispatch the next authorized phase without a nudge.

The probe SHALL launch the parent only after separate project saves for Review and Apply succeed.

#### Scenario: Both worker preferences are saved
- **GIVEN** preflight succeeds and the disposable fixture is ready
- **WHEN** the probe configures the project
- **THEN** it saves the selected provider, model and reasoning level once for Review and then once for Apply
- **AND** other phase preferences and all-project settings remain unchanged
- **AND** when the remaining setup succeeds, the probe launches the parent once after both saves succeed

#### Scenario: A preference save fails
- **WHEN** the Review or Apply save fails
- **THEN** the probe makes no further preference writes and launches no parent or substitute
- **AND** the report identifies `configure-loop` as the last operation and records an inconclusive outcome without raw diagnostics or private identifiers
- **AND** the runner performs ordinary teardown, including when the Review save already succeeded

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first phase finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent exact-ID advance and dispatch, distinct child identities, actual model selections and the observable result of both steps
- **AND** dispatch counts inside the exact advance only within the paired command start and completion for the same item on the same parent turn. Dispatch after that command completes does not count even if the turn is still active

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
- **AND** the failed completion is unique for that turn and agrees with any saved execution outcome required for attribution. A contradictory terminal event leaves the cause unknown
- **AND** message text cannot exempt an input, establish actor identity or turn an unknown failure into a provider access failure
- **AND** missing or ambiguous attribution is reported as unknown and cannot establish unattended continuation or a model-specific access refusal
- **AND** the persisted summary contains only safe classifications, counts and role aliases, with raw events, private identifiers and diagnostics excluded

#### Scenario: An exact parent advance lacks successful command evidence
- **WHEN** a native revision or brief-delivery trial assesses the owner's advance or Archive confirmation
- **THEN** it requires a completed command for the exact run with an explicit zero exit code and no error
- **AND** owner Archive confirmation also requires the matching confirmation and release receipt

#### Scenario: An earlier failed advance precedes a confirmed release

- **GIVEN** a revision trial has an earlier failed advance and a later exact parent advance with a matching Archive confirmation and checkout release receipt
- **WHEN** the trial assesses terminal settlement
- **THEN** it uses the latest attributable command outcome and retains the earlier failure as history
- **AND** a current attributable blocker still prevents settlement, and an unrelated or ambiguous command or receipt cannot establish current release
