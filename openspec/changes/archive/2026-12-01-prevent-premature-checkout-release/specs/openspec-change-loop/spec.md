# Spec Delta

## MODIFIED Requirements

### Requirement: Owner closure of a settled handoff

The owning parent SHALL be able to issue `bb openspec-loop close <handoff-or-run>` on explicit owner instruction. Loop SHALL release the parent and workspace claims only for an open handoff whose exactly bound attempt and every predecessor in its stock resume chain are proven settled before archive intent is recorded. This operation SHALL write only handoff metadata and SHALL never release an archive hold.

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

#### Scenario: An earlier worker still has pending work

- **GIVEN** the bound attempt is settled and a worker from any predecessor, including an attributed replacement, has a queued retry or active background work
- **WHEN** the owner requests close, including after a resume performed before this change
- **THEN** close identifies the blocking run, call, worker, and activity when known and retains the claims
- **AND** a conflicting start is refused
- **WHEN** all relevant workers settle and the owner successfully closes the handoff
- **THEN** the same parent can start a different change in the same checkout

#### Scenario: Predecessor settlement evidence is unavailable or conflicts

- **WHEN** close encounters a missing, incomplete, nonterminal, cyclic, or conflicting predecessor chain or insufficient predecessor worker evidence
- **THEN** close identifies the unavailable or conflicting evidence and relevant run, call, or worker when known and retains the claims

#### Scenario: An unresolved archive intent requires inspection

- **WHEN** the owner requests close for a handoff with an unresolved archive intent
- **THEN** close directs the owner to the existing archive inspection route and retains the claims and archive hold
