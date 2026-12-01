# Design

## Context

`src/workflow.ts` routes every phase through one `agent()` call. BB inherits the parent’s provider, model, and reasoning when those options are omitted. At start, `src/loop.ts` resolves skills against the parent’s provider and stores the selected identities and digests with the handoff. Resume sends the current packaged workflow and carries forward those identities.

## Goals / Non-Goals

Use the same worker selection in the generated workflow and in skill discovery. Keep the existing clearance, settlement, and evidence checks as the boundary for worker actions.

## Decisions

### Emit a literal worker selection

Define the tuple once in the Loop source and render its values as literal `provider`, `model`, and `reasoningLevel` fields in the shared `agent()` options. Stock BB requires all three fields for an override. The live Codex catalog lists `medium` as the default reasoning level for `gpt-6.2-sol`. Literal fields let the existing stock validation calls at start and resume check the tuple before a submission is reserved. BB checks it again at worker dispatch and continues to manage inherited permissions.

### Resolve skills for the worker provider

Use the tuple’s provider for the native skill lookup and BB skill catalog filtering. Keep Propose optional when a change is admitted from an existing plan. Store the provider used for skill discovery alongside the selected identities. A skill-backed resume with a missing or different provider marker resolves the required skills before reservation, then saves the provider and new identities together with the new attempt. The record and submitted arguments carry the same selections. Later attempts using the same worker provider retain their selected paths and digests. Archive intent observation takes its existing skill-free path.

### Verify the production selection and keep stock integration deterministic

Exercise the unmodified workflow in the existing script tests and assert the emitted selection across phases, including revision and repair. Keep the disposable stock integration running with its deterministic ACP provider. Substitute the fixture tuple at the shared selection in a temporary package used by that test so both the generated script and skill discovery use the same fixture provider. Keep the installed production package fixed. Use stock validation on the unmodified generated source in a Codex environment to prove BB recognizes the production tuple.

## Risks / Trade-offs

An eligible parent can use a different provider, but its Loop workers now depend on Codex and on the skills available to Codex on that host. Model validation and skill resolution report failures before Loop reserves a new submission. If the catalog rejects the selection at dispatch, stock history records the phase and selection error on the failed run before a worker starts.

Resolved provider, model, and reasoning are part of BB’s replay identity. Calls with a changed selection can run again on resume. Loop’s existing input checks, attempt binding, and archive reconciliation continue to govern clearance for those calls.

## Migration Plan

An in-flight run continues with the source already submitted to BB. New starts and owner-requested resumes use the updated source. Legacy handoffs acquire the worker skill provider marker only when a new attempt refreshes their skill selection.
