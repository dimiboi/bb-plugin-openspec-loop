# Spec Delta

## ADDED Requirements

### Requirement: Owner closure of a settled handoff

The owning parent SHALL be able to issue `bb openspec-loop close <handoff-or-run>` on explicit owner instruction. Loop SHALL release the parent and workspace claims only for an open, exactly bound, settled attempt before archive intent is recorded. This operation SHALL write only handoff metadata and SHALL never release an archive hold.

#### Scenario: Assessed Archive stopped before authorization

- **GIVEN** stock succeeded with a blocked Archive verdict after assessment, all work settled, no intent exists, and the change has since been directly archived and merged
- **WHEN** the owner closes by bound run ID
- **THEN** the same parent can start a different change in the same checkout and close issues zero workspace or spec writes
- **AND** the old handoff records the owner's choice, preserves the assessment and blocked result, and makes no archive confirmation

#### Scenario: Owner moves on from an unanswered decision

- **GIVEN** stock succeeded with a blocked Apply verdict and an unanswered authentication design decision, all work settled, and the checkout contains partial edits
- **WHEN** the owner closes by handoff ID
- **THEN** the same parent can start a different change in the same checkout with the partial edits intact
- **AND** the original decision remains unanswered and the Apply evidence and blocker remain accessible

#### Scenario: Stop and duplicate start while open

- **WHEN** the owner stops an eligible run and its execution settles
- **THEN** the handoff stays open, duplicate start returns the existing handoff, conflicting starts are refused, and the owner can explicitly resume under the existing resume rules

#### Scenario: Settlement cannot be established

- **WHEN** close encounters a pending or unbound submission or resume, a nonterminal or mismatched run, incomplete or conflicting history, or insufficient proof for a call, child, replacement worker or retry
- **THEN** it identifies the failed check and relevant run, call or worker, preserves ownership, and neither binds nor submits work
- **WHEN** any worker is active, pending, starting, stopping, queued for delivery or retry, or of uncertain status, or a known write-capable subprocess is live or cannot be verified settled on the pinned host
- **THEN** the owner receives the specific worker, queue or process blocker and conflicting starts still fail

#### Scenario: A competing control wins

- **WHEN** another parent or a worker attempts close
- **THEN** Loop denies the operation and preserves the handoff
- **WHEN** the owning parent requests close and resume reserves a replacement attempt or native authorization records intent first
- **THEN** the stale close fails and preserves the winning claim
- **AND** an unresolved intent continues to hold the physical spec root across checkouts and reload until ordinary archive proof or exact inspected owner resolution releases it

#### Scenario: A settled handoff shares a root with an intent holder

- **GIVEN** two owners have open handoffs for different changes in separate checkouts sharing one physical planning root, the first handoff settles without intent, and the second then records archive intent
- **WHEN** the first owner closes the settled handoff
- **THEN** its claims are released and its owner can start a different change on a different root
- **AND** after reload the first handoff reports `owner-closed`, close is refused for the second owner’s intent-holding handoff, and that hold blocks a fresh start targeting the shared root from the released checkout

#### Scenario: Late work after close

- **WHEN** close wins and an old assignment, provider retry, repeated clearance request, worker result, decision answer, resume or archive authorization arrives
- **THEN** none can obtain write authority, change either handoff, issue an archive command or submit a replacement

### Requirement: Durable owner-closed reporting

Loop SHALL report `owner-closed` as a distinct disposition and show the stock execution status separately. The original identifiers, attempt, last phase, result or blocker, decision and evidence SHALL remain available after closure.

#### Scenario: Inspect after starting new work or reloading

- **WHEN** the parent inspects the old handoff ID or its bound run ID after starting another change or reloading the plugin
- **THEN** status identifies the original change and attempt, last phase, original result or blocker and decision, including an unanswered decision
- **AND** the parent leads with `owner-closed`, distinguishes it from `confirmed-archive` and `owner-resolved`, and reports stock status separately, including `unavailable` when stock history cannot be read

#### Scenario: Repeat an owner control

- **WHEN** the owning parent repeats close or requests resume of the owner-closed handoff
- **THEN** it receives the same durable disposition with zero new submissions, workspace writes or changes to the recorded evidence
