# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit handoff from exploration
An explicit delivery instruction for an agreed brief SHALL authorize the parent to prepare the intended change and submit it for independent Review through archive. Its artifacts SHALL carry the agreed scope, constraints and acceptance criteria. A bare direct start SHALL select the only active change in the resolved planning root.

#### Scenario: Exploration includes a probe
- **WHEN** a focused probe returns evidence during exploration and the owner continues discussing scope
- **THEN** the parent can use that evidence and write it into the plan without the loop creating a change or dispatching a worker

#### Scenario: Owner starts a run
- **WHEN** the owner starts an active change from a parent thread with a usable OpenSpec environment
- **THEN** the parent skill invokes the BB CLI in its parent context without requesting a second confirmation
- **AND** the first reservation gives the winning parent invocation an immutable Loop run ID and a delivery preview directive, with progress, failures and holds inspectable by exact ID
- **AND** when Loop verifies the spawn and attaches the independent reviewer, its pinned assignment can proceed through live clearance

#### Scenario: Owner names no change and one is active
- **WHEN** the owner starts without naming a change and the resolved planning root has exactly one active change
- **THEN** Loop starts that change as if the owner had named it, and the receipt names it

#### Scenario: Owner names no change and none or several are active
- **WHEN** the owner starts without naming a change and the resolved planning root has no active change or more than one
- **THEN** start refuses, lists the active change names when there are any, and asks the owner to name one or to write the plan first
- **AND** Loop creates no reservation, claim or worker submission

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open, including a start without a change name that resolves to the open handoff's change
- **THEN** the plugin returns the same handoff and its reserved Loop run ID once allocated, regardless of attachment, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero Loop runs or workers

#### Scenario: Aliases and linked worktrees contend by physical root
- **WHEN** separate parents start simultaneously from environments or checkout options that resolve to the same Git worktree root on one host and plugin database
- **THEN** exactly one reservation can submit and only its bound first worker can obtain clearance, even when the requests use separate database connections
- **WHEN** the parents use different linked worktree roots without another parent, active-change or archive-hold conflict
- **THEN** each worktree can progress independently

#### Scenario: A claim appears during preflight
- **WHEN** a request reaches mutable preflight and another invocation reserves the conflicting claim before that preflight fails, including when the winner revises the plan
- **THEN** Loop returns the exact same-parent replay or the applicable ownership conflict from that reservation
- **AND** with no claim conflict the original preflight failure remains actionable

#### Scenario: A store remaps during admission
- **GIVEN** the early identity lookup sees one physical store and a later admission resolution selects a different physical store
- **WHEN** a peer in a different linked worktree claims the same active change in the second store and admission fails on that store before returning a workspace
- **THEN** Loop classifies the failure using the keys actually resolved for the failing check, reports the second store's active-change claim with the owning parent and inspection instructions, and dispatches no Loop run

#### Scenario: The owner repeats start through an explicit checkout alias
- **GIVEN** an open handoff was requested with an explicit checkout path
- **WHEN** the same owner repeats the otherwise identical request with another explicit checkout path and a successful identity lookup matches the pinned host and complete canonical workspace
- **THEN** Loop returns the same handoff and its reserved run ID through status, preserves the original request, and creates zero reservations or submissions
- **AND** the submission version gate does not block this replay

#### Scenario: An alias retry cannot prove the same request and workspace
- **WHEN** an alias retry has a different owner, host, canonical workspace or other request option, lacks an explicit checkout in either request, or has only partial or failed workspace identity
- **THEN** the alias retry cannot replay the handoff and the existing ownership rules apply
- **AND** exact request replay still uses the stored request

#### Scenario: A delivery request reaches an ordinary parent
- **WHEN** a BB parent receives explicit authorization to deliver an agreed OpenSpec brief
- **THEN** the installed plugin supplies parent instructions to open the Loop skill and use its preparation or start command before editing
- **AND** phase workers receive their assigned worker protocol and independent clearance

#### Scenario: An agreed brief has no plan files
- **WHEN** the owner asks the parent to deliver an agreed outcome with constraints and acceptance criteria
- **THEN** the parent reserves the selected workspace and named change, reads native create instructions and creates the change through OpenSpec
- **AND** it prepares the missing artifacts in dependency order, respecting the selected root, schema, lifecycle instructions and existing content
- **AND** once the agreed scope is on disk it submits the exact change through ordinary admission and independent Review without asking for another delivery instruction

