# Spec Delta

## MODIFIED Requirements

### Requirement: Open handoff closeout card
Loop SHALL show one compact closeout card above the parent composer listing each open handoff and active preparation by change name and single saved hold reason. Each row SHALL be keyed to its distinct saved selector for navigation without displaying the selector. Each open delivery SHALL provide a route back to its live view. Loop SHALL hide the card when nothing remains open.

#### Scenario: An owner decision is pending
- **GIVEN** the parent owns an open handoff with a recorded owner decision that has no answer
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as waiting for an owner decision with its typed hold reason

#### Scenario: Hold reasons follow a fixed precedence
- **GIVEN** an open handoff matches more than one hold reason
- **WHEN** the card lists it
- **THEN** it shows the first reason that applies, in this order:
  1. a pending owner decision;
  2. archive confirmed while the checkout is still held for writer settlement;
  3. inspection required;
  4. an archive hold;
  5. a held or rejected launch;
  6. stopped by the owner;
  7. a saved baseline adoption awaiting resume or resumed clearance;
  8. the checkout held for delivery

#### Scenario: The owner adopts an inspected interrupted baseline

- **WHEN** the owning parent records a valid adoption of the inspected inputs
- **THEN** the card shows the saved adoption awaiting resume, and after dispatch it shows the resumed attempt awaiting clearance while the adoption still governs that attempt
- **AND** a new unresolved owner hold takes precedence, and the card uses only saved typed facts throughout

#### Scenario: A preparation holds the checkout
- **GIVEN** the parent owns an active preparation that is neither released nor promoted to a handoff
- **WHEN** the parent thread's composer is shown
- **THEN** the card lists that change as held for plan preparation

#### Scenario: Nothing is open
- **GIVEN** every handoff the parent owns is closed, including archived, owner-resolved, owner-closed and stale-released handoffs, and it owns no active preparation
- **WHEN** the parent thread's composer is shown
- **THEN** Loop shows no card

#### Scenario: A saved handoff has a quarantine or escalation
- **WHEN** a saved record has quarantine or escalation state
- **THEN** the card shows the applicable single typed hold reason
- **AND** it reads only saved records and offers no mutation controls

#### Scenario: A local client asks for passive closeout data
- **WHEN** a client names a thread holding an open decision, escalation, inspection or quarantined delivery
- **THEN** the card RPC includes the supported selectors, change name and typed reason only
- **AND** it omits questions, answers, prepared brief, result or blocker prose, permission details, inspection differences and raw diagnostics
- **AND** the saved selector supports navigation without displaying identifiers or commands, and exact details remain available through the owning parent's CLI context

#### Scenario: A response still needs interpretation
- **WHEN** the owner has submitted a response but a resolution or clarification remains outstanding
- **THEN** the card keeps the decision hold and opens the same delivery view with the current response state
- **AND** it offers no second form and exposes no decision text

### Requirement: Attempt preview and progress

Loop SHALL show one live preview per delivery in ordinary chat and the same compact progress view in a single right panel. Both SHALL show Review, Apply, Verify and Archive using saved facts. The composer SHALL provide access to open deliveries even without the chat message. Worker navigation SHALL require verified attachment, and exact attempt evidence SHALL remain available to the owning parent.

#### Scenario: The parent receives a launch receipt

- **WHEN** the winning start returns its first reservation, including a rejected or held launch
- **THEN** the receipt supplies the immutable run ID and a Loop-specific delivery directive which the parent emits once
- **AND** the preview follows that handoff and distinguishes execution state, typed failure and verified worker from acceptance and closeout
- **AND** the change name and icon in the preview header open the right panel through a control with an accessible name
- **AND** when a request fails before reservation it produces no new attempt or preview

