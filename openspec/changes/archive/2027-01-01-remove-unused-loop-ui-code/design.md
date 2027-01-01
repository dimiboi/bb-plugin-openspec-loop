# Remove unused Loop UI code

## Context

The plugin app registers four surfaces: the composer banner and the chat preview (`LoopProgressBanner`, `LoopPreview`), the delivery tab (`LoopRunPanel`) and the decision form (`LoopDecision`). These read three RPC methods: `closeout`, `loopDeliveryView` and `loopStopRun` (`src/execution-app.tsx`, `src/decision-form.tsx`). The settings section reads `readSettings` and `savePreferences` (`app.tsx`).

The server also registers `loopActiveRuns` and `loopRunView` (`src/execution-ui.ts`), declared in `src/ui-contract.ts` and served by `active()` and `details()` in `src/phase-execution.ts`. Every store write invalidates `loop-closeout:<owner>` and `loop-executions:<owner>`. It also invalidates `loop-execution:<runId>` (`executionTag`) for the run ID that the store passes to its change callback (`src/handoffs.ts`, `src/loop.ts`). Only `loopRunView` subscribes to the per-run tag. `loopDeliveryView` subscribes to the owner tag alone, so every save already refreshes every view the owner has open.

## Goals / Non-Goals

Goals: remove the UI and RPC code that no production path reaches, keep every existing test assertion's intent, and leave what the owner sees unchanged.

Non-goals: changing the delivery view, Stop, decisions, closeout or any saved record; trimming the copied registry components that are in use; removing exports used only inside their own module; anything outside the UI and RPC layer except the store end of the per-run tag (Decision 2).

## How the inventory was established

- **Reachability.** A script parses each TypeScript file with the TypeScript compiler. It follows relative `import`, `export … from` and dynamic `import()` specifiers, resolving `.js`, `.ts`, `.tsx` and extensionless paths, from the three plugin entries `app.tsx`, `server.ts` and `host.ts`. It reaches 55 of the 57 source files outside `tests/`, `openspec/` and `node_modules/`. The two it misses are `components/ui/prompt-stack-disclosure.tsx` and `components/ui/chrome-style-tokens.ts`. No test imports either.
- **Symbol use.** For every export of the files in scope and of the files they import, the TypeScript language service (`findReferences` over the `tsconfig.json` program, which includes `tests/`) counted the references in the same file, in other source files and in tests.
- **Client reads.** `src/execution-app.tsx` calls `experimental_useRpcQuery` for `closeout` and `loopDeliveryView` and `experimental_useRpcMutation` for `loopStopRun`. `src/decision-form.tsx` makes no RPC call. `app.tsx` calls only `readSettings` and `savePreferences`.
- **Bundles.** `bb plugin build` (BB 0.52.0) works here. In the current `app.js`, `WorkflowProgress`, `WorkflowPhaseStrip`, the prompt stack and the chrome tokens are absent because the bundler drops unused exports. `loopActiveRuns`, `loopRunView` and the per-run tag prefix appear once each, as contract entries. A scratch copy was built with the two files deleted and `workflow-progress.tsx` trimmed to the pill. Its `app.js` has the same size and matches the original apart from minifier-chosen names. `server.js` and `host.js` are byte-identical. `app.css` shrinks from 119,185 to 101,913 bytes. It loses 54 class rules, and none are added. Tailwind generates a rule for every class name it finds in any scanned source file, and these 54 names appear only in the removed component code.
- **Whole-change prototype.** The full change, including the test ports below, was applied to a scratch copy of the starting revision. The type check and `bb plugin types --check` pass, the build succeeds, and neither bundle contains the removed method names or the per-run tag prefix. `npm test` passes 1364 of 1384, the same count as the starting revision. Both runs fail the same 20 host, preflight, Git and process tests that the local sandbox limits. No test is lost.

## Inventory

