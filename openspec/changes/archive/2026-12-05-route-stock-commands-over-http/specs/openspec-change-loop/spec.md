## MODIFIED Requirements

### Requirement: Stock CLI invocation context and errors
Loop SHALL use the loopback plugin CLI route for validation, every history page, and stop regardless of server PATH or BB CLI selection. Those commands, submission, and any listing used for discovery SHALL use the handoff's project and owning thread context on the intended loopback server. Discovery SHALL require proof of retention and listing coverage. Loop SHALL preserve stock results, report nonzero command exits as failures, and dispatch each requested command once.

#### Scenario: Controls run under a different ambient context
- **WHEN** validation, paginated history or stop runs with different server, project or thread values in the ambient environment
- **THEN** each command receives the intended loopback URL, project and owner, and history continues to return records across JSONL pages
- **AND** if Loop dispatches listing for discovery, it uses the intended loopback URL, project and owner, and discovery still requires proof of retention and listing coverage

#### Scenario: A dispatched stop fails
- **WHEN** stock BB Workflows reports a failure for a dispatched stop
- **THEN** Loop reports that failure and issues zero additional stop commands

#### Scenario: No Node or BB CLI on the server PATH
- **WHEN** the server's PATH resolves neither Node nor a BB CLI and Loop validates the full packaged workflow source, stops an active run, and reads that run's complete history across multiple pages
- **THEN** stock BB Workflows receives the complete source as one argument, Loop returns the stock stop result, and Loop's strict history reader returns all calls for the terminal run

#### Scenario: The route reports a failed command
- **WHEN** the loopback route answers a validation, history or stop request with a nonzero command exit code
- **THEN** Loop reports that command as failed with the stock diagnostic and does not treat its output as a result

#### Scenario: The route does not answer
- **WHEN** a validation, history or stop request receives no response within 30 seconds, or the route responds with a non-success HTTP status
- **THEN** Loop reports which stock command failed and why

## REMOVED Requirements

### Requirement: Server-side stock CLI launch
**Reason**: Loop no longer starts the BB CLI on the server for stock commands. Validation, history and stop go through the same loopback plugin CLI route as submission, so BB CLI selection, launcher resolution, the Node runtime on PATH and Windows command-line limits no longer apply.
**Migration**: None needed for the default setup. `BB_CLI`, `BB_CLI_LAUNCHER` and `BB_CLI_DIR` no longer affect Loop's server-side stock commands, which always reach the loopback server that hosts the plugin. The scenario where the server's PATH has no Node is now covered by "Stock CLI invocation context and errors".
