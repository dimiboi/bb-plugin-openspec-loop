## MODIFIED Requirements

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

#### Scenario: A handoff is quarantined
- **WHEN** a dispatched submission still lacks a trusted acknowledgement and exact completion evidence after its lease expired and a reconciliation recheck found none, or an acknowledged run's verification finds a conflicting identity
- **THEN** Loop records a quarantine naming the reason, the missing evidence and the recheck route, withholds further clearance and automatic submissions, and preserves the handoff, checkout, change and any archive hold across restart
- **AND** exact evidence that arrives later binds or restores through the existing reconciliation and is recorded as restored proof without reactivating delivery, and only an explicit owner resume with restored proof reactivates it
- **AND** every exact restoration records restored proof and keeps the quarantine, whether a verified late acknowledgement or exact completion notice binds the run or a definitive stock rejection restores the predecessor
- **AND** the quarantine stays through failed or ineligible explicit resumes and is removed only in the transaction that commits an eligible explicit resume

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

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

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
