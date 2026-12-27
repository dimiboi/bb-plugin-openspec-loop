# Proposal

## Why

Loop already decides when a reviewed change may advance, but it relies on a second plugin to run the worker and prove which attempt ran. Running each phase directly lets Loop keep that proof with its own acceptance and retain the familiar Workflows UI through native Archive and checkout release.

## What Changes

- Adapt BB 0.52.0 Workflows execution and UI for one independent worker per authorized Loop phase attempt. Preserve the upstream license and notices in distribution and rely on BB for worker execution and effective permissions.
- Give each reserved attempt a stable run ID and preview, including rejected and uncertain launches. Keep live progress, details and the right panel, with worker navigation and Stop scoped to verified attachments. Keep the passive Loop closeout card for the delivery as a whole.
- Preserve BB's CLI context checks for the owning parent and Archive helper. Keep UI Stop scoped to external cancellation. A proved no-worker rejection can be closed explicitly after full predecessor settlement, while an uncertain launch retains its claims under the existing safeguards.
- Verify an actual Review and its UI on disposable BB first. Use the same execution path for Revise, Apply, Repair, Verify and native Archive, then remove the stock path in the same change and pull request. Ordinary BB Workflows can operate alongside Loop.
- **BREAKING** Loop receipts and status identify Loop executions. Stock run IDs, stock CLI history and earlier stock-backed handoffs are outside the new execution contract. Delivery requires no Workflows installation or new operator configuration.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers execution, worker identity and settlement, owner controls, completion and the attempt UI backed by Loop records.
- `bb-test-trials` covers disposable packaged delivery, attributable observations, fault cases, Workflows independence and coexistence.

## Impact

The Loop coordinator, handoff storage, worker assignments and tools, phase model resolution, CLI and frontend change together. Remove the stock transport and script wrapper. Update the parent skill, operator guides, contributor harness and hosted verification coverage. Reuse existing OpenSpec workspace and archive evidence, durable claims, owner decisions and BB worker settlement checks.
