# Tasks

Acceptance criteria:

- **AC1. What the owner sees does not change.** The app still reads only `closeout`, `loopDeliveryView` and `loopStopRun`, with the same inputs, outputs and tags. Compared with the starting build, `app.js` differs only by the removed contract entries and minifier-chosen names. `app.css` loses only rules whose class names no longer appear in any source file. `server.js` and `host.js` differ only by the removed methods, lookups and tag. `npm test` runs the same number of tests as the starting revision, and the same tests pass.
- **AC2. The unused RPC and refresh code is gone.** The search `git grep -nE 'execution\.(active|details)\(|loopActiveRuns|loopRunView|executionTag|loop-execution:' -- . ':!openspec/changes'` finds nothing. It matches calls of the removed `execution.active()` and `execution.details()` lookups, not the unrelated `execution.active` field of the CLI receipt that `tests/fixtures/scripted-parent.mjs` and `tests/phase-execution.test.ts` read. It skips `openspec/changes/` because this change's own artifacts name every term. The plugin registers exactly `closeout`, `loopDeliveryView`, `loopStopRun`, `readSettings` and `savePreferences`. The store's change callback takes only the owner.
- **AC3. The copied components hold only what Loop uses.** The reachability check in the design reports no unreachable source file. `components/ui/workflow-progress.tsx` contains only the status pill under its vendored header, with a line noting the trim. `NOTICE` and `LICENSES/BB-WORKFLOWS.txt` are unchanged.
- **AC4. Every existing assertion keeps its intent.** Each changed assertion follows the design's table "Existing test assertions that change". The import lines and the `uiClient(api, store)` call sites that the ports need count as listed changes. No other line of an existing test changes, and no test is added or removed. The two ported invalidation assertions fail when `updateExecution` saves without notifying.

Use the pinned Node for every command: `export PATH="/opt/fnm/node-versions/v$(cat .node-version)/installation/bin:$PATH"`.

Focused check (F): `node --disable-warning=ExperimentalWarning --experimental-strip-types --test --test-timeout=120000 tests/phase-execution.test.ts tests/lifecycle.test.ts tests/closeout.test.ts tests/background-registration.test.ts tests/execution-app.test.ts`

Each numbered task is one commit. Test ports that also pass on the old code come before the removal they cover, so each replacement is shown to hold on the starting revision.

## 1. Base

- [ ] 1.1 On the starting revision, run F, `npm test`, `npm run typecheck` and `bb plugin build`, and copy `dist/` to `$TMPDIR` for comparison. Record the counts for the pull request. Expected on Linux with the pinned Node: F passes 408 of 408. `npm test` passes 1364 of 1384, with 20 failures in host, preflight, Git and process tests that the local sandbox limits. (AC1; F, `npm test`)

## 2. Remove the unused RPC methods and their lookups

- [ ] 2.1 In `tests/phase-execution.test.ts`, change `uiClient` to `uiClient(api, store)`, passing the fixture's store explicitly at every call site. Reimplement `details` and `stop` through `loopDeliveryView`, remove `active`, and type the handlers with `loopDeliveryView`. Port every `ui.active` use, the other-owner and strict-input checks, the tag contract assertion and the "delivery pages" comparison as the design's table states. Leave the `executionTag` assertions for group 3. F passes 408 of 408 on the old code. (AC4; F)
- [ ] 2.2 Port the direct `execution.details` calls. In `tests/phase-execution.test.ts`, the other-owner check moves to `loopDeliveryView`, and the remaining calls read `executionView` of `f.store.execution(runId)`, keeping each `f.reload()`. In `tests/lifecycle.test.ts`, the pruning check becomes `f.store.execution(run) === undefined`. F passes 408 of 408 on the old code. (AC4; F)
- [ ] 2.3 In `tests/stock-integration.py`, take `panel()`'s view from the delivery's `selected` and keep its history and receipt comparisons. Remove the other-owner `loopRunView` check in `ownership_case`, keeping the `loopDeliveryView` check that follows it. Check syntax with `python3 -m py_compile tests/stock-integration.py`. The packaged cases need a disposable BB install and run only in the hosted `stock-*` jobs. (AC4; `py_compile`)
- [ ] 2.4 Remove `loopActiveRuns` and `loopRunView` from `src/ui-contract.ts` and `src/execution-ui.ts`. Remove `active()` and `details()` from `src/phase-execution.ts`, along with its now-unused `executionView` import, and from the `execution` object in `src/loop.ts`. Update the method list in `tests/background-registration.test.ts`. Search with the AC2 command for `loopActiveRuns`, `loopRunView`, `execution.active(` and `execution.details(`: only `executionTag` and `loop-execution:` matches remain, and group 3 removes them. (AC2, AC4; F, `npm run typecheck`)

