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

#### Scenario: The parent chooses the scope at admission
- **WHEN** the owner commissions a complete delivery of the agreed plan or brief
- **THEN** the parent skill requests `start --continue-phases` for that delivery, including on promotion of its preparation
- **AND** only the winning admission can bind that grant to the handoff, originating parent, pinned project, environment, host, checkout, planning location and change
- **WHEN** start omits the option, including for a limited request
- **THEN** each eligible successor requires explicit parent action
- **AND** discovery, preparation, worker instructions, replay with different options, concurrent starts, aliases, views and notices cannot add or change a grant
- **AND** another delivery, even of the same change, needs its own admission and authority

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

#### Scenario: Delegated progress needs more settlement evidence
- **WHEN** a delegated attempt finishes with only matching settling progress
- **THEN** Loop dispatches nothing and hands that exact completion to the parent
- **AND** the parent can recheck advance serially only on matching progress for that attempt within the remaining ten-minute window
- **AND** a hard blocker, conflicting evidence or expired window ends these checks and preserves the claims

### Requirement: Three-destination phase outcomes
Loop SHALL accept a model phase result only as an object with `destination` equal to `next`, `iterate` or `escalate`, a nonblank `reason`, and optional `findings` and `checks`. Every `next` SHALL have zero findings; checker `iterate` SHALL have one or more; writer `iterate` is invalid. Loop SHALL validate the destination against the live phase, preserve the payload verbatim and use no prose for routing, permission, settlement or classification.

#### Scenario: A checker returns next
- **WHEN** Review or Verify returns `next` with zero findings and all code-owned gates hold
- **THEN** Review advances to Apply and Verify advances to Archive
- **AND** Loop stores the outcome and payload verbatim

#### Scenario: A checker returns iterate
- **WHEN** Review returns `iterate` with findings
- **THEN** Loop runs Revise, whose `next` returns to Review
- **WHEN** Verify returns `iterate` with findings
- **THEN** Loop runs Apply repair, whose `next` returns to Verify

#### Scenario: A writer returns next
- **WHEN** Revise returns `next` with zero findings
- **THEN** Loop runs a fresh independent Review
- **WHEN** Apply returns `next` with zero findings
- **THEN** Loop runs Verify

#### Scenario: A writer returns next with findings
- **WHEN** Revise or Apply returns `next` with a nonempty findings list
- **THEN** Loop returns a validation error to the same worker in the same call and records no result

#### Scenario: A writer tries to iterate
- **WHEN** Revise or Apply returns `iterate`
- **THEN** Loop returns a validation error to the same worker in the same call and records no result
- **AND** no successor phase is started

#### Scenario: A phase escalates
- **WHEN** any phase returns `escalate`
- **THEN** Loop records the outcome and ends the run with no successor
- **AND** the parent can read the complete payload verbatim

#### Scenario: A payload mentions a change without setting the destination
- **WHEN** a result mentions a plan revision or failure only inside `reason` or `findings`, while its `destination` is `next`
- **THEN** the text changes no routing, revision, retry or stop decision

#### Scenario: A contradictory checker result is rejected
- **WHEN** a checker returns `next` with one or more findings, or `iterate` with no findings
- **THEN** Loop returns the validation error to the same worker and records no result

#### Scenario: A worker sends unknown fields or the old verdict shape
- **WHEN** a result contains `kind`, `evidence`, `scope` or another field outside the strict schema
- **THEN** Loop returns a validation error to the same worker and records no result

#### Scenario: A decision or process report accompanies a non-escalation
- **WHEN** a worker sends `decision` or `processes` with `next` or `iterate`
- **THEN** Loop returns a validation error to the same worker and records no result

#### Scenario: Archive has no model destination to confirm success
- **WHEN** an Archive worker finishes running its helper or ends with an existing intent
- **THEN** only Loop's native disk observation and settlement proof can confirm the archive
- **AND** a model result from Archive can only report an escalation or block

#### Scenario: A worker separates the proposed action from the authority needed
- **WHEN** a worker submits an escalation with a decision, question, evidence, consequence and boolean `planRevision`
- **THEN** either `routine` or `scope` can request continuing under the existing plan or revising it, and neither request starts another phase
- **AND** a native `permission` request cannot request a revision or open a Loop decision
- **WHEN** the combination is invalid, an unknown field is present or the request accompanies another destination
- **THEN** the same live worker can correct it in the same call before any result is saved

#### Scenario: Delegation respects the checker limit
- **WHEN** an authorized settled checker returns a valid iterate with no stop and every other gate passes
- **THEN** Loop can dispatch only the fixed correction, followed on a qualified next by a fresh independent checker
- **AND** only the existing assessed native Review defect exception can permit Revise despite that specific assessment blocker
- **WHEN** progress stops, a result is invalid or absent, the phase escalates or a blocker prevents that transition
- **THEN** delegated execution starts no successor and the parent retains the exact outcome and evidence

### Requirement: Decisions and escalation outcomes

The owning parent SHALL resolve routine issues within approved scope and obtain explicit human direction for changed intent, criteria, consequential choices or new authority. Loop SHALL retain each decision and its original evidence through interruption and block dependent work until explicit, qualified resume delivers the answer to a fresh bound attempt. Material plan changes SHALL require Revise and independent Review.

#### Scenario: Worker needs fresh authorization
- **WHEN** a worker needs a new external write, additional permission, or a material scope decision
- **THEN** it returns `escalate` with the request; a routine/scope request uses `decision.kind`, and a native permission uses `decision.kind: "permission"` without creating an answerable Loop decision
- **AND** the parent identifies the requested action, why it is needed, and how the owner can answer
- **AND** a scope answer applies only to the exact pending run, attempt, and decision

