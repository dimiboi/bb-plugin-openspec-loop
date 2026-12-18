# Tasks

Work on one task at a time, in order. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`, not one long command. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched, including the earlier increments' results and the planning edits under `openspec/changes/recover-interrupted-delivery/`. Use the Node version in `.node-version`.

## 1. Exact reconciliation

- [x] 1.1 Implement design.md Decisions 1 and 2 in `src/loop.ts` and `src/stock.ts`. Add tests in `tests/workflow.test.ts` for: a lost acknowledgement on start and on resume; a mismatched run ID hint; a moved parent; definitive rejection before creation restoring the predecessor; a delayed exact completion that reconciles a held resume once, while a repeat replays the result; a stop recorded before the late notice; initial abandonment still allowed; and abandonment of a resume reservation refused. Verify: these tests pass, together with the existing journal, crash-injection and completion-notice tests.
- [x] 1.2 Implement design.md Decision 3. Add a test where completion replay, a repeated `advance` and a manual resume overlap on the same completed run, using the harness's barriers or interleaved promises. Assert exactly one successor reservation, one stock launch and unchanged evidence on the losers. Also assert that a trigger carrying an older run ID than the current binding changes nothing. Verify: the test passes.

## 2. Retry dispatch records

- [x] 2.1 Implement design.md Decision 4 in `src/loop.ts`, `src/handoffs.ts` and, where history parsing belongs, `src/stock.ts`. Add tests for: a stock replacement that fails before clearance, reported once with its failure; a provider retry in the same worker kept distinct from a replacement under the same call; duplicate events and a store reopen producing identical entries; an existing automatic step backfilled once; a missing identifier recorded explicitly, not merged; and an automatic step for a replacement that never obtained clearance, listing its omitted identifiers in `missing`; and a plan-revision step recorded on owner resume with no live call, which omits `call` and `worker`, lists them in `missing` and no longer carries the `resume` and `loop` placeholders. Verify: these tests pass, together with the existing automatic step and retry clearance tests.

## 3. Docs and check

- [x] 3.1 Update `docs/reference/status.md` per design.md Decision 5, including the `automaticSteps` shape, and add a test that compares the documented field names with fixture status output. Verify: the docs test (`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`) and the new test pass.
- [x] 3.2 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate reconcile-stock-dispatches --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