## 3. Remove the per-run refresh tag

- [ ] 3.1 Port the assertions that hold on both revisions. In `tests/phase-execution.test.ts`, replace the per-run tag checks in "saved active and exact historical views…" and "launch snapshots the inherited selection…" with owner-tag checks, clearing `f.invalidated` before `f.begin()` in the first. In `tests/lifecycle.test.ts` "advance after missed deletion", replace the per-run count with the owner-tag snapshot assertion through `f.hooks.invalidate`, and import `ownerExecutionsTag` instead of `executionTag`. F passes on the old code. (AC4; F)
- [ ] 3.2 Remove `executionTag` from `src/ui-contract.ts` and the per-run tag from the invalidation in `src/loop.ts`. In `src/handoffs.ts`, make the change callback take only the owner, remove the run-ID parameter of `write` and `save`, and call `save(row.handoff)` in `updateExecution`. In the same commit, change the two `tests/closeout.test.ts` assertions as the design's table states, including the test title. Run the AC2 search and find no match. (AC2, AC4; F, `npm run typecheck`)
- [ ] 3.3 Mutation check. Make `updateExecution` in `src/handoffs.ts` write its row without calling the change callback. Run `tests/lifecycle.test.ts` and `tests/closeout.test.ts`, and confirm that "advance after missed deletion" and "late predecessor evidence refreshes its delivery without retargeting the head" fail. Revert the mutation, confirm with `git diff` that nothing of it remains, and record the result for the pull request. (AC4; the two named tests)

## 4. Trim the copied components

- [ ] 4.1 Delete `components/ui/prompt-stack-disclosure.tsx` and `components/ui/chrome-style-tokens.ts`. Trim `components/ui/workflow-progress.tsx` to `WorkflowStatusPillState`, `STATUS_PILL` and `WorkflowStatusPill` with their imports, and add a line under the vendored header saying the file is trimmed to the status pill. Run the reachability check from the design: parse imports from `app.tsx`, `server.ts` and `host.ts`, following `.js`, `.ts`, `.tsx` and extensionless relative specifiers. It should report every `.ts` and `.tsx` file outside `tests/`, `openspec/` and `node_modules/` as reachable. Keep the script out of the repository. (AC3; `npm run typecheck`, `bb plugin types --check`, F)
- [ ] 4.2 Run `bb plugin build` and compare with the base copy. After replacing identifiers of up to three characters, `app.js` differs only by the two removed contract entries. For every class rule missing from `app.css`, confirm that its class name appears in no remaining file under `app.tsx`, `src/`, `components/` or `lib/`, and that no rule is added. Record the byte sizes for the pull request. `dist/` is ignored by Git. (AC1; `bb plugin build`, the comparison)

## 5. Verification

- [ ] 5.1 Run `npm run typecheck`, `bb plugin types --check`, F, `npm test`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`, `npm run test:docs:archived`, `bb plugin build` and `openspec validate --all --strict`. Confirm that `npm test` runs 1384 tests and fails only the 20 sandbox-limited tests recorded in 1.1. Confirm that existing test files differ from the base only in the assertions the design lists. Record the results for the pull request. (AC1 to AC4)
- [ ] 5.2 Run the privacy scan from `AGENTS.md` on each staged diff before committing. (Repository rules)

## Workflow follow-up

- Archive the change before the branch is first pushed.
- Rename the branch to a descriptive topic branch before pushing. The current name ends in an environment ID, which repository rules forbid pushing.
- In the hosted matrix, the `checklist` job runs `bash .github/verify.sh checklist`: unit tests, type check, plugin type check, archived docs, plugin build and strict OpenSpec validation. The `stock-*` jobs run `tests/stock-integration.py`. `panel()` runs in `stock-verify-only`, `stock-verify-fallback`, `stock-archive-dispatch`, `stock-ownership`, `stock-retention` and `stock-node-free-path` (through `interrupt()`), and the ported other-owner check runs in `stock-ownership`. **Repository verification** must pass. Record the results in the pull request.