| Item | Evidence | Decision |
| --- | --- | --- |
| `loopActiveRuns` contract entry and handler | No client read. Referenced only by the registration and by `tests/phase-execution.test.ts` and `tests/background-registration.test.ts` | Remove |
| `loopRunView` contract entry and handler | No client read. Referenced only by the registration, those two test files and `tests/stock-integration.py` | Remove |
| `active()` and `details()` in `phaseExecution`, and their entries in the `execution` object in `src/loop.ts` | Only consumers are the two removed handlers and the tests: in `tests/phase-execution.test.ts`, 31 calls through the RPC test client (25 `details`, 6 `active`) and 16 direct `execution.details` calls, one of them inside the client's `stop`; one direct call in `tests/lifecycle.test.ts` | Remove, along with the `executionView` import in `src/phase-execution.ts` that only they use |
| `executionTag` and the per-run tag in the invalidation | Only `loopRunView` subscribes. Also asserted in `tests/phase-execution.test.ts` (two uses of `executionTag` and one literal `"loop-execution:"` string), `tests/lifecycle.test.ts` and `tests/closeout.test.ts` | Remove |
| Run-ID argument of the store's change callback (`write`, `save`, `updateExecution` in `src/handoffs.ts`) | Its only reader is the per-run tag in `src/loop.ts`. Asserted by "late predecessor evidence refreshes its delivery" in `tests/closeout.test.ts` | Remove (Decision 2) |
| `loopDeliveryView`, `loopStopRun`, `closeout`, `ownerExecutionsTag`, `deliveryView`, `registerExecutionUi`, `runOutcome`, `publicLaunchDiagnostics`, `LoopRunView`, `LoopDeliveryView`, preview and panel identifiers | Read by the app, the delivery view or `src/loop.ts` | Keep |
| Exports of `src/execution-projection.ts`, `src/execution-evidence.ts`, `src/execution-record.ts`, `src/decision-*.ts(x)`, `src/closeout.ts`, `server.ts` | Each has a production consumer or is used in its own file. `row` in `src/closeout.ts` is used only in that file, as the card schema | Keep. The unused `export` keyword is out of scope |
| `components/ui/prompt-stack-disclosure.tsx` | Unreachable from any entry. No references outside the file | Remove |
| `components/ui/chrome-style-tokens.ts` | Imported only by the prompt stack | Remove |
| `components/ui/workflow-progress.tsx` (847 lines) | Only `WorkflowStatusPill` is imported (`src/execution-app.tsx`). `WorkflowProgress`, `WorkflowPhaseStrip` and the progress types have no reference outside the file | Trim to the pill (Decision 3) |
| `activity-motion.tsx`, `activity-row.tsx`, `activity-row-styles.ts` | `ActivityRowIcon`, `ActivityRowText` and `ActivityRowState` are used by `src/execution-app.tsx`. After the trim, `activityRowClass` and `activityMetaClass` lose their only consumer | Keep whole (Decision 4) |
| `select.tsx`, `settings-section.tsx`, `icon.tsx`, `responsive-overlay.tsx`, `overlay-anchor.ts`, `overlay-trigger.ts`, `motion.ts`, `coarse-pointer-sizing.ts`, `hooks/*`, `lib/*` | Reachable through `app.tsx` (`Select`, `SettingsList*`) and `src/execution-app.tsx` (`Icon`). Unused exports include `SelectGroup`, `SelectLabel`, `SelectSeparator`, five `Settings*` components, 21 of 22 `COARSE_POINTER_*` constants, `usePrefersReducedMotion`, `LIST_HOVER_TRANSITION` and `formatHomePathForDisplay`. The sampled ones (`SettingsDetailRow`, `formatHomePathForDisplay` and a coarse-pointer class string) are absent from `app.js` | Keep whole (Decision 4) |
| `NOTICE`, `LICENSES/BB-WORKFLOWS.txt` | Still describe adapted Workflows app and RPC code and registry components that remain | Keep unchanged |

## Decision 1: port tests to the delivery view, not to a replacement lookup

`loopDeliveryView` with a `runId` returns the same `LoopRunView` as `selected`. It returns null for another owner and for an unknown run, and rejects a malformed run ID or an extra key with `invalid_input`, because its input is strict. So the RPC-level assertions move to it unchanged. Direct `execution.details` calls in tests read saved execution facts such as `completion`, `cancellation` and `acceptance`, which `LoopRunView` does not carry. They read the saved attempt through `f.store.execution(runId)` and the production `executionView`. Where such a call checked owner scoping, the check moves to the delivery view, whose owner check is production code.