#### Scenario: A captured brief is incomplete
- **WHEN** the parent can establish that an existing partial plan is the one the owner authorized
- **THEN** it explicitly selects that plan, preserves its agreed content and completes the missing work in place
- **AND** if the selection or a material requirement is ambiguous, it asks the owner before changing the plan or submitting a workflow

#### Scenario: An unrelated change is the only active change
- **WHEN** a clearly distinct brief is authorized and there is one unrelated active change
- **THEN** the parent preserves the unrelated plan and explicitly prepares and starts the intended change by name

#### Scenario: The owner is exploring or only asks to capture the brief
- **WHEN** the owner continues discussion or authorizes capture only
- **THEN** the parent stays within that instruction and creates no delivery reservation or workflow
- **AND** discussion alone writes no planning files

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand an active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** the winning start receives the first immutable run ID and delivery preview directive independently of attachment
- **AND** a rejected or unresolved submission remains inspectable with the same run ID and its saved diagnostic
- **AND** the first dispatched worker receives the independent Review assignment
- **AND** that assignment identifies the selected artifacts

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks
- **AND** for a missing change, the reason tells the owner to write the plan in the parent first

#### Scenario: Ordinary start encounters a plan
- **WHEN** start encounters an existing change directory without a matching open run
- **THEN** Loop takes ownership of that plan only after every intake check passes

### Requirement: Settling reported as progress
After a Loop run ends, Loop SHALL report a worker whose reporting turn or thread has not yet settled as `settling` in status, not as a blocker, for up to 10 minutes after the run ended. Settling SHALL become a settlement blocker when that window passes or the worker's lifecycle evidence conflicts.

#### Scenario: The run ends before the reporting turn
- **WHEN** the execution record shows the run terminal while its reporting worker's turn has started without a terminal outcome, or the worker thread is still active with no background task
- **THEN** status reports `settling` with the run, call and worker, and no settlement blocker
- **AND** a later status or `advance` rechecks the worker with no owner action while the window remains open
- **AND** the parent treats settling as progress, explains it on request and asks for no owner action

#### Scenario: Settling exceeds the window
- **WHEN** the worker has not settled 10 minutes after the run ended
- **THEN** status reports the settlement blocker with its existing run, call, worker and task details

#### Scenario: Lifecycle evidence conflicts
- **WHEN** the worker's lifecycle evidence conflicts, such as two terminal outcomes for one turn
- **THEN** status reports the settlement blocker immediately

### Requirement: Closeout card built from saved records only

Loop SHALL build the compact closeout card and delivery views from saved records alone. Opening a view SHALL require no live worker, host or workspace read and SHALL perform no reconciliation, dispatch, cancellation or release. The card SHALL offer navigation only. The parent CLI SHALL remain authoritative for status, including execution and settlement.

#### Scenario: Stock Workflows is unavailable

- **GIVEN** the parent owns an open handoff and Workflows is unavailable or the workspace host does not respond
- **WHEN** the card is read
- **THEN** the card still lists the handoff and its reason from the saved record

#### Scenario: The owner acts on a listed handoff

- **WHEN** the owner wants to answer, resume, stop or close a listed handoff
- **THEN** the card offers only navigation and the owner uses the existing controls in the thread

### Requirement: Closeout card limited to the owning thread

Loop SHALL scope saved views to records owned by the named thread and use the thread BB renders them for. Delivery and attempt reads SHALL match all supplied selectors together. BB does not identify the calling thread to the plugin, so a local client naming another thread can read its supported view data. Loop SHALL document that limit.

#### Scenario: Two parents own handoffs

- **GIVEN** parent A and parent B each own an open handoff
- **WHEN** the card is read for parent A
- **THEN** it lists only parent A's handoff

#### Scenario: An unknown thread is named

- **WHEN** the closeout read names a thread that owns no Loop record
- **THEN** it returns an empty list and changes no record

#### Scenario: Concurrent and repeated deliveries
- **WHEN** the same change name occurs in independent workspaces or a later delivery
- **THEN** each view identifies its own handoff and never combines their entries
- **AND** a run from a sibling handoff cannot satisfy a selection even for the same owner
- **AND** quarantine of one record grants no access to another

### Requirement: Closeout card refresh

Loop SHALL invalidate the affected composer, delivery and attempt views on saved changes without depending on a timer or status call. It SHALL refresh on remount and keep a late response from replacing a newer view or selection.

