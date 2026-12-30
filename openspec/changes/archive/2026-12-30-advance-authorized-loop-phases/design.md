# Delegating fixed phase transitions

## Context

The coordinator already chooses a phase from an accepted result, checks the attempt chain and reserves a direct successor. Today the executor sends a parent notice on completion, including when a shared inspection discovers it. The parent then issues an exact `advance`. Moving that command into every inspection would give a status read, restart or old panel selection the power to dispatch work.

## Goals / Non-Goals

Allow a fresh BB completion to request one existing transition under a recorded commission. Keep the owner in control of decisions, recovery, cancellation and closeout. Keep worker assignments limited to one phase. Preserve the existing CLI context trust boundary, model selection, independent review, progress limits and archive protocol. Exclude polling services, automatic retries, application settings, migrations and a second execution store.

## Decisions

### Bind authority to admission and the current attempt

Expose a start-only boolean `--continue-phases` in the CLI. Configure the parent and skill to select it for explicit full deliveries, including prepared briefs. Without it, keep the parent-driven path. Retain the winning admission's choice and owner in the handoff transaction with first Review. Keep the flag out of physical resource matching, alias lookup and preparation authority. A replay returns the winning record. A competing request cannot upgrade that record or acquire a second claim.

Retain the original grant and the source of each successor with the submission and execution lineage, including its predecessor and authorizing action. Scope availability to the current attempt. A decision, failed execution, blocker or uncertain launch suspends progress. An eligible, explicit parent advance or resume that actually continues this delivery can carry the still-valid grant to the resulting attempt. Bind the operation and full decision set on a decision resume. Recording an answer, inspecting a hold or replaying an old advance cannot do this. After Stop, cancellation or closure, revoke delegation. Any permitted recovery of that stopped delivery proceeds explicitly. Avoid adding a separate authority-changing command.

### Separate event handling from inspection

In the phase executor, separate reading and recording execution evidence from the action taken after a fresh completion. Restrict the trigger to the exact BB settlement callback and the admission of the original worker's acknowledgement immediately after spawn. This second check covers a worker that finished before attachment. A callback identifies a candidate, while actual BB request, turn and completion evidence determines eligibility. Do not let a callback for another turn, worker archival alone or a later attachment repair supply that trigger.

Make one bounded attempt to qualify the recorded completion. Protect against duplicate callbacks and overlapping observers using the exact durable execution and its existing claims. Losing a race to explicit progress leaves the original attempt inspectable. A passive observer can record facts but cannot claim a delegated transition. If passive recovery alone finds a completion, leave progress to the parent. Do not re-enter the trigger from the coordinator's own inspection or recursively walk phases on a callback stack. A missed or interrupted callback can require explicit recovery.

### Share qualification and launch

Factor the exact advance path in the coordinator so parent and delegated callers have distinct authority and use one decision about the fixed target. Never construct a synthetic CLI parent. Only a successful completion with a valid saved acceptance can qualify through delegation. Leave use of accepted results after failed turns to explicit recovery. Preserve the native Review correction exception, independent checkers, unchanged-repair stop and checker round bound. Dispatch of the Archive worker is the last possible delegated transition. Existing archive intent excludes further phase routing. No event handler can invoke native archive, reconcile intent or release claims.

Use the existing immediate handoff transactions for reservation and dispatch. Check the latest governing facts there. Validate predecessor identity, acceptance, permission, current inputs, outstanding work, all ancestor settlement, frozen selections, skills, decisions, progress and held resources. Repeat applicable live checks before the external call and at worker clearance. Scope evidence comparison to the action. Preserve compatible concurrent receipts and retirement evidence on their own attempts, and reject contradictory dispatch, identity or permission facts. A competing parent advance or event observes the same winner. Save Stop before requesting cancellation, withhold any uncommitted spawn and keep late replies on the exact in-flight attempt. A lost spawn reply never authorizes another call.

### Preserve parent handoff on failures and at closeout

Defer routine notification while the fresh transition is being qualified. On proven delegated progress record why the predecessor needed no ordinary send. Keep any earlier send and its actual receipt. On a parent-required completion, including a failed worker or matching settling progress, use the existing bounded notice for that run. Recheck only matching settling progress inside the original window. With an exact rejection, notify on that reserved successor. For an unresolved workerless reservation report a distinct launch hold once against that successor without fabricating a completion or suggesting advance. Use the existing claim-before-send discipline, recheck the owner, keep uncertain delivery visible and never retry a lost send. If the process disappears, exact inspection remains available. Only a proven never-dispatched expired reservation is eligible for explicit requalification.

Keep final parent advance or status responsible for settled disk observation, inspection and reporting. Project saved mode, reason, trigger and handoff evidence into exact status and the single delivery view. Use safe structured fields in shared views and retain exact private evidence in the owning context. Keep the original preview and worker navigation boundaries.

### Measure actual transitions

Compare explicit and delegated packaged deliveries. Join each predecessor, grant and saved successor to actual independent BB dispatch and settlement evidence. Continue to require exact send, request and turn attribution for every applicable notice and successful paired command evidence for every claimed parent advance. A missing send or an unmatched input cannot demonstrate delegation. The two-worker live probe stays explicit. Use the scripted browser and API cases for transport, recovery and rendering, and leave real-person testing to a separate post-merge observation. No manual interaction is required for verification. Record only sanitized facts.

## Risks / Trade-offs

- **Ordering and unload.** Early events, delayed replies and reload can prevent progress. Test each side of reservation, dispatch and acknowledgement, and require a real disposable packaged run on the supported BB version. Withhold release if the trigger cannot be verified safely.
- **Eligibility changes during external work.** A local transaction cannot undo BB dispatch. Recheck exact authority before clearance and preserve ambiguous work and claims for explicit inspection.
- **Misleading evidence.** Count launches, approvals, human answers and notices independently. Preserve missing observations and distinguish simulated decisions from human input and real model judgment.