Alternative: keep `details()` as an internal test seam. Rejected, because it would keep the removed method's code alive only for tests.

## Decision 2: remove the per-run tag end to end

The store passes a run ID to its change callback only so that `src/loop.ts` can add the per-run tag. Removing the tag without the argument would leave a parameter that nothing reads and a test that asserts it. So `onChange` takes only the owner, `write` and `save` lose their run-ID parameter, and `updateExecution` calls `save(row.handoff)`. This is the store end of the same invalidation path, not separate dead code. What each write invalidates is otherwise unchanged: the closeout and owner tags, for the current owner and for any previous owner.

## Decision 3: trim `workflow-progress.tsx` in place

Options:

1. **Trim in place (recommended).** Keep `WorkflowStatusPillState`, the `STATUS_PILL` table and `WorkflowStatusPill` with their imports (`Icon`, `IconName`, `cn`). Keep the vendored header and add one line saying the file is trimmed to the status pill.
2. **Move the pill.** Put it in `src/execution-app.tsx` or a new Loop file and delete `workflow-progress.tsx`.

Trim in place. The pill is registry code, and keeping it under its upstream file name with the vendored header lets a reader compare it with the `@bb/workflow-progress` item at the pinned tag. `NOTICE` and the licence need no edit. Moving it into `src/execution-app.tsx` would mix registry component code into a file adapted from the Workflows app. A new file would need its own provenance line and changes the import in `src/execution-app.tsx` for no benefit. The cost is a file name that describes more than the file now holds, and the header states the trim.

After the change, the adapted Workflows code is `src/execution-app.tsx`, `src/ui-contract.ts`, `src/phase-execution.ts`, `src/execution-evidence.ts` and `src/workflow-selection.ts`. The registry components are the activity row files, the trimmed status pill, and the select and settings components with their dependencies under `components/ui/` and `lib/`. `NOTICE` names both groups.

## Decision 4: keep reachable registry copies whole

Rule: delete a copied file that nothing reaches, and keep a reachable registry copy whole. `workflow-progress.tsx` is the exception, because 90% of its lines serve components Loop never renders. The unused exports in the other reachable files are small, and the bundler already omits them from `app.js`. A whole copy can be compared with, or replaced by, the registry item in one step. Trimming each would turn every vendored file into a local variant. Their class names keep some unused rules in `app.css`, which is a size cost and not a behavior change.

## Spec decision

Use `skip_specs: true`. "Closeout card refresh" requires Loop to "invalidate the affected composer, delivery and attempt views". Its scenario "A background step changes a record" says saved execution changes "invalidate affected run views and any affected card data". These describe what the owner sees refreshed, not a tag per run. The views are the composer card (`closeout`), the preview and the panel (`loopDeliveryView`), and the panel's selected attempt (`loopDeliveryView` with `runId`). Each is still invalidated on every save through the closeout or owner tag. "Attempt preview and progress" describes one preview, the history and a details panel with exact attempt selection, all served by `loopDeliveryView`. No requirement names the removed methods, lookups or tag. A delta would restate unchanged behavior.

## Existing test assertions that change

Each replacement keeps the original intent. "Fails if" names the regression it still catches.

