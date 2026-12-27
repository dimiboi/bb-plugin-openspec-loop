# Loop delivery specification delta

## MODIFIED Requirements

### Requirement: Parent-authorized phase transitions

Loop SHALL run one phase per authorized attempt and SHALL choose the next assignment from its saved typed acceptance and the fixed transition table. Worker prose and copied receipts SHALL confer no authority. Lifecycle handling SHALL record execution facts and can notify or clean up the exact worker, while the parent retains delivery controls.

#### Scenario: A saved acceptance survives a lost worker reply

- **WHEN** Loop saved a valid acceptance for the exact current run, attempt, call, worker and phase, and the worker's later text or tool response was missing, altered or lost
- **THEN** Loop uses the saved acceptance after validating it and proving settlement and current inputs
- **AND** a terminal worker event without an acceptance confers no transition

#### Scenario: Entry to each phase is fixed
- **WHEN** Loop reserves the successor of an accepted phase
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
- **AND** no such path can grant clearance, accept a phase verdict, record an owner or scope decision, submit work, progress the phase, resume, authorize or observe a native archive for closeout, or release a claim
- **AND** the owning parent can explicitly inspect and advance the exact completed attempt under the usual gates

#### Scenario: Checker progress survives successor attempts
- **WHEN** a checker returns `iterate` and Loop starts the corrective phase as a later attempt
- **THEN** the checker's round count and last checked fingerprint are preserved across that transition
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

### Requirement: Worker stops on refused clearance

Loop SHALL record begin refusal at its source. A refused worker SHALL stop without phase edits or a result. Before granting clearance, Loop SHALL prove the exact live caller against the saved attachment, BB worker evidence and complete project inventory, and rule out conflicting workers for the attempt.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops without writing and without submitting a separate execution result, and no clearance, writer grant or accepted outcome follows from the refusal

#### Scenario: An earlier worker lacks attribution at replacement clearance

- **GIVEN** a candidate Apply worker is attached and the inventory contains an earlier worker of the same owner that could make the candidate a replacement
- **WHEN** a metadata response used for clearance omits the earlier worker despite including it in the request, even if a later settlement read would return it
- **THEN** Loop records the refusal with the implicated worker and any known run or call, preserves the checkout claim and existing grants, and records no new grant
- **AND** a second worker attributed to the same attempt, or invalid or contradictory attribution for a relevant worker, also blocks clearance

#### Scenario: Worker attribution permits an ordinary Apply grant

- **GIVEN** the exact live Apply caller is established and the settled predecessor worker is still listed with complete attribution
- **AND** the inventory also includes a worker with a verified distinct lifecycle owner and no contradictory execution link
- **WHEN** the Apply worker requests clearance, the metadata response omits that worker's row, and the predecessor settlement and other clearance checks pass
- **THEN** Loop saves exactly one new grant for the exact run, attempt, call and worker

#### Scenario: A replayed turn or foreign thread presents an assignment

- **WHEN** a queued retry, restart continuation, foreign thread or later turn presents identifiers for a saved assignment
- **THEN** the tool verifies the original worker, live dispatch and current attempt before granting phase access, recording results or authorizing native Archive
- **AND** stale, conflicting or unavailable proof cannot establish authority from a copied prompt or metadata

#### Scenario: Live evidence contains an unexplained additional start or acceptance
- **WHEN** a worker presents the correct spawn and accepted input but the same worker's history contains another start or accepted input that does not belong to that single attributable turn, even without another request event
- **THEN** Loop refuses begin, acceptance of a new result and native Archive authorization under the live gate
- **AND** the ordinary unique original turn remains eligible when the other gates pass, and the settlement rules still account for exact completed retry lineage independently

### Requirement: Owner controls for Loop execution

Loop SHALL apply owning-parent context and exact target checks to parent CLI controls, including start, stop, answers, advance, resume, close, release and resolution. Advance SHALL progress only from an exact completed attempt's saved acceptance. Continuation and resume SHALL require the applicable current-input and settlement checks. External cancellation SHALL be confined to its execution.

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

- **WHEN** the owner requests ordinary resume of a terminal rejected attempt and its exact rejection proves no worker was created and no work can still dispatch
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

### Requirement: Parent completion and advance

The originating parent SHALL report each reserved attempt's run ID, phase, state and preview, even without worker attachment. It SHALL explain the BB wake-up for active attached work and end the turn by default. It SHALL use the exact completed ID with advance and report the successor or recorded outcome. A held launch SHALL receive passive inspection.