#### Scenario: The owner answers a decision

- **GIVEN** the card shows a pending owner decision
- **WHEN** the owner records the answer through the CLI
- **THEN** the card refreshes and no longer shows that decision as pending

#### Scenario: A background step changes a record

- **WHEN** a lifecycle handler records execution facts for an attempt
- **THEN** saved execution changes invalidate affected run views and any affected card data
- **AND** the handler cannot change delivery disposition, decide a next phase or release a claim

#### Scenario: The saved set changes while a view is open
- **WHEN** a preparation is promoted, ownership changes, a predecessor gains evidence, a checkout is released or retention removes a record
- **THEN** affected views refresh for both former and current owners where applicable
- **AND** missing or expired details become unavailable and a closed entry leaves the open list

#### Scenario: A refresh is missed or fails
- **WHEN** invalidation fails or a read is delayed or fails
- **THEN** saved facts and permissions are unchanged, read errors are visible and any retained data on error is marked stale
- **AND** reopening fetches current saved facts even after a missed signal

#### Scenario: A worker or archive settlement changes a record

- **WHEN** a phase worker's tool call or an explicit archive settlement saves a record the owner holds
- **THEN** the owner's card refreshes without any action from the owner or the parent agent

#### Scenario: The checkout is released

- **WHEN** Loop closes the owner's last open handoff or releases the owner's last active preparation
- **THEN** the card refreshes and is hidden

### Requirement: Parent completion and advance

The originating parent SHALL emit the first admission's delivery directive once on receipt, including for a workerless attempt. It SHALL advance by exact completed ID under existing authority and yield quietly on ordinary active work. It SHALL inspect held launches passively and report actionable holds, decisions, requested updates and the final disposition.

#### Scenario: An active run is bound
- **WHEN** start, advance or owner-authorized resume returns a Loop run that is queued or running with a verified attached worker
- **THEN** the delivery view identifies the current run, execution state and observed phase or pending phase
- **AND** at first active launch the parent makes the expected BB wake-up and exact terminal recovery discoverable in the view or initial acknowledgement
- **AND** the parent emits a supplied initial directive as a standalone line and sends no routine phase narration or successor directive
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while the phase continues independently

#### Scenario: The owner requests monitoring or status
- **WHEN** the owner explicitly requests ongoing updates in chat while a run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the Loop status and exact run details
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome
- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent gives the initial delivery receipt once and goes idle while active work continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** on the matching BB notice the parent runs `bb openspec-loop advance <completed-run-id> --json`, yields on ordinary active successors and reports any required intervention or final disposition once

#### Scenario: The bound run is already terminal
- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent uses exact status and the existing rules for advance, closeout and inspection, reports actionable or final outcomes and emits only a supplied initial directive

#### Scenario: An operation returns a terminal rejection without a worker

- **WHEN** start, advance or owner-authorized resume returns a reserved attempt with a proved no-worker rejection, including in an error response
- **THEN** the parent reports its exact run ID, phase, diagnostic and the held checkout, and emits only a supplied initial directive
- **AND** the receipt shows the rejected execution without a worker launch or active-worker wake-up expectation, and the parent uses only authorized controls for any follow-up

#### Scenario: Submission is still unproven
- **WHEN** start, advance or owner-authorized resume leaves submission pending, including after a lost acknowledgement
- **THEN** the parent reports the reserved run's ID, phase and held reason and emits only a supplied initial directive without asserting that a worker started
- **AND** if the operation's own response is lost, the parent inspects the handoff or known attempt using status and reports the saved reservation when found
- **AND** the parent does not resubmit, poll for a phase completion without evidence of active work, or infer rejection from a missing worker

#### Scenario: A completion notice repeats or a successor already exists
- **WHEN** a completion arrives after Loop has already advanced that run
- **THEN** the parent recognizes the saved successor or final disposition and keeps original failures attributable without another launch, repeated preview or duplicate routine report

#### Scenario: A lifecycle signal arrives early, repeats or is lost

- **WHEN** a lifecycle event arrives before attachment, is redelivered, or was missed during reload
- **THEN** Loop records or rechecks completion only for the exact attempt and the matching worker request and turn
- **AND** a wake-up sent by Loop to the original parent carries the exact immutable execution ID and cannot authorize a successor by itself
- **AND** when delivery is uncertain, saved completion remains inspectable and the owning parent can issue advance for that exact ID

