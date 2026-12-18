# Tasks

Work on one task at a time, in order. Start each task with its failing regression where one applies, and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. Behavior

- [x] 1.1 Tests per design.md Decision 3. `acceptedRevision(t)`, `completedRun(run)` and `f.api.reconcile()`, then the parent's `f.api.advance("parent", completedId)`. It returns the successor's `workflowId`, `stockStatus` and `phase`, with `f.dispatches` unchanged. Repeat with a due deferred recovery (`deferredApply`) started by `reconcile()`. Verify: both tests pass.
- [x] 1.2 Regression: status for a not-yet-due recovery shows `recovery.kind` `"scheduled"` with the instruction from design.md Decision 2. Update the string in `src/loop.ts`, any test or doc that quotes it, and the paraphrasing passages in `docs/reference/status.md` (the deferral paragraph and the `scheduled` row) and `docs/guides/review-repair-resume.md` (the scheduled-recovery sentence) per design.md Decision 2, so they say that background reconciliation starts a due successor and the owning parent may also run `advance`. Verify: this test and the existing scheduled-recovery tests pass (`--test-name-pattern "scheduled|recovery"`), and the docs test (`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`) passes.

## 2. Skill and guide

- [x] 2.1 Update `skills/openspec-loop/SKILL.md` and `docs/guides/follow-progress.md` per design.md Decision 1. Verify: the documented-commands test (`--test-name-pattern "documented Loop commands"`) and `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` pass, and `grep -n "stop" skills/openspec-loop/SKILL.md` shows the stop control in the receipt paragraph.

## 3. Check

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate guide-parent-automatic-recovery --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