#### Scenario: An active run is bound
- **WHEN** start, advance or owner-authorized resume returns a Loop run that is queued or running with a verified attached worker
- **THEN** the parent promptly reports the Loop run ID, execution status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the parent explains the expected completion notice and how an already authorized delivery can continue from its exact terminal attempt if the notice is unavailable
- **AND** the parent emits the Loop preview directive for that exact run once as a standalone line
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while the phase continues independently

#### Scenario: The owner requests monitoring or status
- **WHEN** the owner explicitly requests ongoing updates in chat while a run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the Loop status and exact run details
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome
- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent issues the launch receipt and goes idle while the phase continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** when BB delivers the matching completion notice, the parent runs `bb openspec-loop advance <completed-run-id> --json`, reports the launched successor or final disposition, and yields again

#### Scenario: The bound run is already terminal
- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: An operation returns a terminal rejection without a worker

- **WHEN** start, advance or owner-authorized resume returns a reserved attempt with a proved no-worker rejection, including in an error response
- **THEN** the parent reports its exact run ID, phase, diagnostic and the held checkout, and emits the preview once for that attempt
- **AND** the receipt shows the rejected execution without a worker launch or active-worker wake-up expectation, and the parent uses only authorized controls for any follow-up

#### Scenario: Submission is still unproven
- **WHEN** start, advance or owner-authorized resume leaves submission pending, including after a lost acknowledgement
- **THEN** the parent reports the same reserved run's ID, phase, held reason and preview without asserting that a worker started
- **AND** if the operation's own response is lost, the parent inspects the handoff or known attempt using status and reports the saved reservation when found
- **AND** the parent does not resubmit, poll for a phase completion without evidence of active work, or infer rejection from a missing worker

#### Scenario: A completion notice repeats or a successor already exists
- **WHEN** a completion arrives after Loop has already advanced that run
- **THEN** the parent reports the saved successor or final disposition, keeps original failures attributable and makes no additional launch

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

### Requirement: Writer settlement before checkout release
Ordinary close, confirmed archive release and explicit inspected resolution SHALL release checkout ownership only after the shared settlement proof accounts for the exact current attempt, its entire terminal predecessor chain and prior authorized writers. Terminal status, elapsed time and a missing worker record cannot establish settlement.

Only an open, unresolved and unconfirmed handoff SHALL be eligible for inspected resolution.

#### Scenario: A prior command outlives its authorization
- **WHEN** a current or predecessor worker, including a hidden or replaced worker, still has queued work, a pending or resolving interaction, active background work or a known command that is live or remains uncertain under the shared settlement proof
- **THEN** Loop retains ownership and identifies the relevant run, worker or process on the pinned host
- **AND** an inspected resolution also retains the archive hold until settlement and exact observation are established

#### Scenario: Replay and retry coverage are uncertain
- **WHEN** a handoff cannot account for every relevant call, worker or retry, or cannot positively account for an attempt with no attached worker
- **THEN** checkout release is withheld until positive settlement evidence is available

#### Scenario: An inspection survives archive confirmation or closure
- **GIVEN** resolution can commit only after settlement and disk re-observation against the unchanged durable handoff with its exact attempt, intent and recorded observation
- **WHEN** an inspected resolution races archive confirmation and confirmation commits first, or an owner repeats resolution for a closed handoff
- **THEN** Loop preserves the winning disposition and evidence and performs no release through inspected resolution, even if disk matches the old observation again
- **AND** an open confirmed archive keeps its exact hold until confirmed archive settlement releases it

#### Scenario: Proof commits while independent bookkeeping arrives
- **GIVEN** an eligible operation checks existing ownership, execution and any applicable disk proof before its transactional write
- **WHEN** only a completion-notice or retired-worker cleanup receipt arrives before the write
- **THEN** clearance, continuation, archive authorization, inspection, resolution and release use the newest durable record and retain both receipts and all checked evidence
- **AND** a changed grant, worker, terminal result, acceptance, cancellation, owner stop, ownership, intent or competing observation still conflicts where its proof depends on that fact
- **AND** quarantine checks remain in force and unrelated storage errors surface

#### Scenario: Status records the same start that clearance proves
- **WHEN** exact status records the original request or start time while the first clearance checks its own dispatch and inputs
- **THEN** the grant can commit if the recorded request and start agree with the exact dispatch proved by clearance
- **AND** changed identity, incompatible start evidence, cancellation, terminal completion or any other proof conflict still blocks the grant

### Requirement: Exact execution failure attribution

