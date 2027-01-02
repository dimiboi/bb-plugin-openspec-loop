# Design

## Context

`LoopPreview`, `LoopRunPanel` and the composer fallback already render through `Delivery` in `src/execution-app.tsx`. Today that component renders a current attempt, summary badges, a selected attempt and a separate paged ledger. `deliveryView` in `src/execution-ui.ts` already validates ancestry, projects safe execution facts and derives decision and closeout state. The packaged browser observer uses visible run IDs and attempt selection to cross-check execution. See [the proposal](proposal.md) for the motivation and [the Loop delta](specs/openspec-change-loop/spec.md) for the behavioral contract.

## Goals / Non-Goals

**Goals**

- Derive the strip, headings and rows from the same saved facts so they agree through dispatch, detours and reload.
- Give the person a short path from progress to the exact worker or existing composer decision.

**Non-Goals**

- New durable state, runtime Workflows dependency, CLI behavior, background reads or changes to workflow, worker or interaction protocols.
- A diagnostics UI or new controls for delivery, recovery or archive.

## Decisions

### One saved projection, four headings

Keep the existing owner and handoff selectors, invalidation and remount behavior. Derive a small presentation model from the current attempt, checked predecessor chain, exact saved outcomes and blockers, decision state and disposition. Group Review and Revise under Review, ordinary Apply under Apply, Verify and Verify-driven Apply repair under Verify, and Archive under Archive. Identify repair using the saved assignment and predecessor context. Identify a fresh checker after a correction from ancestry. Use typed phases and saved assignment facts instead of parsing titles or result prose.

Use the validated predecessor chain for order within each heading. For cross-heading detours, add a short relation such as “Returned from Verify” to the relevant row or heading. Keep global chronology, exact selectors and launch provenance in owner status. Preserve bounded history access under the phase headings so older attempts remain reachable without a second ledger. Keep the current row visible even if earlier pages have yet to load, and merge pages by exact attempt in chain order with each attempt shown once. Surface incomplete or stale results and preserve the existing restrictions on actions in those views. An event log would duplicate rows and obscure which phase needs attention.

### Keep historical outcomes separate from current progress

Render the recorded execution state separately from the typed result. An attached worker can be queued or waiting to start. Show elapsed time only from an observed start, and use the observed finish for a settled duration. Use short outcome labels such as “Changes requested” and “Checks passed”. Show a later permission or assessment blocker on its own attempt alongside any earlier accepted outcome.

Compute phase summaries from the current saved checkpoint references, invalidated checkpoints, recheck and revision facts, and the current chain. For example, `requireContinuation` uses current Review, Apply and Verify evidence, and revision reservations can clear those checkpoints while keeping prior acceptances in history. A saved accepted result alone cannot paint a phase green. Mark affected earlier results as requiring a fresh check when saved evidence establishes that need. Leave other results intact. This is a read-only projection of known facts. A view cannot establish live freshness or grant a transition.

At admission show muted role or task labels for the ordinary path. Use the existing conditional-path inputs in `remainingChecks` and saved findings or revision facts to show the applicable next correction or fresh check as planned when the path calls for it. Keep downstream labels conditional and omit actionable plans when work is stopped or closed. A reserved, held or rejected launch gets a status line in its phase. Replace that line in place upon verified attachment. Never count either a planned task or a workerless launch as an agent. The strip summarizes the same four headings and recognizes blocked, active, finished, and future or recheck states with text as well as color.

### Share the rendering and keep actions in context

Use one compact component for chat, panel and the existing composer fallback. Reuse the vendored BB Workflows activity and progress patterns, including the segmented strip from the existing upstream source if useful. Keep Loop's current directive, panel identity, theme and license. Use native accessible disclosure controls for phase sections. Open active or blocked work by default, collapse completed sections to their outcomes, and show muted planned tasks in the initial summary. Allow people to expand phases without a live refresh closing what they are reading. The composer card needs the change name, one short saved reason and the existing route back to the delivery.

A row opens its own verified worker directly. Replace persistent attempt selection and the selected-attempt card with inline phase rows. Keep saved rows for missing or deleted workers. Keep the panel's Stop only on the exact eligible current row using the existing request and server checks. A refusal or uncertain reply stays attributable to that row. Remove Draft and Copy, their generated command and composer handling, visible selectors and diagnostic labels such as triggers and notice delivery. Keep exact scoped lookups, CLI output and the existing closeout reason precedence.

Attach the action message to the work it affects. “Your decision is needed” points to the original composer form. “Response received” or “Parent needs to review the launch” describes subsequent parent work without asking the person to run a command. Keep question, evidence, options, recommendation and custom answer in the existing form. Match the current eligible decision locator to its rendered form in the owning conversation using the form's existing identity internally. Where focus is unavailable, give location guidance for that matching form. When the form is missing or stale, give parent guidance instead of targeting another interaction. Preserve the binding and submission rules and remove the need to match visible IDs. Show native permission blockers as such. Show archive confirmation still awaiting settlement, actual release, and owner closure or resolution as distinct outcomes. Keep routine checkout details out of the active view.

### Representative views

| Saved delivery | What a returning person can see |
| --- | --- |
| Review is running | Review is open with the reviewer and observed elapsed time. Apply, Verify and Archive show muted planned tasks. |
| Review requests changes and Revise dispatch is rejected | Review stays open with “Changes requested” on the reviewer and “Revision couldn’t start” with parent action. Only the reviewer links to a worker. |
| A Verify finding is repaired, or Verify sends work back for an authorized plan revision | The Verify section keeps the verifier, repair and fresh verifier in order as those runs occur. On a return to Review the same headings show where work returned from and which prior result needs rechecking. |
| A Verify decision is pending, then the person submits a response | The Verify row locates the matching composer form. After submission the widget shows the parent’s next responsibility, with no second form. |
| The Archive worker finishes and confirmation precedes release | Pending confirmation, confirmed archive awaiting settlement, then released are distinct. An owner closure without archive proof shows the closure outcome. |

## Risks / Trade-offs

- **Historical rows can look current** → Use saved checkpoint and recheck facts in both phase headers and rows. Keep the exact original typed outcome visible even when a phase requires fresh proof.
- **Grouping can obscure a return across phases** → Mark the return where it occurred and retain predecessor order within headings. Parent status retains the full sequence.
- **Removing visible IDs weakens a text-based browser assertion** → Join the scoped saved projection and independent run/call/worker evidence in memory, then assert visible phase and task order, state and actual worker navigation. Keep identities out of reports and visible labels. RPC evidence alone cannot pass a rendering assertion.

## Migration Plan

Ship the UI and its projection in the same plugin package. Existing saved deliveries render from their existing records.