#### Scenario: An exact terminal attempt is discovered without a delivered notice
- **WHEN** the owning parent inspects a terminal attempt during an authorized follow-through
- **THEN** it can use advance for that exact ID under the normal gates
- **AND** a one-off progress request stays passive and a missing notice causes no automatic resend or polling service

#### Scenario: Archival becomes visible before exact terminal evidence
- **WHEN** BB marks a worker thread archived before Loop can read the original terminal turn or matching queued cancellation
- **THEN** archival alone records neither a terminal outcome nor settlement
- **AND** when exact terminal evidence becomes available, callback or reload can record the first terminal outcome without overwriting a true terminal result or cancellation
- **AND** that terminal evidence can trigger at most one completion notice, and full writer settlement still governs continuation and release

#### Scenario: BB returns a completion notice sequence
- **WHEN** BB reports a sent completion notice with a non-null parent thread event sequence
- **THEN** Loop retains that sequence on the exact completed run and exposes it as `execution.notice.messageSequence` in that run’s status
- **AND** a reply concurrent with advance stays on the predecessor and leaves the single successor and its launch unchanged
- **AND** the sequence alone proves neither acceptance nor wake-up and grants no authority to advance or release the checkout

#### Scenario: The send has no usable sequence
- **WHEN** BB queues a notice, returns a null sequence or the send reply is lost
- **THEN** the notice has no recorded event sequence and the saved completion remains available for inspection and authorized advance
- **AND** Loop does not resend the notice or infer a sequence from nearby events

### Requirement: Open handoff closeout card
Loop SHALL show one compact closeout card above the parent composer listing each open handoff and active preparation by change name, distinct selector and single saved hold reason. Each open delivery SHALL provide a route back to its live view. Loop SHALL hide the card when nothing remains open.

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
- **AND** the card directs the parent to exact status using the saved selector, and details remain available through the existing CLI context boundary

### Requirement: Accepted evidence across phase runs
Loop SHALL retain accepted results by exact call throughout handoff retention and supply the latest accepted outcome of each phase to later phase workers. Each entry SHALL identify phase, run, attempt, call, worker and whether the accepted inputs still match. Historical inspection SHALL preserve attributable clearance refusals independently of current eligibility.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without serializing workspace or skill metadata, rechecks, prior evidence, the prepared brief or owner answers
- **AND** successful begin supplies the workspace, selected skills, rechecks, prior outcomes and genuine owner answers once for the call, preserving the order of actual owner answers

#### Scenario: A later phase run follows an Apply acceptance
- **GIVEN** an earlier phase run's accepted Apply outcome records checks that passed
- **WHEN** a later Verify or successor run requests clearance
- **THEN** the call receives that outcome with its phase, run, attempt, call and input match
- **AND** the call does not treat the absence of that evidence from planning artifacts as missing evidence

#### Scenario: Loop restarts between phase runs
- **WHEN** Loop reloads a pending handoff
- **THEN** the accepted evidence record is intact and the next worker receives it

#### Scenario: A continuation needs earlier calls
- **WHEN** Loop reconstructs a decision, repair, resume or continuation after later calls have replaced the latest result
- **THEN** Loop supplies the relevant saved outcomes, including destination, reasons, findings and checks, with the original call identities and input matches
- **AND** only a saved acceptance matching the exact call supplies accepted evidence
- **AND** status distinguishes the execution outcome from the full accepted phase result

#### Scenario: The prepared brief is clearance evidence
- **WHEN** the exact live Review or Revise worker for a prepared handoff receives successful begin clearance
- **THEN** it receives the exact original brief from the promoted preparation, including after reload
- **AND** recorded owner answers for that attempt remain separate and ordered, so the latest authorized direction on a criterion governs
- **WHEN** attachment is pending, the caller is refused, the assignment is for another phase, or the handoff has no promoted preparation
- **THEN** Loop supplies no original brief from the preparation in the phase response
- **WHEN** Loop builds worker launch arguments, delivery reports, diagnostics or forwarded phase evidence
- **THEN** Loop adds no brief content from the preparation
- **AND** saved worker results and authorized owner answers retain their existing transport

#### Scenario: History outlasts the worker context
- **WHEN** repeated permitted resumptions accumulate more than 48 accepted calls and a successor replaces the current result or clears a live refusal
- **THEN** exact owner inspection still returns the earlier call's accepted evidence or recorded refusal, even after reload
- **AND** a later blocker stays distinct from a prior acceptance
- **AND** workers receive bounded recent context plus required references, and retention alone grants no clearance, continuation or archive authority

