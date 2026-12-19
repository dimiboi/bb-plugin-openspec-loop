## MODIFIED Requirements

### Requirement: Interrupted native archive

After an uncertain closeout Loop SHALL inspect recorded evidence and disk before any further write. It SHALL recognize a proven completed archive and leave ambiguous, partial or conflicting files in place for owner inspection.

#### Scenario: Successful command response is lost

- **WHEN** the prior invocation and earlier writers have settled, the active path is absent, and the expected archive, main-spec result and verified implementation match a fresh disk observation
- **THEN** Loop reports success from that evidence with zero additional Archive invocations, even when workflow replay schedules a fresh call

#### Scenario: A partial or conflicting result remains

- **WHEN** only some main-spec changes are present, both active and archive paths exist, a path or digest disagrees outside the allowed Purpose-spacing variation, or earlier execution cannot be established
- **THEN** Loop reports the change, concrete active, archive and affected spec paths, the last known action and discrepancies for owner inspection
- **AND** recovery performs zero writes to those paths and zero further Archive invocations

#### Scenario: A second handoff uses the partially written store

- **WHEN** an interrupted closeout leaves partial or uncertain effects and another handoff targets the same physical main-spec root after stop, process settlement or reload
- **THEN** the unresolved intent prevents that handoff from accepting the partial baseline or writing main specs or an archive there
- **AND** the hold survives until confirmed archive or exact inspected owner resolution and the checkout release settlement requirements are met

#### Scenario: Archive has provably not started

- **WHEN** workflow evidence proves no live invocation was issued, inputs still match Verify, the destination is free and the same handoff is authorized
- **THEN** the live Archive call can proceed after rechecking the task and verification gates

#### Scenario: Delivery ends at archive

- **WHEN** native closeout is confirmed
- **THEN** Loop reports the result to the parent and leaves repository publication and plugin installation to the owner

#### Scenario: Sleep changed the archive date

- **WHEN** a live Archive assignment reaches its gate on a different date before any authorization or live invocation
- **THEN** Loop can refresh the dated assessment only after repeating all destination, task, input, identity and verification checks
- **AND** once intent is recorded Loop never retargets it or invokes Archive again

#### Scenario: A recorded native process ID is reused

- **WHEN** Loop checks the native Archive process it recorded at authorization
- **THEN** it compares the process start time and host boot identity captured at authorization, and treats a different start time or boot identity for the same process ID as exited
- **AND** the same identity, or an identity that is missing or cannot be read, keeps the process treated as running and the holds in place
- **AND** identity reads do not depend on the host time zone or locale, and a start time counts as different only when both the recorded and the current values parse to timestamps and differ, so unparseable or conflicting text never proves exit

#### Scenario: History expires with a protected archive

- **GIVEN** an existing owner, a saved intent and a definitive unknown run in the handoff's stock history
- **WHEN** the owning parent requests inspection through a status request that names the handoff, or resolves its exact inspected intent
- **THEN** Loop applies full history checks to each reachable run and the history-free proof to the missing portion, including current worker, terminal, process and detached-process checks
- **AND** only complete native proof, verification evidence and fresh matching disk observation permit confirmation, with settlement rechecked before release
- **AND** a stable discrepancy can be closed only by exact inspected owner resolution after renewed settlement and matching re-observation, without claiming verified delivery
- **AND** resolution rechecks settlement and a live owner after the matching re-observation and immediately before it is recorded, so a deleted owner or any live worker, terminal or process found then retains the holds and records nothing
- **AND** every other path, including untargeted status, start and its replays, resume, advance and background passes, never uses the history-free proof for the missing portion and retains the holds with the blocker, while full-history confirmation stays unchanged on every path
- **AND** timeout, missing mandatory proof, deleted owner, conflicting identity or uncertain activity retains the holds and exposes a specific blocker, without another archive invocation

#### Scenario: Two observers record an identical archive inspection

- **GIVEN** two observers start from the same open handoff and intent with no confirmed outcome
- **WHEN** one records an inspection and the other tries to record the identical inspection while the rest of the handoff is unchanged, ignoring only the independently written reconciliation and quarantine records that a background pass may write or clear
- **THEN** Loop SHALL atomically recognize the saved inspection, report its discrepancies without a spurious settlement error and retain both holds

#### Scenario: Concurrent archive observations conflict

- **WHEN** one observer saves success and the other has an inspection, in either order, or the observers have different inspections
- **THEN** the stale observer SHALL report the conflict, preserve the saved evidence and release neither the checkout nor the physical spec root
- **AND** a concurrent success alone never authorizes the stale observer to release either hold

#### Scenario: An archive observation cannot be saved safely

- **WHEN** the handoff changes beyond the identical inspection, the intent changes, the record closes or an unrelated persistence failure prevents the write
- **THEN** Loop SHALL report the conflict or error without treating any saved observation as a successful retry or releasing either hold through that observer
