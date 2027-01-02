# Spec Delta

## MODIFIED Requirements

### Requirement: Packaged Review and UI evidence

The contributor trial SHALL demonstrate an actual Review through the standalone packaged Loop on disposable BB 0.52.0. It SHALL exercise the rendered delivery UI with Workflows unavailable and coexistence with Workflows running. Observations SHALL use exact attempts and workers.

#### Scenario: Inspect a real Review with Workflows unavailable

- **WHEN** a configured Review worker runs in explicit mode on the pinned packaged BB release
- **THEN** the evidence shows a completed Review and accepted typed result, with the exact attempt, actual worker, model and inherited permission selection
- **AND** the delivery preview and composer entry open the same details panel, refresh with the worker and navigate to that verified worker after reload
- **AND** BB wakes the original parent with the Loop completion ID after its launch turn, and the standalone build contains the full upstream license notice
- **AND** separate held and failure controls show that panel Stop cancels only the exact active worker and that an execution error is attributed to its own attempt

#### Scenario: Open an ordinary Workflows run alongside Loop

- **WHEN** the disposable instance runs Workflows and Loop together
- **THEN** each plugin's preview, progress and right-panel tab show its own work and verified worker without a picker
- **AND** stopping or reopening a Loop attempt never targets the ordinary Workflows run

#### Scenario: The UI or live provider cannot be exercised

- **WHEN** the trial cannot observe actual rendering, worker execution or the parent wake-up
- **THEN** it reports the unavailable evidence and cannot pass that observation

#### Scenario: An attempt without a worker has an inspectable preview

- **WHEN** a disposable dispatch control produces a proved rejection or an uncertain launch without a verified attachment
- **THEN** the trial matches the reserved run in the CLI receipt to the scoped saved view used by the browser and verifies its rendered phase, position and distinct typed reason after reload
- **AND** neither worker navigation nor Stop is available for that attempt

#### Scenario: Wrong CLI contexts and RPC lookups cross no authority boundary

- **WHEN** the packaged controls use a missing or different normal parent or worker CLI context for an owner command or native helper request, and use valid owner, run or worker IDs through the UI and direct Loop RPC
- **THEN** wrong-context CLI controls fail while the UI and RPC can only read the scoped view or stop an eligible exact attached worker
- **AND** the negative controls record no owner operation, helper authorization, native intent or invocation
- **AND** local view responses omit private evidence including brief, decision content, raw diagnostics and permission details

#### Scenario: A delivery spans multiple attempts
- **WHEN** packaged controls exercise Review, Revise and fresh Review, and Verify, Repair and fresh Verify
- **THEN** in each delivery the rendered widget follows current work and the trial reopens the earlier phase across successor dispatch and reload, verifying that its earlier row matches exact status and opens the original verified worker when available
- **AND** phase expansion reaches all attempts in predecessor order within each heading and the composer restores access in a long conversation or after a lost reply
- **AND** observations distinguish pending and answered decisions, holds, terminal execution, confirmed archive and checkout release

#### Scenario: A stale Stop overlaps progress
- **WHEN** the queued worker starts its turn or a successor replaces the target before Stop can be committed
- **THEN** a stale queue action sends zero BB cancellations and does not retarget
- **AND** separate eligible queue and active turn controls each send one exact cancellation

#### Scenario: A scripted custom response changes a criterion during Verify
- **GIVEN** a scripted parent waiting idle on a material Verify choice in disposable packaged BB
- **WHEN** the browser reloads the owning conversation and submits a custom response through the matching composer form, using targeted Answer guidance only if the widget verifies the exact current opening, or neutral composer guidance otherwise
- **THEN** evidence links one scripted submission to the current decision, exact saved response, parent interpretation and scoped resume without a user command, nudge, delivery restart or second widget
- **AND** the rendered phase rows at the hold and at release match the saved attempts in predecessor order within each heading and navigate to the corresponding verified workers
- **AND** the trial verifies amended artifacts, fresh independent Review after Revise, Apply revisiting work, fresh independent Verify, one confirmed native archive and checkout release
- **AND** the trial checks the amended behavior and unaffected criteria and replays the stale response and completion after release and during a later same-name delivery with zero extra effects
- **AND** missing rendering evidence prevents a pass and the report counts the browser submission as scripted

#### Scenario: The scripted parent is active or idle at submission
- **WHEN** separate packaged controls use BB's interaction API to submit a scripted response during a running parent turn and after the asking turn has ended
- **THEN** the trial distinguishes delivery into the active turn from a new turn attributable to the detached result, checking the actual parent action in each
- **AND** a missing or competing starter leaves wake-up unproved, independently of saved receipt, visible rendering and successful continuation
- **AND** the API controls establish neither rendering nor human input

#### Scenario: Observe the delegated delivery on packaged BB
- **WHEN** a real disposable BB server and host exercise a granted delivery with Workflows disabled
- **THEN** the evidence distinguishes actual BB completion, single successor dispatch, restart recovery, failure handoff, parent response delivery and full settlement from simulated events
- **AND** no Workflows route is used or left available to Loop and teardown leaves no owned services
- **AND** a separate coexistence control keeps the two plugins' rendered work and controls distinct

#### Scenario: Follow delegated attempts through reload
- **WHEN** a clean delivery, a repair and a decision detour are observed in rendered packaged BB
- **THEN** a single live delivery widget survives reload in each journey and presents ordered phase rows, current holds and final release
- **AND** phase row order and navigation to actual verified worker threads agree with independent execution evidence across successor dispatch, and that evidence retains the exact attempts and launch triggers without displaying identifiers or triggers in the widget
- **AND** reload and navigation produce no extra launch, answer or directive