#### Scenario: BB presents a native question
- **WHEN** a worker is waiting on a question presented through BB's native interaction flow
- **THEN** the parent links to the original interaction and the loop waits for BB's recorded resolution
- **AND** BB delivers the owner's answer to the waiting worker turn

#### Scenario: BB presents a permission interaction
- **WHEN** BB presents a native approval for a worker action
- **THEN** BB presents the approval in the original worker and the operation waits for BB's resolution
- **AND** Loop identifies the exact worker and its native interaction. The human uses the original interaction to approve or deny the action, and a Loop scope answer cannot resolve it.

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** a checker reports `iterate` after repair against the same checked workspace fingerprint, even with entirely different wording, or the bounded review budget is exhausted
- **THEN** Loop forces a stop before another repair or Archive, preserves the outstanding findings, and hands the result to the parent

#### Scenario: Apply retries while a decision is outstanding
- **GIVEN** Loop recorded a pending decision during a clearance request or when accepting an `escalate` result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance for every non-escalation phase and denies `advance`, and an earlier skill delivery cannot authorize new Apply work
- **AND** for a valid result submitted under an existing clearance, Loop preserves the submitted result and any valid process reports, records the blocker separately, and records zero new applied snapshots

#### Scenario: A pending decision blocks advance
- **WHEN** any non-escalation phase or `advance` is requested while a decision is pending or answered but unconsumed
- **THEN** Loop refuses clearance or reserves no successor until all governing decisions are answered and an explicit resume naming the exact set passes its checks

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** if no revision is required and all resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: An Apply or Repair completion has plan drift
- **WHEN** Apply or Repair submits a valid `next` result and Loop observes drift in planning content other than checkbox state or in relevant main specs against the reviewed inputs
- **THEN** Loop preserves the accepted `next` result and records the observed difference separately
- **AND** Loop does not automatically route to Revise, retry Apply, or advance to Verify or Archive. It requires a human scope answer through the parent, and Verify remains ineligible until Revise and fresh independent Review clear the plan

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports `iterate`
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or successor attempt
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid `next` result with zero findings remains eligible on the same inputs

#### Scenario: An answered routine decision is carried into clearance
- **WHEN** an authorized parent resolves a routine clarification within the agreed scope and the fresh eligible worker receives the saved answer
- **THEN** clearance preserves its routine decision kind and separate source link, with the chosen operation separate from that authority
- **AND** material scope changes and irreversible choices require explicit human direction conveyed by the owning parent, and BB handles native authority in its original interaction
- **AND** Loop records the exact parent action and target, with no independent proof of human identity from that record

#### Scenario: A reconnect test is missing
- **WHEN** Apply escalates before editing artifacts because the plan omits a case for the agreed reconnect behavior
- **THEN** the parent checks the applicable brief, approved criteria, evidence and previous answers and can resolve a routine revision without a human response
- **AND** the plan changes only in Revise after settlement and qualified resume

#### Scenario: A proposed correction would change reconnect behavior
- **WHEN** a routine request turns out to require a choice between materially different behaviors
- **THEN** the parent elevates it to require human direction and presents the question, evidence, alternatives, consequences and a recommendation, allowing a custom answer
- **AND** Loop preserves the original request, records the elevation and refuses a parent-only answer or downgrade
- **AND** silence confers no authority, and changing agreed behavior requires revision and independent checks

#### Scenario: An unexpected issue has no structured question
- **WHEN** the current completed call has an accepted escalation without a decision or a saved pre-intent blocker needing judgment
- **THEN** the parent can inspect it and open a routine or human decision linked to that exact source without replacing any verdict
- **AND** an unresolved escalation stays held, and a cause described only in prose cannot create a decision or select a phase
- **AND** a missing result alone, permission, settlement problem, owner stop or uncertain dispatch supplies no such authority

#### Scenario: A proposed revision coincides with drift
- **WHEN** Loop independently detects unexplained changes to reviewed plan meaning or relevant canonical specs after implementation starts, including alongside a routine answer or request
- **THEN** the observed drift requires its own explicit human direction and recheck of those inputs, even if the files are later restored
- **AND** an intended revision cannot authorize the drift or displace outstanding evidence

#### Scenario: An Apply answer precedes a separate drift decision
- **GIVEN** a routine Apply question on the current attempt, answered or still pending
- **WHEN** Loop detects drift requiring human direction before reservation
- **THEN** Loop retains both decisions with their own sources, answers or pending states and the observed drift fingerprint across reload
- **AND** the earlier resume naming the routine decision alone remains ineligible even after the human answers
- **AND** only a qualified revision naming both decisions once each can consume both resolutions atomically with one Revise reservation
- **AND** a changed drift fingerprint at resume, dispatch recovery or first clearance preserves the hold and prevents the affected action
- **AND** on matching inputs the eligible worker receives both answers in saved order even if the request listed them in reverse

#### Scenario: An unchanged escalation repeats
- **WHEN** a fresh call reaches the same unresolved source and checked inputs and the parent proposes the same operation again
- **THEN** Loop identifies the prior attempt and refuses repeated unchanged continuation even if wording or decision identifiers differ
- **AND** the parent must change approach within authority or stop, and cycling through answers or revisions cannot create an unbounded repair path

#### Scenario: An unfamiliar choice needs a human response
- **WHEN** investigation of an existing decision establishes a material choice or missing human authority
- **THEN** the owning parent presents that human decision once in its conversation, using the saved question and relevant context, useful alternatives with consequences, a recommended option with reasons and room for a custom answer
- **AND** the form identifies the exact delivery, attempt and decision and an unfamiliar topic requires no new decision category
- **AND** the parent resolves a novel issue within agreed terms or an ordinary revision without a human interaction
- **AND** neither a recommendation nor silence supplies a response, and waiting starts no successor, archive or release