Loop status and the originating parent's completion report SHALL identify the execution phase and preserve available execution and call errors. Reported verdicts, workers and errors SHALL be attributed to their exact attempt and call. A separate provider cause SHALL require BB evidence of which turn caused that failure.

#### Scenario: A worker fails inside Verify

- **WHEN** BB reports a structured provider error for a failed Verify call with an identified worker
- **THEN** the owner receives the run phase and available run error, plus the failed call’s ID, phase, worker ID and provider error
- **AND** reading the failure report leaves the owner free to use the explicit resume or close controls

#### Scenario: Archive dispatch fails after Verify passes

- **WHEN** an accepted clean Verify is followed by a definitive failure before an Archive worker starts
- **THEN** status and the parent report identify the exact Archive run ID and phase without attributing the Verify worker or acceptance to it
- **AND** the same attempt's preview shows the attributable rejection and no worker or call result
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
- **AND** the blocker never creates an answerable Loop scope decision or erases a saved judgment

#### Scenario: Failure classification is independent of diagnostic prose
- **WHEN** an exact BB failed completion has empty or changed diagnostic text, with or without a saved escalation
- **THEN** the report uses the completion kind for execution failure and independently preserves any saved outcome
- **AND** it establishes uniqueness among eligible terminal provider events before formatting their messages, and an ambiguous source is omitted

### Requirement: Decisions and escalation outcomes

The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption. An outstanding decision SHALL retain its ID and original evidence and block the next non-escalation phase until a fresh owner-authorized bound attempt receives the answer. Material changes SHALL also require Revise and independent Review.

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
- **WHEN** any non-escalation phase or `advance` is requested while an owner decision is pending
- **THEN** Loop refuses clearance or reserves no successor until the exact decision is answered and an explicit resume passes its checks

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** after the existing resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: An Apply or Repair completion has plan drift
- **WHEN** Apply or Repair submits a valid `next` result and Loop observes drift in planning content other than checkbox state or in relevant main specs against the reviewed inputs
- **THEN** Loop preserves the accepted `next` result and records the observed difference separately
- **AND** Loop does not automatically route to Revise, retry Apply, or advance to Verify or Archive. It records a parent/owner decision, and Verify remains ineligible until Revise and fresh independent Review clear the plan

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports `iterate`
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or successor attempt
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid `next` result with zero findings remains eligible on the same inputs

#### Scenario: An answered routine decision is carried into clearance
- **WHEN** an authorized parent resolves a routine decision within the agreed scope and the fresh eligible worker receives the saved answer
- **THEN** clearance preserves its routine decision kind and separate source link, without presenting it as a plan revision
- **AND** material scope changes and irreversible choices require explicit human direction conveyed by the owning parent, and BB handles native authority in its original interaction
- **AND** Loop records the exact parent action and target, with no independent proof of human identity from that record

### Requirement: Open handoff closeout card
Loop SHALL show a card above the composer of a parent thread that owns at least one open handoff or active preparation. The card SHALL list each one with its change name and a single reason it is held, using only saved records. Loop SHALL hide the card when the thread owns none.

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
  7. the checkout held for delivery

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
- **AND** it reads only saved records and offers no controls

#### Scenario: A local client asks for passive closeout data
- **WHEN** a client names a thread holding an open decision, escalation, inspection or quarantined delivery
- **THEN** the card RPC includes the supported selectors, change name and typed reason only
- **AND** it omits questions, result or blocker prose, inspection differences and raw diagnostics
- **AND** the card directs the parent to exact status using the saved selector, and details remain available through the existing CLI context boundary

### Requirement: Attempt preview and progress

Loop SHALL show one preview per reserved attempt, live progress above the owning parent's composer and exact execution details in a right-panel tab. Worker navigation SHALL require a verified attachment. These views SHALL use saved Loop facts and refresh on changes. The passive closeout card SHALL continue to show delivery holds and disposition.

#### Scenario: The parent receives a launch receipt

- **WHEN** start, advance or explicit resume returns a newly reserved attempt, including a rejected or held launch
- **THEN** the receipt supplies its immutable run ID and Loop-specific preview directive, and the parent emits it once for that attempt
- **AND** the preview and details identify the phase, execution state, available diagnostic and any verified worker, separately from acceptance or closeout
- **AND** when a request fails before reservation it produces no new attempt or preview

#### Scenario: A reserved attempt has no verified worker

- **WHEN** the selected attempt is awaiting attachment, has a proved no-worker rejection or remains held because the original dispatch is uncertain
- **THEN** its preview and tab show the exact saved state and any reason available, with worker navigation and Stop unavailable
- **AND** exact late attachment refreshes the same preview and tab, with Stop available only if the attached execution is still current and active

