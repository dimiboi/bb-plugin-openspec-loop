# Spec Delta

## ADDED Requirements

### Requirement: Server-side stock CLI launch
Loop SHALL validate and control stock BB Workflows from the server with the selected BB CLI, including when a compatible BB launcher or runtime is available and the server's PATH cannot resolve Node.

#### Scenario: Packaged CLI with no Node on PATH
- **WHEN** the server selects the packaged Node CLI through BB_CLI or bare bb, including through a symlink, and PATH cannot resolve Node
- **THEN** a compatible managed launcher or runtime runs the stock command with no user-local Node link or shell setup

#### Scenario: Explicit native selection
- **WHEN** BB_CLI explicitly selects a usable native executable and the server also advertises a managed launcher
- **THEN** Loop uses the explicitly selected native executable

#### Scenario: Full inline workflow on Windows
- **WHEN** validation sends the full packaged multiline source on Windows and the command would exceed cmd.exe limits
- **THEN** stock BB Workflows receives the complete source as one argument and validates it

#### Scenario: Explicit managed Windows shim selection
- **WHEN** BB_CLI explicitly selects a recognized managed Windows bb.cmd and Loop validates the full packaged multiline source through an argv-safe route
- **THEN** stock BB Workflows from the selected installation receives the complete source as one argument and validates it without the CLI re-entering the shim

#### Scenario: Missing launch prerequisites
- **WHEN** Loop cannot find a usable launcher or runtime for the selected stock CLI
- **THEN** it reports which command could not launch, the selected CLI, and what launch prerequisite is missing

### Requirement: Stock CLI invocation context and errors
Loop SHALL send server-side validation, listing, every history page, and stop to the loopback server with the handoff's project and owning thread context. Loop SHALL preserve stock workflow results and command failures and dispatch each requested command once.

#### Scenario: Controls run under a different ambient context
- **WHEN** validation, listing, paginated history or stop runs with different server, project or thread values in the ambient environment
- **THEN** each command receives the intended loopback URL, project and owner, and history continues to return records across JSONL pages

#### Scenario: A dispatched stop fails
- **WHEN** stock BB Workflows reports a failure for a dispatched stop
- **THEN** Loop reports that failure and issues zero additional stop commands
