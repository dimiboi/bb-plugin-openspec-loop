# Spec Delta

## ADDED Requirements

### Requirement: Owner closeout card

Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held. Loop SHALL hide the card when the thread owns none.

#### Scenario: An owner decision is pending

- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer and was not pre-answered automatically
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as waiting for an owner decision and shows the decision's question

#### Scenario: Hold reasons follow a fixed precedence

- **GIVEN** an open handoff matches more than one hold reason
- **WHEN** the card lists it
- **THEN** it shows the first reason that applies, in this order:
  1. a pending owner decision;
  2. archive confirmed while the checkout is still held for writer settlement;
  3. inspection required, with the first recorded difference;
  4. an archive hold;
  5. a submission not yet proven bound to a stock run;
  6. stopped by the owner;
  7. the checkout held for delivery

#### Scenario: An automatic plan revision is not shown as an owner decision

- **GIVEN** the only recorded decision on an open handoff is an automatic plan revision
- **WHEN** the card lists that handoff
- **THEN** it does not show the handoff as waiting for an owner decision

#### Scenario: A preparation holds the checkout

- **GIVEN** the parent owns an active preparation that is neither released nor promoted to a handoff
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as held for plan preparation

#### Scenario: Nothing is open

- **GIVEN** every handoff the parent owns is closed, including archived, owner-resolved, owner-closed and stale-released handoffs, and it owns no active preparation
- **WHEN** the parent thread's composer is shown
- **THEN** Loop shows no card

### Requirement: Closeout card built from saved records only

Loop SHALL build the closeout card only from its saved handoff and preparation records, with no call to stock Workflows, the workspace host or the workspace. The card SHALL offer no actions. `bb openspec-loop status` SHALL remain the authoritative report, including stock execution status.

#### Scenario: Stock Workflows is unavailable

- **GIVEN** the parent owns an open handoff and stock Workflows or the workspace host does not respond
- **WHEN** the card is read
- **THEN** the card still lists the handoff and its reason from the saved record

#### Scenario: The owner acts on a listed handoff

- **WHEN** the owner wants to answer, resume, stop or close a listed handoff
- **THEN** the card offers no control for it, and the owner uses the existing commands in the thread

### Requirement: Closeout card limited to the owning thread

The closeout read SHALL return only handoffs and preparations whose recorded owner is the thread it is asked about. The card SHALL ask about the thread BB renders it for. Because BB does not tell a plugin which thread made a request, a local client that names another thread can read that thread's card content. Loop SHALL state this limit in its operator documentation.

#### Scenario: Two parents own handoffs

- **GIVEN** parent A and parent B each own an open handoff
- **WHEN** the card is read for parent A
- **THEN** it lists only parent A's handoff

#### Scenario: An unknown thread is named

- **WHEN** the closeout read names a thread that owns no Loop record
- **THEN** it returns an empty list and changes no record

### Requirement: Closeout card refresh

Loop SHALL refresh an owner's closeout card whenever it saves a handoff or preparation record that the owner holds. The refresh SHALL NOT depend on a timer or on the owner reading status.

#### Scenario: The owner answers a decision

- **GIVEN** the card shows a pending owner decision
- **WHEN** the owner records the answer through the CLI
- **THEN** the card refreshes and no longer shows that decision as pending

#### Scenario: A background step changes a record

- **WHEN** a phase worker's tool call or a background settlement step saves a record the owner holds
- **THEN** the owner's card refreshes without any action from the owner or the parent agent

#### Scenario: The checkout is released

- **WHEN** Loop closes the owner's last open handoff or releases the owner's last active preparation
- **THEN** the card refreshes and is hidden