### Requirement: Loop phase execution

Loop SHALL assign each reserved phase attempt an immutable run ID before dispatch and retain its predecessor and execution evidence with the handoff. It SHALL dispatch at most one BB worker in the pinned workspace and attach the exact worker before clearance. Loop SHALL use BB's inherited effective permission policy and SHALL require no Workflows plugin or new operator configuration.

#### Scenario: An eligible handoff enters Review

- **WHEN** the owner hands off an eligible change
- **THEN** the winning reservation permits one independent Review worker, with the frozen phase selection, inherited permissions and the pinned project and environment
- **AND** the reservation records the immutable run ID, owning parent, handoff, phase, call and direct predecessor when present
- **AND** the receipt identifies the run even before attachment and shows the exact worker only after attachment is verified

#### Scenario: Only first admission instructs the parent to emit a preview
- **WHEN** concurrent starts or preparation promotion reserve the first attempt
- **THEN** only the winning invocation includes `previewDirective` keyed by handoff in its JSON and corresponding formatted receipt, including on rejection or uncertain dispatch
- **AND** replay, inspection, advance and resume identify their exact attempts without repeating the instruction or adding a preview for a successor
- **AND** every applicable receipt preserves delivery and run identity, phase, execution state and attributable diagnostic without retransmitting the entire history

#### Scenario: The reservation winner receives a spawn acknowledgement

- **WHEN** the winning reserving invocation receives the worker identity from its single dispatch
- **THEN** Loop attaches that worker only to the same attempt, after verifying the exact call, owner, project, pinned environment and host, origin and selected execution
- **AND** the worker must still pass live clearance for that assignment before accessing the change
- **AND** an ID furnished by a later client or matching worker metadata alone cannot bind an attempt

#### Scenario: A worker reaches begin before attachment

- **WHEN** the worker requests clearance before its spawn reply has been attached
- **THEN** it waits read-only for a bounded interval or receives a held diagnostic, without access to phase evidence or authority to proceed
- **AND** only exact positive evidence can grant clearance for that call

#### Scenario: An ordinary thread or Workflows worker uses BB

- **WHEN** BB configures the agent tools for an ordinary project thread, a stock Workflows worker or a Loop worker
- **THEN** only the Loop worker is offered the phase tool for its assignment
- **AND** calling the tool still requires the live Loop attachment and dispatch evidence before phase authority is granted

#### Scenario: The owner or environment changes before dispatch

- **WHEN** an initial launch, resume, advance or eligible recovery of a never-dispatched reservation reaches dispatch after the parent is deleted, archived, moved outside the pinned project or environment, or the environment is unavailable, belongs elsewhere or runs on another host
- **THEN** Loop dispatches no worker, retains the claims and records the applicable diagnostic
- **AND** a failed lookup has the same effect, and an eligible explicit resume can complete a proven never-dispatched reservation after its lease expires

#### Scenario: The owner moves during spawn

- **WHEN** the parent moves after the final launch check and before the worker requests clearance
- **THEN** the spawn targets only the originally pinned environment, and clearance is withheld while owner or workspace identity differs
- **AND** the worker and any late reply remain attributable to the original attempt and exact replay creates no second worker

#### Scenario: Dispatch is rejected or uncertain

- **WHEN** authoritative evidence for the exact dispatch proves rejection before worker creation and proves no work can still dispatch for the attempt
- **THEN** Loop records a terminal rejection with the run ID, phase and diagnostic, preserves the predecessor evidence, and reports that no worker started
- **AND** ordinary explicit close or resume uses the existing gates for the recorded execution state
- **WHEN** worker creation or dispatch remains uncertain
- **THEN** Loop returns the same run ID and the reason it is held, preserves predecessor evidence and grants no clearance, ordinary release or resend
- **AND** lack of a reply, worker record or event cannot establish rejection or absence

#### Scenario: An accepted payload exceeds process argument limits

- **WHEN** a supported answer or saved result includes large or quote-heavy evidence
- **THEN** Loop preserves it in its recorded form and supplies it to the authorized worker through clearance without a process argument limit or a model-written copy

#### Scenario: The spawn reply is lost