#### Scenario: A preview survives reload and a later attempt

- **WHEN** a person revisits an earlier preview or reopens its details after reload or after a successor starts
- **THEN** it opens the earlier attempt, including one without a worker, and can navigate to its recorded worker when that attachment exists and BB still makes the thread available
- **AND** active progress and any saved acceptance, confirmation or release reflect the current records appropriate to each view

#### Scenario: Workflows and Loop coexist

- **WHEN** both plugins are active and the owner opens a preview or panel from each
- **THEN** each opens its own run and worker, with distinct directive and tab identities and no picker
- **AND** ordinary Workflows behavior and UI remain available

#### Scenario: An invalid or foreign identifier is supplied

- **WHEN** a read uses malformed parameters, an unknown attempt or an attempt that belongs to a different parent from the one named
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

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action and end the phase without forwarding a model-copied receipt or observation. The existing native authorization, settlement and disk-observation proof requirements SHALL govern execution and reporting.

#### Scenario: Fresh Archive clearance
- **WHEN** the current live Archive worker receives clearance and the handoff has no recorded archive intent
- **THEN** its sole next action is `run-helper`, with instructions to run the installed Loop skill's `archive.mjs` in the foreground with the current handoff and attempt as its two arguments
- **AND** the helper must obtain native authorization against current verified inputs before any live native archive

#### Scenario: The Archive helper presents the wrong CLI context or binding

- **WHEN** the helper requests archive information or authorization through the BB CLI
- **THEN** Loop requires the supplied thread context to match the exact current attached Archive worker, handoff, attempt, call, phase and clearance, and applies the native gates before authorization
- **AND** missing or different context, a stale attempt, or an unattached worker grants no helper authority, creates no intent and authorizes no native invocation

#### Scenario: Fresh worker calls observe too early
- **WHEN** a caller attempts the retired worker `observe` action before an intent exists
- **THEN** the tool rejects the unsupported action with no state change
- **AND** an eligible Archive worker can follow its issued `run-helper` action, and a settled matching owner observation can confirm the result after exactly one live native archive invocation

#### Scenario: Archive intent already exists
- **WHEN** an Archive worker receives begin clearance with a recorded intent
- **THEN** its sole next action is to end the call, with zero native archive invocations and no worker acknowledgement of disk state
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition
- **WHEN** the foreground helper returns success
- **THEN** the worker ends the phase without submitting a worker observation or model success
- **AND** the owning parent's status or advance determines closeout from writer settlement and native disk proof
- **AND** an Archive result can report an escalation or blocker only

#### Scenario: The Archive helper fails before intent
- **WHEN** the helper exits nonzero before an archive intent is recorded
- **THEN** the worker reports the exact available helper diagnostic and exit status through the Archive error path and the parent attributes it to the Archive call
- **AND** the call ends without a pending-settlement result, another helper launch or archive confirmation, and the checkout claim remains held

#### Scenario: The Archive helper fails after intent
- **WHEN** the helper exits nonzero after an archive intent is recorded
- **THEN** Loop and the parent retain the exact available helper diagnostic and exit status as Archive execution evidence
- **AND** a later status observation reconciles disk after settlement and performs zero further native archive invocations
- **AND** a fresh discrepancy is reported with its exact evidence and both claims remain held, or a fresh matching observation confirms the archive subject to the existing release proof

#### Scenario: The helper cannot report an exit
- **WHEN** an Archive helper is interrupted and its exit is unknown
- **THEN** Loop preserves available diagnostics and requires independent process settlement and native archive proof before confirmation
- **AND** uncertainty retains the applicable holds and an existing intent permits only owner-side closeout inspection

### Requirement: Worker thread titles at creation

When creating a worker, Loop SHALL set its title to the assigned one-word action followed by a colon, one ASCII space and the run’s exact change name. The display label SHALL apply only at creation and SHALL preserve the worker’s phase and existing role identifiers.

#### Scenario: New workers for a named change

- **WHEN** a handed-off plan for `return-after-workflow-handoff` passes its first Review and Verify and proceeds to native archive
- **THEN** the worker titles appear in dispatch order
  1. `Review: return-after-workflow-handoff`
  2. `Apply: return-after-workflow-handoff`
  3. `Verify: return-after-workflow-handoff`
  4. `Archive: return-after-workflow-handoff`

#### Scenario: Review and revise a validated existing plan

