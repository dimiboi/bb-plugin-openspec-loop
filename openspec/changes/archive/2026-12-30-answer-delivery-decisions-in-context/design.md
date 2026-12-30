# Design

## Context

Loop already stores a decision on its originating handoff, links it to an acceptance or drift observation and requires the complete set of resolutions at scoped resume. Today `answer` immediately creates an immutable resolution. A submitted form can still need clarification. Treating submission as resolution would let a parent consume ambiguous input and leave no place for its interpretation.

BB 0.52.0 with Plugin SDK 0.6.255 gives a native tool its thread, project and abort signal. Opening a form detaches the call. Its result can arrive on another turn, and BB retains only the form's timeline description after submission. A local Loop view caller can name a different parent. See the [proposal](proposal.md) for the operator problem.

## Goals / Non-Goals

Use the existing handoff and original pending decision through presentation, receipt, interpretation and clearance. Give the user one place to answer and the parent an inspectable recovery point. Keep agent judgment distinct from structured evidence and independent checks.

Preserve the one-phase transition table and the cooperating-parent trust model. No client RPC for answers, automatic dispatch, extra notification service, worker permission proxy, compatibility layer or model-based classification in Loop.

## Decisions

### Offer one parent interaction

Register `openspec_loop_decision` in `server.ts` separately from the worker phase tool. Align eligibility with parent admission, including eligible non-root threads with a checkout. Keep unsolicited activation instructions limited to the existing audience. A catalog entry grants no authority. Compare tool context with the recorded owner and project, verify the live parent, environment and host using existing checks, and reject Loop or Workflows workers even if called directly.

The parent first investigates against the agreed criteria and ordered amendments. Use the existing question and elevation controls where needed. The strict tool input identifies the handoff, run, attempt and human decision. Accept distinct options with consequences, one recommendation referencing a listed option, rationale and any needed clarification tied to the previous receipt. Derive the call, question, consequence and evidence from the saved source. Keep prepared briefs, private diagnostics and unrelated evidence out of the interaction. Render context as text. No input supplies owner identity, a phase, a worker grant or an answer.

Save one presentation on the pending decision before opening `bb.ui.requestInput` in that parent with the tool signal. Use an opaque Loop reference for each opening since the submitted SDK result returns a value without an interaction ID. Bind it server-side to the immutable presentation and source. Reject simultaneous opens and do not hold a database transaction across BB. Use a matching `app.slots.pendingInteraction` renderer in `app.tsx`. Show the exact delivery, attempt, question, evidence context, options and reasons. Require an explicit selection or custom text, with submit and cancel. A recommended option never submits by default. Validate the returned value on the server as exactly one known choice or nonblank text, retaining whitespace and punctuation. Render only a generic timeline description.

The existing widget's Answer action locates the parent composer or makes its location explicit if focus is unavailable. A directive cannot resolve a BB form. BB can also show that same interaction in a parent's compact child card. Keep its content within BB's conversation access boundary. A second form in the preview would expose private content through local views and create competing submissions.

### Save receipt before reporting success

Extend the decision record in `src/handoffs.ts`. Preserve presentation content once, each opening's reference and time, any cancellation or interruption known, and each actual response with time, source channel and exact submitted value. Keep the saved label and consequence for a selected option. Bind follow-up questions to the current receipt and keep earlier responses in order. Separate receipt from the existing answer, reservation and delivery fields. A receipt cannot satisfy an unanswered governing decision.

Use one decision check in `src/decisions.ts` and the coordinator for opening, receiving and resolving. Recheck live owner facts across the external wait. At each write check the latest durable owner, pins, exact bound call and pending decision, source link and content, applicable drift fingerprint, current opening and prior receipt, authority, Stop, cancellation, denial and closure or intent. Respect existing eligibility for a decision opened before the worker settles. Receipt grants that worker nothing. Reject stale or replaced proof, while preserving compatible notice and cleanup observations. Commit using the existing immediate handoff transactions. Let unexpected failures surface. A late cancellation can only affect its own outstanding opening.