#### Scenario: The person selects an option or writes an answer
- **WHEN** BB returns one valid selection from the saved options or a nonblank custom response for the current presentation
- **THEN** Loop saves that selection with its original meaning or the exact submitted text, presentation reference, source and time against the decision before acknowledging receipt to the parent
- **AND** the parent receives a reference and can inspect the original through exact owner status
- **AND** receipt alone leaves the decision unresolved and grants no operation, permission or phase

#### Scenario: The response needs clarification
- **WHEN** the parent cannot establish the intended outcome from the response
- **THEN** it keeps the original response and asks a focused clarification linked to it before resolving that decision
- **AND** only the current response can complete the resolution, which retains the relevant human words separately from the parent's interpretation
- **AND** the conversation and all responses remain attributable in order, with only one governing resolution for that decision

#### Scenario: The composer interaction ends without a proven response
- **WHEN** the person cancels, the interaction times out, is aborted, fails or is interrupted by disposal or restart before a valid receipt is saved
- **THEN** Loop keeps the decision pending, shows what is known and requires owner inspection before another presentation
- **AND** neither a timeline row, lost acknowledgement, nearby message nor automatic tool failure is an answer
- **AND** where the renderer is unavailable the owning parent can obtain and record explicit free text in that conversation under the same decision and authority checks without a competing live request

#### Scenario: A decision suspends delegated progress
- **WHEN** a decision is required in a delegated delivery
- **THEN** Loop suspends delegated transitions and preserves the exact attempt and required independent checks
- **AND** an answer, receipt, interpretation, delayed completion or grant alone starts no work
- **WHEN** the owning parent explicitly resumes within the admitted scope and all decision and launch checks pass
- **THEN** the sole successor records that continuation against the exact predecessor, complete governing decisions and selected operation
- **AND** only a still-authorized grant can carry forward to that attempt, with fresh independent checks after a revision

### Requirement: Parent completion and advance

The originating parent SHALL emit the first admission's delivery directive once on receipt, including for a workerless attempt. It SHALL use exact completed IDs for parent advances and yield quietly on ordinary active work. It SHALL inspect held launches passively and report actionable holds, decisions, requested updates and the final disposition.

#### Scenario: An active run is bound
- **WHEN** start, advance or owner-authorized resume returns a Loop run that is queued or running with a verified attached worker
- **THEN** the delivery view identifies the current run, execution state and observed phase or pending phase
- **AND** at first active launch the parent makes the applicable parent wake-up conditions and exact terminal recovery discoverable in the view or initial acknowledgement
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
- **AND** on a matching completion notice requiring advance the parent runs `bb openspec-loop advance <completed-run-id> --json`, yields on ordinary active successors and reports any required intervention or final disposition once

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

#### Scenario: A decision tool detaches and later reports a response
- **WHEN** BB reports that the question is waiting
- **THEN** the parent can yield without holding a command open, polling or asking again
- **WHEN** BB delivers a result into an active turn or starts a new parent turn
- **THEN** the parent inspects that exact decision, checks the saved receipt and interprets the response before requesting any continuation
- **AND** a missing, repeated or late message cannot substitute for a saved response, a phase completion or authorization to resume
- **AND** the parent explicitly resumes eligible work and handles subsequent exact completions under the applicable continuation authority without requiring the person to run a command or restart delivery

#### Scenario: An ordinary delegated successor starts
- **WHEN** a fresh qualified completion results in a single verified delegated launch
- **THEN** Loop records the reason for omitting the routine parent notice against that predecessor, and the parent need not call advance or relay progress
- **AND** duplicate events and later inspection cannot turn that omission into another launch or routine notification
- **AND** an already claimed send and its actual receipt remain attributable to their original attempt

#### Scenario: A delegated transition needs the parent
- **WHEN** a verified completion requires parent action, including failed execution, a decision, blocked progress or final Archive reconciliation
- **THEN** Loop uses the existing bounded notice for that exact run to the originating parent
- **WHEN** a reserved successor is rejected, held or has uncertain dispatch without a verified worker to report completion
- **THEN** Loop surfaces the exact successor and reason once to the owning parent and in delivery progress, even if no subsequent worker event can occur
- **AND** a launch hold identifies the inspection target without inventing a terminal event, worker, acceptance or authority to resend
- **AND** uncertain notification delivery remains inspectable with no repeat send for the same notice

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

- **WHEN** an initial launch, resume, parent or delegated advance or eligible recovery of a never-dispatched reservation reaches dispatch after the parent is deleted, archived, moved outside the pinned project or environment, or the environment is unavailable, belongs elsewhere or runs on another host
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
- **THEN** only an explicit eligible owner resume using the matching ordinary, Verify-only or decision form can revalidate and dispatch that reservation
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

#### Scenario: A decision was consumed just before launch failed
- **WHEN** a reserved decision successor expires before it entered dispatch
- **THEN** only explicit recovery targeting that reservation with its original decision set and operation can dispatch it once after revalidating its inputs, answers, predecessor and all launch gates
- **WHEN** a decision successor instead has proven terminal rejection before worker creation
- **THEN** an eligible explicit recovery of that exact rejected attempt carries the same decision set and operation into one fresh reservation after settlement
- **AND** neither route reconsumes any decision or loses an answer before first eligible clearance, and an uncertain dispatch permits neither route

#### Scenario: BB configures the parent decision tool
- **WHEN** BB configures an eligible project conversation, including a supported non-root owning parent
- **THEN** the parent can request a decision interaction and still needs exact ownership and a pending human decision to use it
- **AND** Loop and Workflows workers lack the parent decision tool, and the parent gains no phase tool or worker authority