#### Scenario: A reserved attempt has no verified worker
- **WHEN** a reserved attempt has no verified worker
- **THEN** its phase distinguishes ordinary reservation or waiting for attachment, a blocked pre-dispatch check, a proved rejection and an uncertain dispatch with unverified attachment, using saved facts
- **AND** it shows no agent, worker link or Stop for that attempt
- **AND** verified late attachment refreshes the same entry, with Stop available only for an eligible current active execution
- **WHEN** Review requested changes and a pre-dispatch launch check blocks the reserved Revise attempt
- **THEN** Review stays open with “Changes requested” on the reviewer and “Couldn’t start agent” on the workerless attempt, with parent guidance available on demand

#### Scenario: A preview survives reload and a later attempt
- **WHEN** a successor starts or the app reloads
- **THEN** the view follows current work and earlier attempts remain discoverable by expanding their phase
- **AND** each row still refers to its original attempt, and an unavailable or deleted worker leaves its saved row inspectable without substituting another worker or run

#### Scenario: Workflows and Loop coexist

- **WHEN** both plugins are active and the owner opens a preview or panel from each
- **THEN** each opens its own details and verified worker through distinct directives and tab identities without a picker
- **AND** ordinary Workflows behavior and UI remain available

#### Scenario: An invalid or foreign identifier is supplied

- **WHEN** a read uses malformed parameters, an unknown or expired identifier or a selection outside the named parent and delivery
- **THEN** it shows unavailable details or a validation error, with no substitution of a current attempt and no mutation
- **AND** a local client that names a different parent has access to that parent's supported read data under BB's client RPC policy

#### Scenario: Progress describes activity and outcome on the exact attempt
- **WHEN** the original first message remains queued or the worker is attached without affirmative turn-start evidence
- **THEN** the preview and panel distinguish queued or attached from running and measure running duration from the observed start
- **AND** the card labels each row with its assigned task in context and preserves eligible Stop for the exact queue
- **AND** the full assigned title is preserved as the worker's title at creation and in the owning parent's exact attempt status
- **WHEN** the execution settles
- **THEN** the view shows the saved typed outcome or blocker alongside the BB state, separates Archive confirmation from checkout release and never styles interruption as successful completion

#### Scenario: Panel Stop discovers newer execution evidence than its saved view
- **WHEN** a saved view still offers Stop and fresh evidence makes cancellation ineligible
- **THEN** Stop refuses without targeting another attempt or sending a cancellation
- **AND** a queued first message is a valid target only if a fresh event read after the queue read still shows no dispatch activity
- **AND** the view reports the refusal or uncertainty briefly, and the parent can use exact attempt status for current evidence

#### Scenario: The launch reply is lost
- **WHEN** a reservation is saved but the parent never receives its directive or the message is out of view
- **THEN** the owner can reopen the same delivery above the composer after reload or a long conversation without a second dispatch, start or message

#### Scenario: Revisions and repairs remain in one timeline
- **WHEN** Review leads to Revise and fresh Review, or Verify leads to Repair and fresh Verify
- **THEN** Review contains the reviewer, reviser and fresh reviewer, and Verify contains the verifier, repair agent and fresh verifier, as each attempt is recorded, including an Apply repair that follows another repair
- **AND** expansion reaches every saved attempt in predecessor order within its heading, with the assigned task, observed timing when known, typed outcome, refusal or later typed blocker, and navigation to any available verified worker
- **AND** observed elapsed time is the running repair row’s only routine metadata
- **AND** a missing, conflicting or cyclic predecessor makes the affected history visibly incomplete without inventing order or silently substituting current evidence

#### Scenario: A delivery waits or closes
- **WHEN** work finishes, awaits a decision, receives an answer, fails, stops or requires inspection
- **THEN** the view distinguishes those saved facts and applicable holds, and labels pending confirmation separately from proved settlement
- **AND** when a successful phase is waiting for the owning parent to advance and the saved state shows that responsibility, a short parent-wait status remains visible with the current phase heading collapsed
- **AND** the closeout summary distinguishes pending confirmation, confirmed archive with a held checkout, and other dispositions such as owner closure or resolution
- **AND** only confirmed archive and checkout release together show the overall **Complete** badge. Archive is collapsed by default, with the attempt and its closeout evidence inside the expanded section

