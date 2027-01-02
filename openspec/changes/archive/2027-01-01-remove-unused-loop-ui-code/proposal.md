# Remove unused Loop UI code

## Why

Loop's delivery widget was adapted from the BB 0.52.0 Workflows app. Comparing the two shows UI and RPC code that nothing in production calls. The change "Show one live Loop delivery with exact attempt history" moved the widget to one delivery view, but it left the two RPC methods it replaced, their server lookups and a per-run refresh tag in place. Two copied registry components are never imported, and one 847-line file is used only for its 65-line status pill. Tests still exercise the unused methods, so each change to the delivery view has to keep code that no user reaches working. Following "Prefer deletion" in the design principles, this change removes that code. What the owner sees does not change.

## What Changes

- **Unused RPC methods.** `loopActiveRuns` and `loopRunView` are removed from the UI contract (`src/ui-contract.ts`) and from the registration in `src/execution-ui.ts`. The widget reads only `closeout`, `loopDeliveryView` and `loopStopRun`. `loopDeliveryView` with a `runId` already returns the same attempt view and the same null for another owner.
- **Executor lookups behind them.** `active()` and `details()` are removed from `phaseExecution` in `src/phase-execution.ts` and from the `execution` object that `src/loop.ts` passes to the server.
- **Per-run refresh tag.** `executionTag` is removed from the contract and from the invalidation in `src/loop.ts`, along with the run ID that the store's change callback in `src/handoffs.ts` passes only for this tag. Every save still invalidates the closeout and owner tags, and `loopDeliveryView` subscribes only to the owner tag.
- **Unreachable copied components.** `components/ui/prompt-stack-disclosure.tsx` and `components/ui/chrome-style-tokens.ts` are deleted.
- **Status pill.** `components/ui/workflow-progress.tsx` is trimmed to `WorkflowStatusPill`, its state type and label table. The file keeps its provenance header and notes the trim.
- **Tests.** Every existing assertion that used a removed method, lookup or tag is ported to `loopDeliveryView`, the owner tag or the saved attempt. No assertion is dropped without an equivalent one. The import lines and test-client call sites that the ports need change with them. This includes the packaged harness `tests/stock-integration.py`.

No setting, CLI command, status field, saved record field, operator document or canonical requirement changes. `NOTICE` and `LICENSES/BB-WORKFLOWS.txt` stay accurate as written.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. The change sets `skip_specs: true`. "Closeout card refresh" requires Loop to "invalidate the affected composer, delivery and attempt views" and says saved execution changes "invalidate affected run views". The composer card, the delivery preview and the delivery panel with its selected attempt are the only views. After the change they are still invalidated on every save through the owner tag. No requirement or scenario names the removed methods, the lookups or a per-run tag. The design explains the reasoning in "Spec decision".

## Impact

- Code: `src/ui-contract.ts`, `src/execution-ui.ts`, `src/phase-execution.ts`, `src/loop.ts`, `src/handoffs.ts` (change-callback signature only), `components/ui/workflow-progress.tsx`. Two files are deleted under `components/ui/`.
- Tests: `tests/phase-execution.test.ts`, `tests/lifecycle.test.ts`, `tests/closeout.test.ts`, `tests/background-registration.test.ts` and `tests/stock-integration.py`. The design lists each changed assertion.
- RPC: the plugin stops registering `loopActiveRuns` and `loopRunView`. Only this plugin's app calls them, and it no longer does. An older app bundle still open in a browser after an upgrade would get "unknown method" from these calls, but the current app never makes them, and old loops are abandoned.
- Bundle: checked by building a copy with the component part of the change. The `app.js` bundle is the same apart from minifier names, and `server.js` and `host.js` are byte-identical. `app.css` loses 54 rules for class names that appear only in the removed component code. The RPC part removes the two method definitions from both bundles.

Out of scope: the rest of the copied registry components (they are kept whole; see the design), exports used only inside their own module, the delivery view's behavior, Stop, decisions, closeout and any change to delivery authority.
