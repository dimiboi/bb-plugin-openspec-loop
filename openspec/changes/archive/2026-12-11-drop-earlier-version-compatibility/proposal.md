# Proposal

## Why

Loop has never been released. Its only user runs the latest version, and every handoff recorded by an earlier version is closed. Yet the code, tests and spec still carry paths written only for those earlier versions:

- old handoff record shapes;
- the coordinator database that predates handoff records;
- handoffs from before Loop stopped writing plans;
- model choices rebuilt from old stock history;
- Archive assignments from an older workflow source that are still live after an update.

This compatibility code makes the settlement and resume logic harder to read and change, and it protects nobody. Removing it now also keeps the next change, which reworks how claims are released, from having to account for record shapes no current code writes.

## What Changes

- **BREAKING** Loop supports only handoff records written by the current version. A record from an earlier version is no longer read, resumed or closed. Operators finish or close running handoffs before updating Loop, and a handoff never runs across an update of the plugin.
- **BREAKING** The `bb openspec-loop legacy` command and the start conflicts against the pre-handoff coordinator database are removed.
- Resume no longer rebuilds worker model choices from stock history. Every handoff carries the phase selections frozen at start, and resume uses them.
- Removed the paths for handoffs recorded before Loop stopped writing plans: refusing an unfinished Propose plan, ignoring a frozen Propose selection, and reading stored briefs and existing-plan options.
- The Archive worker always receives the stock result protocol. The `archiveResult` opt-in and the older `observe` response for assignments without it are removed.
- Settlement no longer falls back for records that lack writer-grant evidence, the single-answer decision field, the prior-worker list, the skill provider field, the Verify fingerprint or the older missing-exit exception fields.
- The canonical spec has already been edited directly, ahead of this change: it dropped 17 scenarios that existed only for earlier versions and reworded 9 that mentioned them, and no requirement was removed. OpenSpec deltas cannot drop single scenarios from a requirement, so this change carries no spec delta. Its code now catches up with the edited spec.
- Docs and the installed skill drop the `legacy` command, the section on resuming a handoff from before plan-first start, and "historical selection" wording. They add one operator rule: finish or close running handoffs before updating Loop. `PLUGIN_OVERVIEW.md` also gets its stale OpenSpec version corrected to the 2.3.0 minimum, a fix left over from the standalone-OpenSpec change.

## Capabilities

### New Capabilities

### Modified Capabilities

None through a delta. `openspec-change-loop` was edited directly in `openspec/specs/openspec-change-loop/spec.md`, and the change sets `skip_specs: true`. The edited areas are start, plan review, run control, intake, worker titles, stock workflow execution, main-spec proof, Archive's next action, owner closure, writer settlement, direct Verify, Verify recovery status, phase model preferences, automatic retry and Review scope classification.

## Impact

- **Code:** `src/handoffs.ts` (record type, legacy table checks), `src/loop.ts` (resume, settlement fallbacks, Archive `observe`), `src/worker-preferences.ts` (history-based model recovery), `src/cli.ts` (`legacy` command), `src/workflow.ts` (Archive assignment and instructions), `src/native-closeout.ts`, `src/host-contract.ts` and `host.ts` (the `observe` settled flag), `server.ts` (worker tool schema).
- **Tests:** `tests/workflow.test.ts` and its harness, `tests/phase-preferences.test.ts`, `tests/native-closeout.test.ts`, the packaged stock cases in `tests/stock-integration.py` and the fixture agent.
- **Docs and skill:** `skills/openspec-loop/SKILL.md`, `docs/guides/close-out.md`, `docs/guides/start.md`, `docs/guides/review-repair-resume.md`, `docs/guides/follow-progress.md`, `docs/reference/cli.md`, `docs/reference/phases.md`, `PLUGIN_OVERVIEW.md`.
- **Data:** the existing local plugin database holds only closed handoffs from earlier versions. It is moved aside before updating to this version, so Loop starts with an empty handoff table.