- **WHEN** a validated existing plan for `return-after-workflow-handoff` enters the loop
- **THEN** its first worker is titled `Review: return-after-workflow-handoff`
- **WHEN** that Review returns actionable findings
- **THEN** the revision worker is titled `Revise: return-after-workflow-handoff` and the independent reviewer that follows is titled `Review: return-after-workflow-handoff`

#### Scenario: Repair a verification finding

- **WHEN** an Apply assignment receives outstanding Verify findings for `return-after-workflow-handoff`, either directly from Verify or carried into a resumed run
- **THEN** its worker is titled `Repair: return-after-workflow-handoff`
- **AND** the independent recheck is titled `Verify: return-after-workflow-handoff` and a subsequent fresh archive assignment is titled `Archive: return-after-workflow-handoff`

#### Scenario: Inspect an earlier archive attempt

- **WHEN** the owning parent resumes a bound handoff with a recorded archive intent
- **THEN** it reconciles through owner status without a new worker or native archive invocation
- **AND** `Confirmed archive` and `Owner inspection` remain outcomes of closeout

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

### Requirement: Native verified archive

Loop SHALL authorize native OpenSpec to merge deltas and archive the named change in one live command only after all tracked tasks are complete and independent Verify has cleared current inputs. Before invocation it SHALL record the verification checks, verified inputs, expected archive path and expected main-spec result. Loop SHALL run the standalone OpenSpec binary resolved by the BB host from a private copy whose digest the helper verifies before the authorized process runs it.

#### Scenario: Successful native closeout

- **WHEN** the current task tracker is complete, the clean verdict and baseline still match, and the destination is free
- **THEN** native Archive runs once with validation and spec updates enabled at the pinned root, including for a valid change with an explicit spec omission
- **AND** after confirming the resulting archive and specs, the parent receives the archive path, checks, main-spec outcome and outstanding Git edits

#### Scenario: A task remains unchecked

- **WHEN** the tracker contains an incomplete task even if Verify reports clean
- **THEN** status identifies the task as a separate prerequisite failure and Loop withholds the live Archive command
- **AND** completing the work requires independent verification of the resulting candidate

#### Scenario: Verification evidence is stale or incomplete

- **WHEN** required evidence is unavailable, verified inputs have changed, or the expected destination already exists before first invocation
- **THEN** Loop reports the discrepancy and withholds Archive

#### Scenario: Shared registration changes before native Archive

- **WHEN** a store ID is remapped to a different root with a same-named change after the final root check and before native Archive resolves its target
- **THEN** the native process can merge and move only the change under the verified physical root and the other tree remains byte-identical
- **AND** a missing required store identity at setup blocks invocation without recreating that identity

#### Scenario: Archive uses a standalone executable

- **WHEN** the Archive worker runs on macOS or Linux and all native archive gates pass
- **THEN** the helper uses the OpenSpec binary path the BB host resolved, regardless of the worker's own PATH
- **AND** Loop records the archive intent, planning-root hold and PID of the process that will run OpenSpec before it can modify specs or move the change
- **AND** the recorded process runs the exact authorized command once from the private copy verified by the helper

#### Scenario: A newer OpenSpec release is installed

- **WHEN** the host-resolved binary reports a version newer than 2.3.0
- **THEN** Archive qualifies it without a plugin update

#### Scenario: The standalone launcher is interrupted before release

- **WHEN** the standalone launcher exits or loses its authorization response before releasing the process to run the archive command
- **THEN** the waiting process exits without modifying specs or moving the change
- **AND** if clearance was already recorded, Loop retains the intent and follows the existing observation and settlement rules

#### Scenario: The standalone launcher is interrupted after release

- **WHEN** the standalone launcher exits after releasing the authorized archive process
- **THEN** Loop continues tracking that process and holds the checkout and planning root while its settlement is unproven
- **AND** after settlement, Loop reconciles the recorded intent against the actual archive and specs without launching Archive a second time

#### Scenario: The selected CLI cannot be launched safely

- **WHEN** the host-resolved OpenSpec is missing, is a script, reports an unsupported version, changes before the authorized process runs it, or its private copy cannot run
- **THEN** Loop withholds the live archive command and reports the executable or resolution failure with the official installer command

#### Scenario: A native prerequisite fails after clean Verify

- **WHEN** Verify submits a valid clean result and Loop cannot establish a native prerequisite, including when a required tool is missing
- **THEN** the saved Verify verdict and checks remain unchanged and owner status reports the prerequisite and applicable action
- **AND** Loop preserves the checkout hold, withholds Archive and does not send the plan for revision because a prerequisite failed