| Location (starting revision) | Current assertion | Replacement | Fails if |
| --- | --- | --- | --- |
| `tests/phase-execution.test.ts` `uiClient` and its call sites | `details(runId, owner)` calls `loopRunView`. `active(owner)` calls `loopActiveRuns`. `stop` reads `execution.details` | `uiClient(api, store)` takes the fixture's store explicitly. In the prototype, a module-level store was shared across subtests and read a closed database. `details(runId, owner)` returns `loopDeliveryView({ ownerThreadId: owner, handoffId, runId }).selected ?? null`, where `handoffId` comes from `store.execution(runId)`, or from the owner's open handoff for an unknown run ID. If the owner has no open handoff, there is no `handoffId` and the call fails with `invalid_input` instead of returning null. No current assertion depends on that: the one unknown-run call uses the parent owner, which has one. The delivery view's `selected` also returns null for a duplicate or ambiguous history or when there is no current attempt, and reports `canStop` as false for incomplete history. No current assertion reaches these cases. `active` is removed. `stop` reads `handoffId` and `state` from the same delivery view. The handler types use `loopDeliveryView` | Every assertion made through `details` still checks the attempt view the panel shows. Every call site passes the store, and the `loopRunView` contract type becomes `loopDeliveryView` |
| Same file, "Loop preview and panel parsers bind only exact handoff IDs" | `loopRunView.tags({ ownerThreadId, runId })` equals the owner and per-run tags | `loopDeliveryView.tags({ ownerThreadId, handoffId, runId }, { delivery: null })` equals `[ownerExecutionsTag(parentId)]` | The delivery view stops subscribing to the owner tag, or subscribes to another tag |
| Same file, "saved active and exact historical views…": `ui.active()` equals `[pending]` | The in-flight attempt is listed as active | `pending.active` is true, and the delivery's `current` equals `pending` | The in-flight attempt is not the delivery's current attempt or is not marked active |
| Same test: `ui.active(conflictingId)` is empty; `ui.details(runId, conflictingId)` is null | Another owner sees nothing | `loopDeliveryView` for `conflictingId` returns null, both without and with `runId` | Another owner can read the delivery or the attempt |
| Same test: `ui.call("loopRunView", { …, workerId })` rejects | Extra input is refused | `ui.call("loopDeliveryView", { ownerThreadId, handoffId, runId, workerId })` rejects with `invalid_input` | The delivery view input stops being strict |
| Same test: `reloadedUi.active()` is empty after completion; later `active()[0].state` is `reserved` | Completed attempt is no longer active; the new reservation is | The delivery's `current.active` is false after settlement, and `current.state` is `reserved` after the reservation is added | A completed attempt still reads as active, or the new reservation is not the current attempt |
| Same test: some invalidation carries the owner and per-run tags | The run's writes refresh its views | Clear `f.invalidated` before `f.begin()`. After settlement, some invalidation carries `ownerExecutionsTag(parentId)` | Result or settlement writes stop refreshing the owner's views |
| Same file, "workerless rejection and hold…" and "deletion after the final dispatch read…": `ui.active()` is empty | A held, rejected or deleted attempt is not active | The delivery's `current` is that run, with `active` false | A held, rejected or deleted attempt reads as active |
| Same file, "launch snapshots the inherited selection…": some invalidation includes the literal `"loop-execution:" + e.id` | Launch writes refresh the run's views | Some invalidation includes `ownerExecutionsTag(parentId)` | Launch writes stop refreshing the owner's views. The original was satisfied by any write while the attempt was current, so this is equally strong |
| Same test: `execution.details({ ownerThreadId: "foreign", runId })` is null | Reads are owner-scoped | `loopDeliveryView` for owner `"foreign"` with that `runId` returns null | Another owner can read the attempt |
| Same file, the 14 other direct `execution.details` calls (in the launch snapshot, missed completion, provider error, older status read, external cancellation, queued cancellation and native permission denial tests) | Saved execution facts after each step, sometimes after `f.reload()` | Read `executionView` of `f.store.execution(runId)` through the `savedView` test helper, after the same `f.reload()` where the original reloaded | The saved completion, cancellation, acceptance, worker or state differs, as before |
| Same file, "delivery pages follow predecessor order…": `ui.details(runId)` equals `first.selected` | The attempt view equals the delivery's selected attempt | `first.history` entry for that run equals `first.selected` | The `selected` branch of the delivery view changes the projection. Both values come from the same projection call (`src/execution-ui.ts`), so this is weaker than the original comparison of two read paths, one of which is removed. A direct port would compare a call with itself |
| `tests/lifecycle.test.ts`, pruning test: `execution.details({ ownerThreadId: "parent", runId: run })` is null | A pruned attempt cannot be read | `f.store.execution(run)` is `undefined`. The delivery-view null check above it stays | The pruned attempt remains saved or readable |
| Same file, "advance after missed deletion": exactly one invalidation carries `executionTag(review run)` | Recording the missed deletion refreshes that attempt's view once | Snapshot the full delivery view (every attempt, not only the Review attempt's view) at every owner-tag invalidation through `f.hooks.invalidate`. Exactly one snapshot flips the Review attempt's `workerDeleted`, and it equals the previous snapshot with only that flag set | The deletion write does not refresh the owner's views: the flip then appears with another write's changes, or not at all. A second write that does not flip the flag again is not caught, though the original count caught it. Checked on the prototype: it fails when `updateExecution` writes without notifying |
| `tests/closeout.test.ts`, "owner and phase writes invalidate the exact owner and attempt surfaces" | Every write invalidates closeout, owner and per-run tags | Expected tags are the closeout and owner tags. The title becomes "…the exact owner surfaces" | A write stops invalidating either tag, or adds another |
| Same file, "late predecessor evidence refreshes its delivery without retargeting the head" | The callback receives `[owner, predecessor run]` | The callback receives `["parent"]` | A predecessor write stops notifying its owner or notifies another owner. Checked on the prototype with the same mutation |
| `tests/background-registration.test.ts` | Registered methods include the two removed ones | `["closeout", "loopDeliveryView", "loopStopRun", "readSettings", "savePreferences"]` | A removed method is still registered, or a used one is missing |
| `tests/stock-integration.py` `panel()` | `loopRunView` equals the delivery's `selected` and its history entry | `view = delivery["selected"]`, which equals its history entry, and its fields are compared with the CLI receipt as before | The packaged delivery view's selected attempt disagrees with its history or with the CLI receipt |
| Same file, `ownership_case` | `loopRunView` for another owner returns null | Removed. The next assertion, `loopDeliveryView` for another owner with the same `runId` returning null, covers it | Unchanged |
| Import lines: `tests/phase-execution.test.ts`, `tests/lifecycle.test.ts` | Both import `executionTag`. The first types its handlers with `loopUiRpcContract.loopRunView` | Add an `executionView` import to `tests/phase-execution.test.ts` for the direct ports and type its handlers with `loopDeliveryView`. Drop `executionTag` from both imports and import `ownerExecutionsTag` in `tests/lifecycle.test.ts` (`tests/phase-execution.test.ts` already has it) | The type check fails on a stale or missing import |

