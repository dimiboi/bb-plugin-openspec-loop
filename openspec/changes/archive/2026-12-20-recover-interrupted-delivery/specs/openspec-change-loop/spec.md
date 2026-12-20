## MODIFIED Requirements

### Requirement: Automatic recovery steps in status
Loop SHALL record each automatic retry and re-route with its kind, reason, time and available run, call and worker identifiers, and show the record in status. The parent SHALL report these steps as progress and SHALL NOT ask the owner to act on them.

#### Scenario: Loop retried a worker on its own
- **WHEN** Loop started a fresh worker after a failed call or a first block, or routed direct Verify findings to repair
- **THEN** status lists the step with its kind, reason, run, call, worker and time
- **AND** the parent's next report mentions it as progress, with no owner question

#### Scenario: A replacement fails before clearance
- **WHEN** stock records a retry dispatch but the worker never obtains clearance
- **THEN** Loop reports that dispatch once with its failure and distinguishes dispatched, cleared and completed work, including after reload
- **AND** status distinguishes provider retries, stock replacements and Loop retries without counting one dispatch twice
- **AND** a step whose run, call or worker was never observed omits that identifier and names it as missing

#### Scenario: Delivery is interrupted
- **WHEN** an owner inspects an open handoff
- **THEN** status reports the recovery state, cause, last trusted checkpoint, automatic budget used and remaining, deadline or next check, required action and protected resources separately from stock status, disposition and checkout release
- **AND** repeated status reads make no stock dispatch and spend no automatic budget
- **AND** the owner closeout card shows the saved-record portion only and reports the required action as unavailable when none is saved
- **AND** a missing observation is identified as unavailable and never reported as a successful check
- **AND** a quarantine with restored proof is still reported as quarantined with its explicit resume action until that resume commits, and where live recovery advice differs from saved deferral state, the live advice decides the reported state, next check and action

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

#### Scenario: Recovery continues without a parent turn
- **WHEN** a saved recovery state changes
- **THEN** the owner's read-only card refreshes and shows waiting, scheduled recovery, owner intervention or quarantine with the cause, checkpoint and next check or action when available
- **AND** this detail appears under the card's single hold reason and never adds or reorders a reason, so each handoff still shows the first reason in the fixed precedence that applies to its saved fields
- **AND** the card requires no stock or host call, omits raw errors and secrets, and the detail vanishes on closure
- **AND** a quarantine with restored proof stays shown as quarantined with its explicit resume action until that resume commits