Return a success reference only after committing the receipt. BB's submit acknowledgement or a submitted row is insufficient. Opening the form produces a waiting notice and detaches the request. Successful tool results can steer an active turn or start one while idle. Error results only steer, and disposal or server shutdown can separately produce a failure message. End routine waiting quietly. Never generate an extra completion notice. Treat every message as a reason to inspect the exact state.

### Interpret and continue through the existing controls

Extend the parent CLI `answer` with an exclusive receipt-reference form carrying a separate nonblank interpretation. Resolve the saved selection or text by reference with human source, without making the parent retype it. Store the exact human words and parent interpretation separately in the ordered resolution. If intent is unclear, the parent asks a focused follow-up against that receipt. Prior replies remain evidence, never independent authorizations. Require the latest linked receipt for resolution and permit only one resolution. A direct answer cannot supersede a form response.

Keep routine parent answers and the direct human text route for explicit direction in the owning conversation where rendering is unavailable. Record attribution as conveyed by the parent and keep any interpretation separate. Require the same target and authority checks and exclude competing presentations. Preserve explicit owner-directed recovery after Stop, including answering a still-pending question in that context. A stopped form cannot supply a late answer, and no response clears Stop. Native questions and permissions, adoption of an inspected baseline, resolution, abandonment and close retain their own controls.

Extend `decisionProof` and the clearance projection to check the immutable response link and interpretation alongside existing exact evidence. Consume only on explicit parent resume with the exact completed run, attempt, every governing decision and one operation, acknowledging Stop separately where applicable. Keep disposition, partial work, drift, settlement, permission, progress and independent checks at reservation, launch recovery and clearance. Carry ordered applicable answers and interpretations in successful begin, outside launch prompts. Clarification uses the earliest eligible phase. A changed criterion requires Revise, independent Review, Apply revisiting affected work and fresh independent Verify. Advance each ordinary completion explicitly. Preserve a lost reply and inspect the saved successor before any recovery.

### Project and recover from saved facts

Extend `execution-projection`, `execution-record`, the strict UI contract and delivery components with typed decision states. Display awaiting a person, received for interpretation, answered, resuming, blocked and completed against the original attempt and current delivery. Keep unresolved receipts under the existing decision hold. Distinguish lack of a current form from a confirmed pending interaction. Use existing invalidation and remount reads. Keep the closeout card navigation-only. Exact history belongs in owner status during handoff retention. Omit payloads, private evidence and answer text from all Loop client RPC, timeline descriptions and trial reports.

On cancellation, timeout, invalid data, plugin disposal, thread stop or deletion and restart, retain the hold and any known outcome. A crash before local receipt leaves an unresolved question. On explicit parent inspection compare the exact opening with BB's pending and resolving interactions using thread, plugin, renderer and presentation reference. Reuse an existing live form. When the old request has ended without a receipt, explicitly reopen the saved question with a fresh reference after inspection, invalidating the old reference. Require positive evidence that no request can still submit before fallback or re-presentation. Preserve uncertainty when coverage is missing. After a durable receipt, inspect and interpret it even if the tool result was lost. After reservation use only existing qualified recovery. No reload hook, view read or timeout can decide or launch work.

## Risks / Trade-offs

- **Discoverability and provider differences** → Use a browser to follow Answer after reload and submit a scripted custom response in the idle parent's composer. Separately exercise cancellation and active and idle result delivery through the scripted ACP parent's BB tool bridge and BB's interaction API. Keep bridge access details private. A missing link leaves the affected observation open.
- **Attribution** → Compare saved references with real interaction, parent request and turn evidence. Separate directly observed human action from scripted submission, permission approval, detached message, matched completion and worker dispatch. The SDK supplies no authenticated human identity. Preserve unknown counts on incomplete evidence.
- **Agent judgment** → The hypothesis is that the parent can resolve unfamiliar in-scope issues and escalate a material choice once. A needless human form, missed material choice or repeated request after a saved response in ordinary use would disprove it. The scripted fixture tests the mechanism. Leave real model behavior open where unobserved.