#### Scenario: A delegated reservation survives interruption
- **WHEN** execution is interrupted before launch, after entering dispatch or while binding a delegated successor
- **THEN** reload preserves its direct predecessor, authority, launch evidence and applicable claims without starting work
- **AND** only an eligible explicit parent resume can recover a proven never-dispatched expired reservation under its original gates
- **AND** an exact saved acknowledgement can support verified attachment, while an unknown spawn outcome permits no second call

#### Scenario: The current proof changes around delegated dispatch
- **WHEN** a competing start, orphan acceptance, conflicting partial dispatch, mismatched provider session, lost authority or changed prerequisite invalidates qualification before reservation or dispatch commits
- **THEN** Loop refuses the stale action, retains conflicts and claims, and starts no worker through that action
- **WHEN** a conflict appears after entry to BB
- **THEN** late evidence stays on that exact attempt, no second spawn is made and a stale grant cannot clear the worker
- **AND** compatible observations, retirement with complete proof and unrelated notice or cleanup replies preserve the eligible single successor and the original receipts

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

#### Scenario: A decision can be answered from the delivery
- **WHEN** the current delivery needs a human response
- **THEN** the same widget points the person to the original interaction in the owning parent composer, making its location clear even when direct focus is unavailable
- **AND** the Answer action provides navigation or guidance only and cannot create, submit or resolve an interaction
- **AND** the widget distinguishes awaiting input, response received, resolution recorded, resuming, blocked work and completed delivery across reload, preserving the decision history on the original attempt
- **AND** a stale selection or missing interaction cannot direct the person to answer a different decision

#### Scenario: Follow delegated phases and recovery in one view
- **WHEN** a delivery progresses by delegation, pauses for a decision, resumes or encounters a launch hold
- **THEN** the same preview and details identify the applicable continuation mode, parent action required and exact attempt outcomes, including the source of each successor
- **AND** reload preserves ordered history, selected attempt and verified worker navigation without another directive, dispatch or disclosure of private decision evidence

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

#### Scenario: The parent inspects the delivery after an interrupted question
- **WHEN** the owner requests exact status during a question or after a result, interruption, successor reservation or closeout
- **THEN** the record distinguishes presentation, cancellation or unresolved receipt, saved response, interpretation, reservation and delivery to the eligible worker where established
- **AND** an outstanding question stays attributable to the original attempt through retention, separately from current execution and final disposition

#### Scenario: Inspect how an attempt started
- **WHEN** the parent inspects a delivery or exact earlier run after a delegated transition or hold
- **THEN** status identifies the admitted authority, current availability of continuation, direct predecessor, trigger, launch evidence and applicable notice disposition, distinguishing an intentional omission from a missing receipt
- **AND** an Archive worker launch or exit cannot establish native authorization, confirmation or checkout release
- **AND** the parent reports final disposition once after the applicable settlement and disk checks, identifying any inspection and held resources separately

### Requirement: Parent-authorized phase transitions

Loop SHALL run one phase per authorized attempt and choose each successor from the fixed rules for the saved outcome, qualified recovery or explicitly resolved exception. Worker prose and copied receipts SHALL confer no authority. Only the parent or one qualified fresh completion under its recorded grant SHALL initiate a fixed transition. The parent SHALL retain exception handling and closeout.

#### Scenario: A saved acceptance survives a lost worker reply

- **WHEN** Loop saved a valid acceptance for the exact current run, attempt, call, worker and phase, and the worker's later text or tool response was missing, altered or lost
- **THEN** Loop uses the saved acceptance after validating it and proving settlement and current inputs
- **AND** a terminal worker event without an acceptance confers no transition

#### Scenario: Entry to each phase is fixed
- **WHEN** Loop advances an eligible accepted phase
- **THEN** Review `next` enters Apply, Review `iterate` enters Revise, Revise `next` enters Review, Apply `next` enters Verify, Verify `iterate` enters Apply repair, and Verify `next` enters Archive
- **AND** the worker assignment names only that fixed phase

#### Scenario: Only the current acceptance for the exact call is used
- **WHEN** a worker submits a result that fails validation before acceptance
- **THEN** the same live call can correct the result under the existing authority and validation gates
- **WHEN** the worker repeats an accepted result for the exact call, including after a lost reply or during an overlapping submission
- **THEN** Loop keeps one authoritative acceptance and returns the saved acknowledgement for an identical submission
- **AND** a different submission for that call cannot supersede the verdict, create another checker round, clear its stop or overwrite its decision
- **AND** any independently observed blocker or eligible process evidence remains available under its own gates and confers no continuation authority
- **AND** advance revalidates the saved result and requires the exact run, attempt, phase, call and worker

#### Scenario: The completed run is not the current binding
- **WHEN** `advance` receives a run ID that does not match the handoff's exact reservation, owner, project, pinned environment, attempt and predecessor
- **THEN** Loop starts nothing and preserves the binding and claims

#### Scenario: A repeated or overlapping advance
- **WHEN** completion handling or `advance` is repeated for the same completed run
- **THEN** at most one successor is reserved and dispatched
- **AND** a delayed notice cannot advance a newer run

#### Scenario: A settled Review worker retires during overlapping advances
- **GIVEN** Loop has accepted Review `next`, worker identity and settlement are established, and all other continuation checks pass
- **WHEN** two advances overlap and the Review worker becomes archived during discovery with complete evidence
- **THEN** exactly one Apply successor is reserved and dispatched, and the checkout claim stays with the handoff

#### Scenario: Lifecycle handling confers no delivery authority