- **WHEN** two invocations compete to start, advance or resume the same attempt and the winner loses its spawn reply
- **THEN** only the winner calls spawn and the other invocation inspects the same reservation
- **AND** Loop attaches only on independent evidence identifying the original dispatch and exact worker for the same attempt
- **AND** an ID hint, elapsed time, absence from an inventory, or a single surviving metadata match supplies no proof of identity or absence
- **AND** missing, ambiguous or conflicting evidence keeps the attempt visibly held with no clearance, additional spawn or automatic release

#### Scenario: An acknowledgement is saved before processing is interrupted

- **WHEN** Loop has durably saved the original worker acknowledgement and independent BB evidence matches the same attempt
- **THEN** an explicit recheck can finish binding without restarting work
- **AND** a late state change is recorded only against that execution and any owner stop or abandonment that already won remains effective

#### Scenario: An uncertain resume survives reload

- **WHEN** an in-flight resume has no exact binding after reload
- **THEN** Loop preserves the predecessor and holds the request for inspection with a concrete diagnostic and recheck action
- **AND** any later attachment requires exact evidence and preserves stop and quarantine rules

#### Scenario: A live reserver holds a reservation

- **WHEN** another start, alias replay, advance or resume reaches a reserved attempt before the reserving invocation's lease expires
- **THEN** only the reserving invocation can dispatch and the other invocation makes a passive inspection without revalidation or submission

#### Scenario: A crash separates reservation from launch

- **WHEN** the reservation lease expires and the reservation is proven never to have entered dispatch
- **THEN** only an explicit eligible owner resume using the matching ordinary or Verify-only form can revalidate and dispatch that reservation
- **AND** it keeps the original predecessor and checkpoint and withholds dispatch if owner identity, inputs, settlement or the matching resume form cannot be established
- **AND** start replays and advance only inspect, and elapsed time cannot authorize a resend when dispatch may have begun

#### Scenario: Predecessor work is unsettled on an expired reservation

- **WHEN** an eligible resume rechecks a never-dispatched reservation with a retained predecessor
- **THEN** any failed predecessor settlement check leaves the reservation unchanged and dispatches no worker
- **AND** after settlement and all other revalidation gates pass, the same reservation can dispatch once

#### Scenario: Workflows is unavailable

- **WHEN** an eligible owner runs Loop with Workflows unavailable
- **THEN** Loop uses its own phase path, progress and notices through confirmed native Archive and checkout release
- **AND** it makes zero calls to a Workflows runtime route

### Requirement: Attempt preview and progress

Loop SHALL show one live preview per delivery in ordinary chat, with an expandable ordered history and a single delivery details panel supporting exact attempt selection. The composer SHALL provide access to open deliveries even without the chat message. These views SHALL use saved facts. Worker navigation SHALL require verified attachment.

#### Scenario: The parent receives a launch receipt

- **WHEN** the winning start returns its first reservation, including a rejected or held launch
- **THEN** the receipt supplies the immutable run ID and a Loop-specific delivery directive which the parent emits once
- **AND** the preview follows that handoff and distinguishes execution state, typed failure and verified worker from acceptance and closeout
- **AND** when a request fails before reservation it produces no new attempt or preview

#### Scenario: A reserved attempt has no verified worker

- **WHEN** the selected attempt is awaiting attachment, has a proved no-worker rejection or remains held because the original dispatch is uncertain
- **THEN** its history entry and details show the exact saved state and available typed reason with worker navigation and Stop unavailable
- **AND** verified late attachment refreshes the same entry and details, with Stop available only for an eligible current active execution

#### Scenario: A preview survives reload and a later attempt

- **WHEN** a person selects an earlier attempt then a successor starts or the app reloads
- **THEN** the delivery summary follows current work while the explicit selection stays on that exact run, including a run without a worker
- **AND** unavailable or deleted workers leave saved evidence inspectable without substituting another worker or run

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
- **AND** the view uses the assignment label, including Repair where applicable, and preserves eligible Stop for the exact queue
- **WHEN** the execution settles
- **THEN** the view shows the saved typed outcome or blocker alongside the BB state, separates Archive confirmation from checkout release and never styles interruption as successful completion

#### Scenario: Panel Stop discovers newer execution evidence than its saved view
- **WHEN** a saved view still offers Stop and fresh evidence makes cancellation ineligible
- **THEN** Stop refuses without targeting another attempt or sending a cancellation
- **AND** a queued first message is a valid target only if a fresh event read after the queue read still shows no dispatch activity
- **AND** the view identifies the saved state and directs the parent to exact attempt status for current evidence

