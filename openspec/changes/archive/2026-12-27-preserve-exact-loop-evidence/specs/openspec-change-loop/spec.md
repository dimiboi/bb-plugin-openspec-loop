# Spec Delta

## MODIFIED Requirements

### Requirement: Current evidence governs live phase actions and Stop

Loop SHALL require fresh proof for clearance, new result acceptance, native Archive authorization and Stop cancellation. Loop SHALL check the latest durable facts that govern each action when recording its grant, acceptance, intent or cancellation claim. It SHALL preserve contradictory evidence across reload and stale observations. Compatible progress on the same target SHALL allow an otherwise eligible action to proceed.

#### Scenario: An overlapping inspection records competing activity

- **GIVEN** a worker action or a Stop request has read proof of the unique original live turn
- **WHEN** an overlapping inspection, including after reload, records a competing turn start or another request and accepted input on the same turn before the first action commits
- **THEN** Loop grants no new clearance, accepts no new result, authorizes no native Archive invocation and sends no BB cancellation through the stale action
- **AND** the conflict survives a later save of the older clean observation, even if the original request and turn still match
- **AND** an explicit owner Stop remains saved and the applicable claims stay held

#### Scenario: Contradictory activity is visible in an incomplete dispatch history

- **GIVEN** clearance, new result acceptance, Archive authorization or owner or panel Stop has read fresh proof of its exact target
- **WHEN** a concurrent observer records a partial dispatch observation that positively contradicts that proof, including when the original request is absent or the history cannot establish a unique dispatch
- **THEN** the same dispatch eligibility check at each commit uses the latest durable observation and refuses the stale action
- **AND** stale or empty reads and reload preserve the conflict. Loop records no grant, acceptance, invocation authorization, intent, native PID, archive hold or cancellation claim for the refused action and sends no BB cancellation
- **AND** an explicit owner Stop stays saved, including when the queued message disappears, and historical settlement still requires its own proof

#### Scenario: A concurrent observation confirms the original dispatch

- **GIVEN** a worker action or Stop has fresh proof of the original live turn and its other gates pass
- **WHEN** an overlapping inspection records compatible partial facts for that dispatch before the action commits, including a matching request alone or matching turn facts without the original request
- **THEN** Loop preserves the compatible facts, grants clearance once, accepts the new result once, authorizes the one Archive invocation or claims and sends the eligible cancellation, as applicable
- **AND** an unrelated notice or cleanup receipt leaves eligibility intact

#### Scenario: Evidence for a live action is incomplete

- **WHEN** a fresh read is empty or partial and cannot prove the exact live turn required for the action
- **THEN** Loop grants no clearance, accepts no new result, authorizes no native invocation and sends no active-turn cancellation
- **AND** status can record dispatch evidence and supplies no missing authority for the action

#### Scenario: A queued Stop target changes before cancellation

- **GIVEN** Stop is proving the exact queued first message and the queue proof was valid when read
- **WHEN** a fresh BB read or a concurrent durable observation shows the original dispatch has begun before the cancellation claim
- **THEN** that Stop sends no BB cancellation and does not switch to the now-active target
- **AND** an explicit owner Stop remains saved, while an unchanged exact queue with complete proof remains eligible under the existing gates

#### Scenario: BB activity changes beyond the local cancellation decision

- **WHEN** Loop requests BB's thread-wide Stop after claiming a cancellation for a verified target
- **THEN** Loop records the actual BB response for that claim and preserves the owner Stop when applicable
- **AND** the response gives no guarantee that only the originally verified turn was affected and supplies no settlement proof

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

#### Scenario: Another Revise ends before clearance after a fresh Review

- **GIVEN** a prior interruption remains recorded and a later Review iterate led to the current Revise, which ended before receiving a grant
- **WHEN** the owner requests ordinary resume
- **THEN** Loop checks the full live input fingerprint against the current Revise attempt's exact accepted Review predecessor
- **AND** matching inputs allow ordinary settled resume, while changed or unproved inputs retain a baseline hold and create no successor, including when only planning inputs changed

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
- **AND** when advance first observes the denial after acceptance, Loop retains it on the exact blocked attempt without a result replay and through a later eligible resume
- **AND** the attempt panel exposes only the typed permission blocker, while historical exact owner status retains the original interaction details
- **AND** the blocker never creates an answerable Loop scope decision or erases a saved judgment

#### Scenario: Failure classification is independent of diagnostic prose
- **WHEN** an exact BB failed completion has empty or changed diagnostic text, with or without a saved escalation
- **THEN** the report uses the completion kind for execution failure and independently preserves any saved outcome
- **AND** it establishes uniqueness among eligible terminal provider events before formatting their messages, and an ambiguous source is omitted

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
- **AND** it reads only saved records and offers no controls

#### Scenario: A local client asks for passive closeout data
- **WHEN** a client names a thread holding an open decision, escalation, inspection or quarantined delivery
- **THEN** the card RPC includes the supported selectors, change name and typed reason only
- **AND** it omits questions, result or blocker prose, inspection differences and raw diagnostics
- **AND** the card directs the parent to exact status using the saved selector, and details remain available through the existing CLI context boundary