- **WHEN** a lifecycle event arrives, the plugin reloads, or an active attempt remains open
- **THEN** Loop can record or reconcile execution facts, invalidate its UI, notify the parent and clean up its exact retired worker
- **AND** these observations confer no grant, clearance, verdict, owner decision, resume, native authorization, archive reconciliation or release
- **AND** without both a previously granted continuation and a fresh eligible completion, lifecycle handling cannot submit work or progress the phase
- **AND** the owning parent can explicitly inspect and advance the exact completed attempt under the usual gates

#### Scenario: Checker progress survives successor attempts
- **WHEN** a checker returns `iterate` and Loop starts the corrective phase as a later attempt
- **THEN** the checker's round count, repair state and last checked fingerprint are preserved across that transition, ordinary and Verify-only resume, answers, revisions and reload
- **AND** eight rounds, or a repeated finding after a repair on the same fingerprint, forces a stop with the findings preserved
#### Scenario: A failed dispatch does not reuse an earlier acceptance
- **WHEN** a successor records a terminal no-worker rejection or a held and uncertain launch while the previous phase still has a saved acceptance
- **THEN** an exact `advance` for the successor reports its recorded outcome without using the predecessor's acceptance
- **AND** a repeated advance for the predecessor returns the same saved successor and never dispatches it again

#### Scenario: A saved stop or contradictory result cannot advance
- **WHEN** the saved acceptance has a stop, blocker for the proposed destination, pending decision, unchecked revision before Apply, checker-progress stop or invalid destination/findings combination
- **THEN** `advance` reports the blocker and reserves no successor

#### Scenario: A Review finding requires further plan repair
- **WHEN** independent Review returns `iterate` on an owner-authorized revision or a plan with defects reported by native reassessment
- **THEN** after the normal clearance and progress checks Loop routes the finding to Revise and requires independent Review again before Apply
- **AND** an unavailable native reassessment stops the run even on `iterate`

#### Scenario: Archive intent is reconciled before a transition
- **WHEN** the completed run is an Archive run with an existing intent
- **THEN** `advance`/status reconciles the intent from disk observation and settlement before considering any model payload
- **AND** any saved escalation payload remains visible in the report

#### Scenario: A stopped checker judgment is replayed after an unchanged repair
- **GIVEN** Review follows Revise or Verify follows Repair on the same checked fingerprint
- **WHEN** the fresh checker submits iterate and repeats the submission
- **THEN** Loop counts that checker once, keeps the stop and findings, and reserves no repair or Archive through advance
- **AND** the existing eight-round bound and eligibility of a fresh clean judgment apply

#### Scenario: The parent chooses a revision
- **WHEN** a qualified decision resume chooses revision, including from Apply, Repair, Verify or before Archive intent
- **THEN** Loop enters Revise on the same handoff and requires fresh independent Review, Apply and fresh independent Verify before Archive
- **AND** conclusions depending on the old plan or superseded direction become ineligible, including direct Verify and any earlier archive assessment, while exact prior evidence, grants, patch and task history remain inspectable

#### Scenario: The parent chooses a clarification
- **WHEN** all governing answers permit continuing with intact prerequisites
- **THEN** Review receives a fresh independent Review, Revise resumes its pending correction, and Apply or Repair needs valid independent Review and accounted partial edits
- **AND** a Verify clarification requires a matching accepted Apply and unchanged reviewed inputs and starts a fresh independent Verify without using failed-Verify recovery
- **AND** changed dependencies require the earlier affected work and fresh checks, and missing proof keeps the claims held
- **AND** the parent selects an operation and cannot nominate a target phase

#### Scenario: A problem arises before native intent
- **WHEN** a clean Verify has a native archive assessment blocker or Archive escalates before intent
- **THEN** the parent can open or resolve a decision on the exact source, and continuation requires applicable clean Verify evidence, a current successful native assessment and the normal archive gates
- **AND** once intent exists, only settled reconciliation or explicit inspected resolution can close out the handoff, with no plan editing, further helper or new phase

#### Scenario: The owner restarts a stopped checker
- **WHEN** the owner explicitly directs a new round for the exact run stopped on unchanged repair or the eighth finding
- **THEN** only that stopped checker's budget can restart, with previous findings and evidence preserved and all applicable checks still required
- **AND** a routine resume cannot start new rounds or bypass the stop, and an eligible clean judgment can still progress on unchanged inputs

#### Scenario: A fresh completion qualifies for one transition
- **GIVEN** the current attempt carries its owning parent's active grant for this delivery
- **WHEN** the exact worker settlement callback or immediate original post-attachment check establishes a fresh successful completion, including completion during spawn
- **THEN** Loop can request one fixed successor using the same acceptance, transition, input and settlement rules as parent advance
- **AND** it revalidates the run, attempt, call, phase, attachment, worker, original dispatch, acceptance, identity, claims, permissions, frozen selections, skills, snapshots, decisions, progress, outstanding work and full predecessor settlement
- **AND** qualification uses current governing evidence at reservation, before external dispatch and at live clearance as applicable
- **AND** concurrent event and explicit parent advance share one reservation and one possible dispatch, with every loser inspecting the recorded outcome
- **AND** each later phase needs its own independent proof and trigger

#### Scenario: No fresh eligible completion is available
- **WHEN** a signal is missed, stale, duplicated, ambiguous or encountered only through inspection, startup, reload, history, cleanup or a user interface
- **THEN** those paths cannot dispatch work, renew a grant or start polling
- **AND** a missed transition is recoverable through exact parent inspection and qualified explicit action
- **WHEN** execution fails even with a saved acceptance, or settlement, identity or inputs remain unproved
- **THEN** delegated dispatch is withheld and the parent retains existing qualified recovery, including use of a valid acceptance after a lost reply

