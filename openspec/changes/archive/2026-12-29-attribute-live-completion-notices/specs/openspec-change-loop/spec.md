# Spec Delta

## MODIFIED Requirements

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

#### Scenario: BB returns a completion notice sequence
- **WHEN** BB reports a sent completion notice with a non-null parent thread event sequence
- **THEN** Loop retains that sequence on the exact completed run and exposes it as `execution.notice.messageSequence` in that run’s status
- **AND** a reply concurrent with advance stays on the predecessor and leaves the single successor and its launch unchanged
- **AND** the sequence alone proves neither acceptance nor wake-up and grants no authority to advance or release the checkout

#### Scenario: The send has no usable sequence
- **WHEN** BB queues a notice, returns a null sequence or the send reply is lost
- **THEN** the notice has no recorded event sequence and the saved completion remains available for inspection and authorized advance
- **AND** Loop does not resend the notice or infer a sequence from nearby events
