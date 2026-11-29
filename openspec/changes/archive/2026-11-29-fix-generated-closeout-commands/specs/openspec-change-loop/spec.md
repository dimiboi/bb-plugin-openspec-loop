# Spec Delta

## ADDED Requirements

### Requirement: Closeout commands run in the worker environment

The packaged plugin SHALL issue Sync, Archive setup and Archive launch commands that a cleared worker can execute verbatim in a fresh supported shell with its existing permissions, Node, Python 3, Git and OpenSpec. Host staging and worker execution SHALL operate independently of PowerShell. Execution SHALL be independent of the plugin installation and source checkout on the worker.

#### Scenario: A worker receives a pending Sync update

- **WHEN** the worker runs the granted command for one pending main spec and the verified inputs and destinations still pass the closeout checks
- **THEN** the command applies the expected update at the authorized path and preserves the other main specs

#### Scenario: A worker runs Archive setup and the claimed launch

- **WHEN** the worker runs the setup command after verified Sync, claims the resulting permit and runs the issued launch command in a fresh shell with valid inputs
- **THEN** OpenSpec moves the named change once under the pinned planning root to the destination for the current date in the pinned host time zone
- **AND** the coordinator can confirm the move against its saved grant and delivery evidence

#### Scenario: A worker replays a consumed launch command

- **WHEN** the same launch command runs again after its one-use permit has been consumed
- **THEN** it reports refusal and starts zero additional OpenSpec archive processes

#### Scenario: Windows launches a large grant

- **WHEN** a cleared Windows worker executes each packaged grant using its available Node and Python runtimes, including Sync of a spec larger than the Windows process command-line limit
- **THEN** the entire launch command line fits within the platform limit independently of the program and spec size
- **AND** the worker performs the authorized update, setup or one-use launch with its existing permissions against the pinned workspace

#### Scenario: The staged program or inputs change before execution

- **WHEN** a staged Windows grant is missing or its bytes differ from the issued grant
- **THEN** the worker reports failure before any main-spec write, permit consumption or OpenSpec archive invocation

#### Scenario: Approval or reload delays a staged grant

- **WHEN** a valid grant is awaiting admission across a delay or plugin reload
- **THEN** the original launcher and staged bytes remain usable for the original assignment, subject to its existing clearance, evidence, calendar and revocation checks
- **AND** the host cleans up that grant's temporary files after settlement and preserves files needed by other outstanding grants