#### Scenario: Delegation ends at Archive dispatch
- **WHEN** an eligible clean Verify leads to Archive under the grant
- **THEN** the grant permits one Archive worker launch and gives no authority for a native invocation or checkout release
- **AND** the exact cleared worker still needs foreground authorization with verified tasks, assessment, current inputs, binary, destination, durable intent and shared root hold
- **AND** an existing intent ends normal routing and only the owning parent's settled reconciliation or explicit inspected resolution can close it

### Requirement: Owner controls for Loop execution

Loop SHALL apply owning-parent context and exact target checks to parent CLI controls, including start, stop, questions, answers, advance, resume, close, release and resolution. Advance SHALL progress only from an exact completed attempt's saved acceptance. Continuation and resume SHALL require the applicable current-input and settlement checks. External cancellation SHALL be confined to its execution.

#### Scenario: Parent controls receive BB CLI context

- **GIVEN** BB 0.52.0 passes request-supplied thread context to the plugin CLI under its local access policy
- **WHEN** a parent command addresses a delivery or preparation
- **THEN** Loop checks the supplied context against its recorded owner and applicable project, environment and exact target before exercising authority
- **AND** a missing, worker or different parent context cannot exercise the owner's authority even when the target ID is correct
- **AND** the operator guidance documents that this coordinates cooperating participants and does not authenticate thread identity against a local client that can forge the CLI context

#### Scenario: Inspect a running or paused change
- **WHEN** the owner requests status
- **THEN** the result identifies the change, phase, attempt, responsible child, latest outcome, and any blocker or pending decision

#### Scenario: Stop while work is active
- **WHEN** the owner stops a run
- **THEN** Loop records the owner stop, then requests cancellation only for an individually verified original active turn or exact queued first message, and the parent reports the recorded outcome
- **AND** the workspace remains claimed until all loop-owned work is confirmed quiescent, and an unresolved archive intent continues to protect the shared main-spec root during inspection

#### Scenario: A worker or another parent attempts to control the run
- **WHEN** a worker or another parent attempts an owner-only Loop control operation
- **THEN** Loop rejects the operation and preserves the handoff and its write authority

#### Scenario: External cancellation and subsequent worker activity

- **WHEN** an external client cancels the exact worker or BB later attempts a retry or continuation on that worker
- **THEN** Loop attributes the interruption to the execution and preserves its claim and unresolved intent
- **AND** the additional turn receives no Loop clearance or write authority, and only an eligible explicit owner resume can authorize a fresh worker

#### Scenario: Reload or duplicate completion
- **WHEN** the plugin reloads with an active child, or a delayed or duplicate result arrives
- **THEN** the parent consults Loop status and BB worker evidence, and each notification of confirmed closeout refers to the same durable handoff outcome, including after loss of a delivery acknowledgement
- **AND** repeated notifications may repeat the report and issue zero additional Archive commands
- **AND** uncertain execution is surfaced before retrying a write or starting a second worker for it

#### Scenario: A writer turn is delivered again or out of order
- **WHEN** a queued, resent, or retried writer turn begins
- **THEN** it checks the scope and current inputs of the workflow assignment before editing
- **AND** uncertain earlier work requires inspection before a fresh write

#### Scenario: A writer reports while background work is active
- **WHEN** a writer reports completion and its turn settles while a known write-capable subprocess remains live or uncertain
- **THEN** the loop retains the workspace claim and waits for the work to settle before advancing or releasing ownership

#### Scenario: An idle bound worker still has work
- **GIVEN** the bound execution is recorded as terminal and a worker appears idle
- **WHEN** the owner requests ordinary resume while the worker has queued delivery or retry, an interaction pending or resolving, active background work, or an unsettled foreground command
- **THEN** Loop identifies the blocking run, call, worker, and available activity details
- **AND** Loop preserves the handoff and its claims, records no scope decision or attempt reservation, and submits zero Loop runs

#### Scenario: An older or replaced worker remains unsettled
- **GIVEN** the attached worker is settled and an earlier worker is attributable to the bound run or a recorded predecessor, including an unexpected hidden or archived worker
- **WHEN** the owner requests ordinary resume and the earlier worker or a process it previously reported is still live or cannot be proven settled on the pinned host
- **THEN** Loop reports the implicated run, call, worker, and available process or activity evidence, retains the claims, and makes no resume mutation or submission

#### Scenario: Ordinary resume cannot establish complete execution coverage
- **WHEN** ordinary resume encounters an incomplete, conflicting, or nonterminal execution history, uncertain worker inventory, missing call, worker or retry provenance, or missing prior writer or process evidence
- **THEN** Loop identifies the gap and the implicated run, call, or worker when known, retains the claims and saved evidence, and makes no resume mutation or submission

#### Scenario: BB reports a failed worker whose execution is still uncertain
- **GIVEN** an attached worker's recorded call is terminal and the worker reports `error/error`, even after BB archives the worker or reports that a stop completed
- **WHEN** the owner requests ordinary resume without independent proof that the worker and its work have settled
- **THEN** Loop identifies the worker and the settlement blocker, preserves the claims, and makes no resume mutation or submission
- **WHEN** the worker later appears idle and a foreground command from the failed turn still lacks settlement evidence
- **THEN** Loop reports the unmatched foreground operation and still makes no resume mutation or submission
- **AND** settlement inspection leaves worker and task control to the owner

#### Scenario: A previously failed worker later settles
- **GIVEN** complete evidence accounts for the exact bound terminal attempt, all direct predecessors, their calls and workers, and proves all their work and processes settled
- **WHEN** the owner explicitly requests ordinary resume and the other submission checks pass
- **THEN** the winning reservation can submit once through the eligible ordinary route and retains the original failed call in its ancestry
- **AND** the preserved failure remains inspectable when a later clean verification and settled native archive allow the checkout to be released and reused