No test is added or deleted, and the count stays at 1384.

## Findings outside scope

- No exported symbol outside the UI and RPC layer lacks a reference. Twenty exports are used only in their own module, for example `savedPreference`, `minimumOpenSpec` and `workerLifecycle`. Dropping the `export` keyword changes no behavior, so it is left alone.
- Fourteen registry copies under `components/ui/` and `lib/`, for example `select.tsx` and `settings-section.tsx`, have no per-file provenance line, while the activity row files and the status pill do. `NOTICE` covers registry components collectively, so it stays accurate. Adding the lines is a separate documentation change.

## Risks / Trade-offs

- [An app bundle from before the change that is still open after an upgrade calls a removed method] → The current app never calls either method, and older bundles stopped calling them when the delivery view shipped. Old loops are abandoned, so no compatibility path is added.
- [A class dropped from `app.css` is still applied somewhere] → Tailwind emits a rule only for class names it finds in source. The 54 dropped names appear only in the deleted or trimmed code. BB components rendered inside the plugin are styled by BB's own stylesheet. The apply step rebuilds and diffs `app.css` to confirm that nothing else is dropped.
- [The packaged harness cannot run here] → The hosted `stock-*` jobs run `tests/stock-integration.py`. `panel()` runs in several of them, including `stock-verify-only` and `stock-verify-fallback` (`verify_case`), `stock-archive-dispatch` (`archive_dispatch`, and `uncertain_decision` through its `decision-uncertain` case), `stock-ownership` (`ownership_case`, which also holds the removed other-owner check), `stock-retention` (`retention_case`) and `stock-node-free-path` (`interrupt()`). **Repository verification** requires all of them.

## Migration Plan

None. Saved records do not change, and no compatibility path is added.