#### Scenario: The launch reply is lost
- **WHEN** a reservation is saved but the parent never receives its directive or the message is out of view
- **THEN** the owner can reopen the same delivery above the composer after reload or a long conversation without a second dispatch, start or message

#### Scenario: Revisions and repairs remain in one timeline
- **WHEN** Review leads to Revise and fresh Review, or Verify leads to Repair and fresh Verify
- **THEN** the summary shows completed phases and outcomes, current work with observed elapsed time and remaining checks conditional on the path taken
- **AND** expansion reaches every attempt in predecessor order with its exact run, call, phase label, available timing, outcome, refusal or later typed blocker and link to any available verified worker
- **AND** a missing, conflicting or cyclic predecessor makes the affected history visibly incomplete without inventing order or silently substituting current evidence

#### Scenario: A delivery waits or closes
- **WHEN** work finishes, awaits a decision, receives an answer, fails, stops or requires inspection
- **THEN** the view distinguishes those saved facts and applicable holds, and labels pending confirmation separately from proved settlement
- **AND** it distinguishes confirmed archive with a held checkout from actual release and shows the final disposition including owner closure without claiming unproved delivery

#### Scenario: Full evidence needs parent inspection
- **WHEN** a user needs the selected attempt's full evidence
- **THEN** the view offers an exact inspection request through the owning parent without requiring a user command or worker navigation
- **AND** local view RPC exposes only safe typed facts and identifiers, excluding question and answer content, prepared brief, result prose, raw diagnostics, permission details and workspace differences
- **AND** preparing a request neither sends it nor authorizes any action

### Requirement: Owner-visible closeout and execution status

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify execution status and the release of this handoff's checkout claim separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: The execution finishes with unresolved inspection

- **WHEN** the bound Loop run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the execution status separately and preserve access to the full discrepancies
- **AND** status reports the checkout as held and preserves the archive hold

#### Scenario: A historical Archive result still says it is waiting

- **GIVEN** Loop retains a historical Archive worker result or Loop still lists a recorded writer process while the current disposition is `inspection` and current status reports no settlement blocker
- **WHEN** the owning parent reports the outcome or monitors the completed run
- **THEN** the parent reports the current inspection reason and held resources as requiring owner action, and ends automatic settlement polling for that outcome
- **AND** the worker result remains available as historical execution evidence, and a recorded process identifier alone supplies no liveness or settlement conclusion

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the execution status, with no confirmed archive outcome

#### Scenario: Archive is confirmed before checkout release

- **WHEN** the owning parent inspects and the native invocation, the run, all its predecessors and their work are proven fully settled
- **THEN** Loop takes a fresh disk observation and immediately records the confirmed outcome if it proves the archive, before reporting it or attempting release
- **AND** Loop withholds further workspace write authority and releases the exact checkout claim and archive hold only after full settlement, so the checkout can be reused while the old outcome remains inspectable

#### Scenario: A writer becomes active after confirmation

- **WHEN** the second settlement check finds new writer activity after a matching observation has confirmed the archive
- **THEN** status and the parent report show the durable confirmation, the unreleased checkout and the concrete settlement blocker, and both claims remain held
- **WHEN** a later status check proves settlement and releases both claims
- **THEN** status and the parent report show the same confirmation and the released checkout, with zero further native archive invocations

#### Scenario: Archive confirmation overlaps a read-only reporting operation

- **WHEN** the native invocation has settled and the only unsettled operation is an active read-only reporting operation that BB can positively identify and fence
- **THEN** before observing and again before committing, Loop verifies authoritative evidence tying that exact operation to the run, attempt, call and worker, positive settlement of earlier foreground work in that worker, and an enforced fence against other write-capable activity through the commit
- **AND** if the fresh observation proves the archive and the same operation and fence still hold, Loop immediately records the confirmed outcome before reporting it
- **AND** the operation can finish reporting while status shows the durable outcome and the settlement blocker, the checkout claim and archive hold remain in place, and further workspace write authority is withheld
- **AND** Loop releases the exact checkout claim and archive hold only after full settlement, including settlement of the reporting operation

#### Scenario: Archive awaits writer settlement

- **WHEN** an Archive intent exists and the owning parent cannot yet prove full settlement
- **THEN** status and the parent report show the pending disposition, the settlement blocker when available, the held checkout and the separate execution status
- **AND** after settlement, a fresh observation determines whether the archive is confirmed or inspection is required

#### Scenario: Loop completion wakes the origin