#### Scenario: Resume uses status for a handoff outside ordinary submission
- **WHEN** the owner requests resume of an unresolved unbound dispatch, a closed handoff or a handoff with archive intent
- **THEN** Loop uses the existing owner status or archive reconciliation path and submits zero Loop runs
- **AND** only the matching explicit resume of a proven never-dispatched reservation can complete that reservation's original launch

#### Scenario: The owner explicitly resumes after a proved no-worker rejection

- **WHEN** the owner requests ordinary resume of a terminal rejected attempt without a decision awaiting delivery and its exact rejection proves no worker was created and no work can still dispatch
- **THEN** Loop applies the existing resume eligibility, input and full predecessor settlement checks
- **AND** an eligible resume reserves a fresh attempt and keeps the rejected attempt and diagnostic inspectable
- **AND** a rejection alone cannot qualify for Verify-only resume, advance delivery or resend the original spawn

#### Scenario: An archived failure has no verdict
- **GIVEN** a failed live call and its exact attached archived worker in `error/error`, without a saved continuation acceptance
- **WHEN** a unique accepted request and terminal failed turn explain the recorded failure and the shared proof accounts for worker identity, dispatch, retry and restart closure, operations, queues, interactions, tasks, terminals and processes
- **THEN** the worker qualifies as settled for successor clearance, explicit owner resume and checkout release without an accepted verdict
- **AND** Loop preserves the failure, invents no verdict and sends no worker message, retry, stop, archive or unarchive command to establish settlement
- **AND** missing, conflicting or changing worker evidence, an unresolved earlier or replacement worker or a possible later dispatch still blocks

#### Scenario: A stop competes with continuation

- **WHEN** an owner stops during a check, submission or outage, even with a peer archive hold
- **THEN** Loop persists the owner stop before requesting cancellation, blocks further clearance and transition, and retains the claims
- **AND** a late binding is recorded for inspection and cancellation only, and only explicit eligible owner resume can restart delivery
- **AND** while no worker is attached there is no worker target for cancellation, and a proved rejection needs no worker cancellation
- **AND** Loop records a pending cancellation with an exclusive bounded claim tied to the exact attempt and worker before dispatch and records acknowledgement only when BB answers
- **AND** a failed or uncertain cancellation leaves the owner stop in force with its diagnostic, and any existing explicit owner recheck can target only the same worker with fresh proof that the original turn is still running
- **AND** concurrent requests send at most once while the claim is active, an acknowledged cancellation is not resent, and a late response or stale read cannot replace or clear newer state
- **AND** status reports the cancellation state and shows the retry command only for an eligible pending request without an active claim

#### Scenario: Work stopped partway through edits
- **WHEN** an interrupted Review, Revise, Apply or Repair leaves no reusable result and the owner resumes after full settlement
- **THEN** Loop preserves partial edits and outstanding findings, compares the live plan, task state and implementation with the last trusted inputs and routes through fresh independent Review or required Revise and Review
- **AND** the next writer accounts for partial work before editing, with changes outside authority or uncertain effects held as an owner decision
- **AND** a checkbox alone never proves implementation or authorizes archive
- **AND** a result saved before the worker reply was lost is reused only from Loop's exact saved acceptance, and otherwise a fresh independent assessment runs

#### Scenario: Reassessment is interrupted again
- **GIVEN** an Apply that checked a box and partially edited the implementation, then failed without a verdict
- **WHEN** a new owner-authorized Apply attempt or the fresh Review is also interrupted before a reusable result and the owner resumes again after a reload
- **THEN** the resumed attempt keeps the original interruption, the inputs last trusted before the first untrusted write and the outstanding findings, and the next writer still inspects the existing diff first
- **AND** the newly checked box is not treated as proof, and a fresh independent Verify remains required before archive
#### Scenario: Review follows an interrupted writer
- **WHEN** a Review follows an interrupted writer
- **THEN** Review `next` is its judgment that the remaining work is acceptable and in scope; Review returns `escalate` for uncertain or out-of-authority effects
- **AND** Loop independently applies its observed plan/main-spec drift veto, snapshots and native assessment

#### Scenario: An exact cancellation returns a reply or times out

- **WHEN** BB acknowledges an exact stop requested by the owning parent
- **THEN** the CLI reports the actual response for that invocation with the current handoff status, without inferring settlement or replaying an older acknowledgement
- **WHEN** the worker stop returns an error or the call does not answer
- **THEN** the command reports the failed or uncertain cancellation and keeps the owner stop effective even when the server has no Node or BB CLI on its PATH

#### Scenario: The exact Stop target can be verified during an inventory outage
- **GIVEN** Loop has the original dispatch acknowledgement for an individually verifiable active or queued child
- **WHEN** owner Stop cannot list the full project worker inventory
- **THEN** Loop persists the stop and can attach the exact child for cancellation only and claim one cancellation of that worker, including when an eligible exact child is bound late
- **AND** absent or conflicting individual proof yields no guessed target, and clearance, continuation and release still require their full proofs

#### Scenario: The exact queued cancellation witness is unavailable
- **WHEN** a stopped first message disappears from the queue and no matching durable BB cancellation fact or exact original dispatch outcome is available
- **THEN** status names the missing witness and keeps the execution and settlement held
- **AND** the owning parent reports the implicated attempt and uses exact status for inspection, and neither a different queue event, an acknowledgement, queue disappearance nor thread archival proves cancellation