#### Scenario: Full evidence needs parent inspection
- **WHEN** a user needs an attempt's full evidence
- **THEN** the owning parent can inspect the exact attempt, call, results and diagnostics through the existing CLI
- **AND** the app provides no Draft or Copy inspection action, generated request, separate attempt ledger, diagnostic controls or visible internal identifiers
- **AND** local view RPC exposes only safe typed facts and identifiers, excluding question and answer content, prepared brief, result prose, raw diagnostics, permission details and workspace differences

#### Scenario: A decision can be answered from the delivery
- **WHEN** the current delivery needs a human response
- **THEN** the existing composer form shows the change, phase and question without a visible internal identifier block
- **AND** targeted Answer guidance or navigation requires the exact current opening in the owning composer. The same decision ID after replacement is insufficient
- **AND** when the widget cannot verify an exact match it gives neutral composer location guidance without directing the person to a particular form
- **AND** guidance cannot create, submit or resolve an interaction and adds no live lookup or RPC or exposure of opening or receipt identifiers
- **AND** the widget distinguishes awaiting input, response received, resolution recorded, resuming, blocked work and completed delivery across reload, preserving the decision history on the original attempt

#### Scenario: Follow delegated phases and recovery in one view
- **WHEN** a delivery progresses by delegation, pauses for a decision, resumes or encounters a launch hold
- **THEN** the same preview and details identify whether work is continuing or waiting and, when action is needed, whether it belongs to the person or parent
- **AND** exact outcomes, continuation mode and successor provenance remain available to the owning parent
- **AND** reload preserves ordered history and verified worker navigation without another directive, dispatch or disclosure of private decision evidence

#### Scenario: The initial Review shows the whole delivery
- **WHEN** a delivery starts in Review
- **THEN** chat and the right panel use the same quiet card with the change name and one overall state badge above a thin four-segment strip
- **AND** the strip follows the same Review, Apply, Verify and Archive order as the headings below it, with no second visible row of phase labels. Text or state symbols supplement color, and the strip's status is accessible
- **AND** phase headings and ordinary task rows are compact and unboxed. A visible chevron opens a heading with recorded attempts. The active or blocked section opens by default and its current task row has distinct emphasis. Completed sections collapse by default to a short summary, and a live refresh preserves manual expansion
- **AND** task labels describe the assigned work in context, such as “Review plan” or “Fix findings”, without repeating the change name. Future headings show muted role or task labels for conditional work without worker links or timers
- **AND** the running Review row shows the verified worker’s readable model name when known and elapsed time when observed
- **AND** the card omits a progress footer and a redundant running line
- **AND** a bare BB turn completion, failed or blocked launch, or successful result awaiting a gate cannot make the delivery appear successful

#### Scenario: A correction has a fresh check ahead
- **WHEN** saved facts establish that a revision or repair calls for a fresh independent check and its attempt is not yet recorded
- **THEN** the current phase shows a distinct muted planned row below its recorded work, such as “Review revision” or “Verify fix”
- **AND** the planned row has no observed timing, worker link or Stop. Once the check is recorded it appears in the ordered attempt history without a duplicate planned row

#### Scenario: The same delivery is visible at a narrow width
- **WHEN** the delivery is shown at both normal and narrow widths in the same saved state
- **THEN** the card preserves the change heading, overall state, four segments and phase order, and task and status text remain legible as space contracts
- **AND** the product view shows the saved delivery state without scenario switches or demo tabs

#### Scenario: Verify returns the delivery to Review
- **WHEN** an authorized plan revision returns the delivery to Review after Verify has started
- **THEN** Review becomes current under the same four headings and the return from Verify is apparent
- **AND** earlier attempts keep their saved order and outcomes, and any dependent result requiring a fresh check is visibly historical until fresh proof exists
- **AND** the view shows only the applicable conditional work without suggesting a further attempt has already started
