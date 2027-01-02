# Proposal

## Why

When a delivery reaches a consequential choice, the parent can already record a human answer and resume the work. The delivery view shows the hold, but the parent must relay the question and transcribe the response, and a lost reply can leave it unclear which words reached Loop.

## What Changes

- Let the owning parent present an existing human decision in BB's composer after investigating the issue. Show the question, context, options and consequences, a reasoned recommendation and space for a custom answer. Keep routine problems with the parent.
- Connect the existing delivery widget to that interaction. Show the state of the decision on the original attempt across reload, through interpretation, resumption and completion. Keep private details out of shared Loop views.
- Save the exact response and its source before reporting receipt. The parent can clarify an ambiguous answer, record its interpretation separately and explicitly resume at the permitted boundary. Preserve the parent conversation route where the renderer is unavailable.
- Keep dependent work paused on cancellation, missing proof and stale submissions. Retain the original BB interactions for worker questions and permissions, the existing owner controls, one phase per run and explicit parent advance.
- Exercise the packaged composer after reload with a scripted custom answer while the parent is idle. Check detached result delivery separately with active and idle scripted parents. Distinguish scripted responses from human input, native approvals, tool messages and completion notices.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers presentation, durable responses, parent interpretation, scoped continuation, clearance and private decision history.
- `bb-test-trials` covers the rendered idle decision, scripted recovery controls and attribution of responses and parent activity.

## Impact

Update the server tool and agent configuration, app interaction and progress views, handoff and decision checks, parent CLI and skill, worker context, operator references and disposable trials. Use the supported BB and plugin SDK with the existing cooperating-parent trust boundary. No new service, client authorization endpoint, identity guarantee, model subscription or project setting is required.