#### Scenario: An interrupted baseline is held for an explicit action
- **GIVEN** settled interrupted work left outside-authority effects or lacks a trusted baseline that can be proved
- **WHEN** the owning parent inspects the hold
- **THEN** Loop identifies the exact handoff, attempt, decision and candidate workspace fingerprint
- **AND** adopting those inputs requires an explicit affirmative action tied to that decision and fingerprint, with any free-text explanation recorded only as evidence
- **AND** a different caller, generic answer, stale decision or changed fingerprint confers no adoption authority at the action or at resume
- **AND** the resumed attempt must match the authorized fingerprint through its first clearance, and changed inputs leave the baseline decision inspectable with no grant
- **AND** the parent can leave the hold pending or restore the exact trusted baseline and resume after the applicable proofs, and independent Review and Verify still govern delivery

#### Scenario: A Revise attempt ended before receiving a grant
- **WHEN** the exact accepted Review iterate predecessor still matches live inputs and the interrupted Revise had no grant
- **THEN** Loop uses that trusted checkpoint and ordinary settled resume without asking the owner to adopt a baseline
- **AND** changed or unproved inputs retain the applicable hold

#### Scenario: Another Revise ends before clearance after a fresh Review

- **GIVEN** a prior interruption remains recorded and a later Review iterate led to the current Revise, which ended before receiving a grant
- **WHEN** the owner requests ordinary resume
- **THEN** Loop checks the full live input fingerprint against the current Revise attempt's exact accepted Review predecessor
- **AND** matching inputs allow ordinary settled resume, while changed or unproved inputs retain a baseline hold and create no successor, including when only planning inputs changed

#### Scenario: A recorded answer needs exact resume
- **WHEN** the owning parent records a nonblank answer with its source for the current handoff, attempt and decision
- **THEN** Loop retains one immutable resolution and starts nothing
- **AND** only explicit resume naming the exact completed run, attempt, every governing decision and one permitted operation can consume the answers together
- **AND** missing, extra, duplicate, stale or unanswered decisions prevent reservation and leave every resolution intact
- **AND** a bare resume, Verify-only request, advance, stale answer or mismatched operation cannot consume or replay it
- **AND** baseline adoption remains a separate explicit fingerprint action and cannot answer a question or bypass drift

#### Scenario: Controls race while a decision is pending
- **WHEN** an answer, Stop, duplicate advance, scoped resume or inspection overlaps another control or loses a reply
- **THEN** Loop checks the latest binding, complete decision set, answers, stop, permissions, settlement and applicable inputs at reservation, commits consumption and the sole successor together and preserves compatible evidence
- **AND** a competing stop or conflicting proof prevents stale dispatch, and a fresh owner-directed restart after Stop must acknowledge the saved stop separately from the answer
- **AND** late permission evidence remains attributable and cannot be resolved by a Loop answer
- **AND** reload and exact inspection recover the winning state without another answer, reservation or spawn

#### Scenario: A scoped successor requests its first clearance
- **WHEN** the resumed call first requests clearance after the accepted answer
- **THEN** Loop requires the same qualified full input fingerprint, complete decision set, answers, chosen operation, predecessor proof and all live clearance gates
- **AND** replaced inputs, a conflicting observation, an interrupted baseline without applicable authority or an unaccounted writer leave the claim held with zero new grants
- **AND** compatible observations of the original dispatch permit one eligible grant

#### Scenario: Only the current owning parent can present a decision
- **WHEN** a caller requests a human interaction or submits its result
- **THEN** Loop checks BB's parent context, pinned project, environment and host, current handoff, bound run, attempt, call, pending human decision and original evidence
- **AND** missing or changed proof, a different parent, a worker, a stale presentation, a resolved decision or a closed handoff grants no response or action
- **AND** a supplied thread selector alone cannot authorize either step, and the saved interaction source supplies no independent proof of personal identity

#### Scenario: An answer races another tab or a control
- **WHEN** a response competes with a duplicate, a different response, cancellation, owner Stop, late denial, changed source evidence or a newer delivery of the same change
- **THEN** only the first valid receipt for the exact current presentation can be saved and a stale result neither replaces saved facts nor resolves another question
- **AND** a preceding Stop or conflicting evidence prevents stale action, while compatible notice progress preserves the receipt and original attempt
- **AND** a saved response cannot clear Stop, resolve a permission, adopt a baseline, accept an inspection, abandon a submission or close a delivery

#### Scenario: The parent interprets a saved response
- **WHEN** the owning parent resolves the decision by reference to its current receipt
- **THEN** Loop revalidates the target and source and saves the interpretation separately without accepting a replacement for the submitted value
- **AND** an unresolved receipt or clarification blocks consumption, and the exact decision resume checks the complete set of resolutions against their sources again
- **AND** after reload or loss of the result or reservation acknowledgement, exact inspection recovers the recorded state and only qualified recovery can complete delivery of the answer

#### Scenario: The owner retains control of delegated work
- **WHEN** an exception suspends a grant
- **THEN** only an eligible explicit owning-parent continuation for that exact predecessor and any governing decisions can restore it within the original scope
- **AND** a replay or inspection cannot confer authority and a delivery admitted without the grant stays parent-driven
- **WHEN** an owner Stop, execution cancellation or closure takes effect
- **THEN** Loop revokes delegated authority and delayed completions cannot restore it
- **AND** any later eligible explicit recovery retains the existing controls without silently restoring delegation

#### Scenario: Stop overlaps a delegated successor
- **WHEN** Stop wins before dispatch commitment
- **THEN** Loop preserves the Stop and starts no worker through the stale transition
- **WHEN** a spawn was already committed
- **THEN** Loop accounts for at most one call and any late acknowledgement on its exact attempt, refuses stale clearance and preserves the claims until full settlement
- **AND** cancellation still needs the exact verified live turn or queued first message, including fresh dispatch evidence after queue inspection, and uncertainty leaves work held
