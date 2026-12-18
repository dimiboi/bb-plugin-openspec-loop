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
- **WHEN** the owning parent requests inspection
- **THEN** Loop applies full history checks to each reachable run and the history-free proof to the missing portion, including current worker, terminal, process and detached-process checks
- **AND** only complete native proof, verification evidence and fresh matching disk observation permit confirmation, with settlement rechecked before release
- **AND** a stable discrepancy can be closed only by exact inspected owner resolution after renewed settlement and matching re-observation, without claiming verified delivery
- **AND** timeout, missing mandatory proof, deleted owner, conflicting identity or uncertain activity retains the holds and exposes a specific blocker, without another archive invocation

### Requirement: Release of stale claims at start

When another handoff's claim refuses a start or preparation, Loop SHALL first check if its blocker is stale: it is not quarantined, and its owning parent thread was deleted or Workflows reports a run in its resume chain as unknown in its project while it holds no unbound `dispatching` or `acknowledged` submission. Loop SHALL release it only when the history-free settlement proof passes, then continue the request. No other operation SHALL release another parent's handoff.

#### Scenario: The blocker's run expired from Workflows

- **GIVEN** an open handoff claims a checkout, its bound run finished, and Workflows has since deleted that run
- **WHEN** another parent starts a change in that checkout and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released`, releases its claims, and the start proceeds under its usual checks

#### Scenario: The blocker's owner was deleted

- **GIVEN** an open handoff that is not quarantined, though it may hold an unbound `dispatching` or `acknowledged` submission, whose owning parent thread has been deleted, so that every worker it owned is deleted or settled; its runs may still exist
- **WHEN** any parent starts a change that the handoff's claim refuses and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released` and the start proceeds

#### Scenario: The caller's own handoff is stale

- **GIVEN** the starting parent's own open handoff has a run that Workflows reports as unknown
- **WHEN** that parent starts a different change and the history-free settlement proof passes
- **THEN** Loop releases its earlier handoff as `stale-released` and the new start proceeds

#### Scenario: A blocker with an archived owner is not stale

- **GIVEN** an open handoff whose owning parent is archived and whose runs Workflows still reports
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop refuses the start, keeps the claim, and tells the caller to unarchive that parent and close or resume the handoff there

#### Scenario: A stale blocker cannot be proven settled

- **WHEN** a blocker is stale but the history-free settlement proof fails
- **THEN** Loop refuses the start, names the blocking worker, terminal, process or coverage gap, and keeps the blocker and its claims unchanged

#### Scenario: A stale blocker has an archive intent

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root and its owning parent still exists
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

#### Scenario: A blocker with an archive intent has a deleted owner

- **GIVEN** an open handoff with a recorded archive intent or a held spec root whose owning parent thread was deleted
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop does not release it and keeps the claim and archive hold
- **AND** the refusal names the handoff, says the archive hold stays protected and that no other parent inherits resolution authority, and does not direct the caller to an owner inspection route that cannot run

#### Scenario: Only a definite unknown-run answer makes a run stale

- **WHEN** reading a run's stock history fails for any reason other than Workflows reporting that run as unknown, such as a timeout or an unavailable server
- **THEN** Loop treats the blocker as not stale and refuses the start with the ordinary conflict

#### Scenario: The blocker changes while the proof runs

- **WHEN** the blocker is resumed, bound, closed or given an archive intent after the proof starts and before the release commits
- **THEN** the release fails, the blocker keeps its newer state, and the start reports the current conflict

#### Scenario: Several stale blockers

- **WHEN** releasing one stale blocker reveals another stale blocker for the same start
- **THEN** Loop applies the same rule to each blocker in turn and stops at the first one it cannot release

#### Scenario: A blocker is quarantined or has an unbound submission
- **GIVEN** a handoff with a live owner that is quarantined, or whose submission is `dispatching` or `acknowledged` but not bound, whether or not its lease expired and whether or not any read recorded a quarantine, and whose resume chain Workflows now reports as containing an unknown run
- **WHEN** any parent, including the owner starting a different change, starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and directs the caller to the owner status route or the explicit resume of that handoff
- **AND** the history-free settlement proof is not consulted to release it

#### Scenario: A quarantined blocker's owner was deleted
- **GIVEN** a quarantined handoff whose owning parent thread was deleted, or a blocker that becomes quarantined while the history-free settlement proof runs
- **WHEN** any parent starts or prepares work that the handoff's claim refuses
- **THEN** Loop does not release it as `stale-released`, keeps the handoff, checkout, change and any archive hold, and names the quarantine and its inspection route
- **AND** the history-free proof is not consulted for an already quarantined blocker, and the final stale-release transaction refuses a blocker that is quarantined when it commits
