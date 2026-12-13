# bb-test-trials Specification

## Purpose

Let contributors run reproducible trials on a disposable BB instance and inspect evidence of what the parent and its child threads did after handoff.

## Requirements

### Requirement: Disposable trial environment
A contributor SHALL be able to select a Loop package source and run a trial on a fresh fixture checkout with a private BB server, host, project and plugin installation. Trial teardown SHALL stop the services it started and report whether their ports closed.

#### Scenario: Compare two package sources
- **WHEN** a contributor runs the same scripted scenario against each of two selected package sources
- **THEN** each run starts from the same fixture contents in its own checkout and installs its selected package in its own BB data directory
- **AND** all trial commands and workers target the disposable instance and project

#### Scenario: Failure after starting a service
- **WHEN** a later setup step or a trial assertion fails
- **THEN** the runner tears down the started services and reports both the failure and the cleanup outcome

### Requirement: Repeatable scripted delivery
The default trial SHALL exercise a prepared OpenSpec change using scripted BB workers without paid model calls. The existing stock case selections and default matrix SHALL continue to use their scripted provider.

#### Scenario: Deliver JSON greetings
- **WHEN** the default trial runs on the greeting fixture
- **THEN** the driver invokes the resulting CLI and checks both the original text output and the requested JSON output
- **AND** it checks that native archive ran once, the change reached its archive destination, the canonical greeting specification includes the change, and Loop released the checkout

### Requirement: Opt-in live completion probe
A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real BB workflow children. A positive result SHALL require that BB woke the original parent after its first turn ended, and that this parent dispatched the second child in response and obtained the expected fixture result without further instruction.

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first child finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent parent dispatch, distinct child identities, actual model selections and the observable result of both steps

#### Scenario: Continuation cannot be established
- **WHEN** the first step finishes but continuation needs a nudge, the event order cannot be established, or a run limit is reached
- **THEN** the report identifies the missing evidence or intervention and the probe cannot pass

#### Scenario: Requested model unavailable
- **WHEN** the disposable environment cannot authenticate or resolve a selected provider, model and reasoning level
- **THEN** the trial reports the affected selection as blocked and dispatches no substitute model

### Requirement: Local trial evidence
The runner SHALL retain a compact local report outside the disposable instance on success, failure and blocked execution. The report SHALL distinguish BB notifications, parent actions and driver or human interventions, and identify unavailable evidence explicitly.

#### Scenario: Interpret a completed or interrupted trial
- **WHEN** the contributor reads the report after teardown
- **THEN** it identifies the scenario, fixture baseline, package under test, BB version, observed parent turns and wake-ups, child dispatches, selected and observed models, elapsed time, assertions, intervention count and cleanup result
- **AND** provider usage is included when available and marked unavailable otherwise
- **AND** the report omits credentials and raw provider transcripts