- **WHEN** BB delivers an exact completion notice to the idle originating parent
- **THEN** the parent calls advance for that run ID, leaves ordinary successor progress in the delivery view and reports actionable holds or final disposition with inspection reasons, execution status and checkout release shown separately
- **AND** a proved rejection has no phase acceptance and cannot advance delivery
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same recorded run
- **THEN** the parent can replay the completed run ID and obtains the existing reservation or its recorded outcome, with no second submission or archive invocation for that completion
- **WHEN** a completion notice cannot be matched to a recorded attempt owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice

### Requirement: Exact execution failure attribution

Loop status and the originating parent's completion report SHALL identify the execution phase and preserve available execution and call errors. Reported verdicts, workers and errors SHALL be attributed to their exact attempt and call. A separate provider cause SHALL require BB evidence of which turn caused that failure.

#### Scenario: A worker fails inside Verify

- **WHEN** BB reports a structured provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the explicit resume or close controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** an accepted clean Verify is followed by a definitive failure before an Archive worker starts
- **THEN** status and the parent report identify the exact Archive run ID and phase without attributing the Verify worker or acceptance to it
- **AND** that attempt's delivery history entry shows the attributable rejection and no worker or call result
- **WHEN** dispatch might have created an Archive worker
- **THEN** Loop reports the same Archive run and its held reason without inferring that no worker started

#### Scenario: Outcome and execution have different meanings

- **WHEN** a worker turn completes with an escalated or stopped Loop outcome, or later BB worker evidence is unavailable after closure
- **THEN** status preserves the disposition, accepted outcome and closure evidence, with available execution status and any evidence gap reported separately
- **AND** the parent reports a provider failure only when supported by evidence for the exact attempt

#### Scenario: A generic execution failure has an attributable provider cause

- **GIVEN** retained evidence ties the exact failed run and call to its attached worker, the request and turn that produced the call's terminal failure, and that turn's provider error
- **WHEN** Loop reports status, the parent reports completion, or an ordinary resume refusal attributes that worker's failure
- **THEN** the report includes the provider cause with the failed run, call, and worker, alongside the exact execution and call errors

#### Scenario: A provider error belongs to another or unproven turn

- **WHEN** a provider event comes from a replacement or unrelated worker, a different turn, or an origin request whose link to the failed call is missing or ambiguous
- **THEN** the report preserves the available execution and call errors and omits the unproven provider cause

#### Scenario: Two turns on the same worker fail

- **GIVEN** the original request fails and an additional retry or continuation on the same worker fails with a different provider error
- **WHEN** BB evidence identifies the request and turn that produced the recorded attempt failure
- **THEN** Loop reports only the provider cause proven for that failure and accounts for the additional turn during settlement
- **WHEN** multiple turns could have produced the recorded failure
- **THEN** Loop preserves the execution error and omits the unproven provider cause

#### Scenario: The owner compares accepted checker rounds

- **WHEN** the owner inspects a delivery after Verify, Repair and Verify
- **THEN** status derives accepted rounds from existing evidence with phase, attempt, worker, call, destination outcome, reported finding locations and any stop reason
- **AND** sameWorkspace describes whether comparable checker fingerprints match and is null when that comparison is unavailable
- **AND** the display does not change routing, stored records or worker inputs, and a worker's reported location remains a claim

#### Scenario: One exact permission interaction blocks continuation
- **WHEN** an attributable native denial is visible before result acceptance, arrives after acceptance but before advance, or ends the turn without a result
- **THEN** advance, exact status and the parent report agree on the typed permission blocker, retaining the exact worker and available interaction ID and native remedy
- **AND** a later saved permission blocker appears in the attempt panel alongside the previously accepted outcome, with diagnostic details available through exact owner status
- **AND** when advance first observes the denial after acceptance, Loop retains it on the exact blocked attempt without a result replay and through a later eligible resume
- **AND** the attempt panel exposes only the typed permission blocker, while historical exact owner status retains the original interaction details
- **AND** the blocker never creates an answerable Loop scope decision or erases a saved judgment

#### Scenario: Failure classification is independent of diagnostic prose
- **WHEN** an exact BB failed completion has empty or changed diagnostic text, with or without a saved escalation
- **THEN** the report uses the completion kind for execution failure and independently preserves any saved outcome
- **AND** it establishes uniqueness among eligible terminal provider events before formatting their messages, and an ambiguous source is omitted
