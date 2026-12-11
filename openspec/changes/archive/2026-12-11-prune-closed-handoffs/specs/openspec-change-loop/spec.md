# Spec Delta

## ADDED Requirements

### Requirement: Retention of closed handoffs

Loop SHALL record when each handoff closes and SHALL delete a closed handoff 30 days after it closed. Loop SHALL never delete an open handoff or a handoff that an archive hold references. Deleting a handoff SHALL release no claim and change no other handoff. After deletion, Loop SHALL report the handoff ID and its run IDs as unknown.

#### Scenario: A handoff closed more than 30 days ago is deleted

- **GIVEN** a handoff closed by confirmed archive, owner resolution, owner close or abandonment more than 30 days ago
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop deletes that handoff
- **AND** a later `status`, `close` or `resume` for its handoff ID or run ID reports an unknown handoff with zero submissions and no workspace writes

#### Scenario: A recently closed handoff is kept

- **GIVEN** a handoff that closed 30 days ago or less
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop keeps it, and status still reports its recorded disposition and evidence

#### Scenario: An open handoff is never deleted

- **GIVEN** an open handoff reserved more than 30 days ago, bound or unbound
- **WHEN** the plugin loads or a new handoff is created
- **THEN** Loop keeps the handoff and its checkout claim

#### Scenario: Deletion cannot let a stale archive gate pass

- **GIVEN** an archive gate has read the shared spec root's state and a peer then completes a closeout on the same root
- **WHEN** Loop deletes an older closed handoff with an archive intent on that root before the gate reserves its intent
- **THEN** the gate still detects the peer closeout and authorizes no native invocation

## MODIFIED Requirements

### Requirement: Durable owner-closed reporting

Loop SHALL report `owner-closed` as a distinct disposition and show the stock execution status separately. The original identifiers, attempt, last phase, result or blocker, decision and evidence SHALL remain available for 30 days after closure, as set by the retention of closed handoffs.

#### Scenario: Inspect after starting new work or reloading

- **WHEN** the parent inspects the old handoff ID or its bound run ID after starting another change or reloading the plugin
- **THEN** status identifies the original change and attempt, last phase, original result or blocker and decision, including an unanswered decision
- **AND** the parent leads with `owner-closed`, distinguishes it from `confirmed-archive` and `owner-resolved`, and reports stock status separately, including `unavailable` when stock history cannot be read

#### Scenario: Repeat an owner control

- **WHEN** the owning parent repeats close or requests resume of the owner-closed handoff
- **THEN** it receives the same durable disposition with zero new submissions, workspace writes or changes to the recorded evidence

### Requirement: Exact abandonment of an unbound initial submission

On explicit owner instruction, the owning parent SHALL be able to issue `bb openspec-loop close <handoff> --abandon-unbound <attempt>`. A successful abandonment SHALL record durable `owner-closed` with submission outcome unknown and release only that reservation.

#### Scenario: The initial launch outcome is unknown

- **WHEN** the exact initial reservation is open, has no predecessor, binding, clearance, execution evidence or archive intent, and the owning parent requests abandonment by handoff and attempt
- **THEN** Loop records the unknown submission outcome, closes the claim and permits a fresh start
- **AND** the old handoff and attempt remain inspectable for 30 days after closure, including after re-acquisition, reload and stock history expiry, as set by the retention of closed handoffs

#### Scenario: Binding races abandonment

- **WHEN** a unique stock match is being bound while the owning parent requests exact abandonment
- **THEN** if binding commits first, abandonment is refused and normal settlement governs
- **AND** if abandonment commits first, even a delayed successful stock launch cannot bind or obtain Loop write authority or affect a new claim

#### Scenario: Abandonment is ineligible

- **WHEN** a request uses a wrong parent, handoff or attempt, identifies an unbound resume, or encounters a binding, clearance, execution evidence or intent
- **THEN** Loop refuses abandonment and preserves the claim and evidence
- **AND** an unbound resume remains on the inspection path because predecessor work exists
