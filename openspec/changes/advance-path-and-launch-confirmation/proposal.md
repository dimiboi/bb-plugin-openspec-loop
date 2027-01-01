# Advance path and launch confirmation

## Why

The archived changes "consolidate transition authority" and "one fact list per action" gave the row facts behind Loop's launching commits one owner. Three things remained.

- The advance still runs through `resume`. An `advancing` parameter is threaded through six branches of a command whose own forms are the ordinary, Verify-only and decision resumes, so a reader has to separate two commands to see what either checks.
- Delegated launch authority is a mutable flag, `launchHeld: true | "inspection"`. An inspection that binds the worker must remember to write `"inspection"`, and the original launch deletes it. A future path that writes an attachment without that write would leave a delegated transition unheld.
- No test pins most of the delegated reads at the reservation, dispatch and clearance boundaries. The next boundary refuses the same condition, and the existing tests assert only that nothing was dispatched.

## What Changes

- `progress` evaluates the advance list, makes the advance's reservation reads through one helper, `qualifyAdvance`, and commits through one reservation function, `reserveSuccessor`, which `resume` also uses. The helper makes the reads the advance makes today, in today's order, with today's refusals. `resume` loses its `advancing` parameter and keeps its ordinary, Verify-only and decision forms.
- The `"inspection"` value of `launchHeld` is replaced by a recorded fact, `attachment.confirmed`. It is set only when the original launch's own read produced or matches the binding of an attempt that carries a grant. The policy's `held` and `predecessor-held` facts derive the hold: an attempt with `launchHeld: true`, or an attached attempt with a grant that lacks `confirmed`, is held. An attachment written by any other path is held by default.
- New harness tests pin the reads of all three boundaries on the current code, including a deterministic race with a passing control for each boundary. A removal pass shows that each of these reads, and each term of the hold derivation, fails a test when removed.

What is reserved, dispatched and cleared does not change, and no saved attempt outcome or status value changes. The saved attempt shape changes: `launchHeld` is never `"inspection"`, and an attachment can carry `confirmed`. Two existing assertions on `launchHeld` change accordingly.

The approved plan also proposed one evidence collector per boundary, the executor taking the parent permission mode from it, and one read per boundary. The design records why these are not done. Every duplicate read refuses in some ordering that no other read covers, and either single permission-mode read at dispatch changes an outcome. Without those, a collector would move reads without deleting any, and each boundary's reads would still span several functions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. "Parent-authorized phase transitions" requires qualification with "current governing evidence at reservation, before external dispatch and at live clearance as applicable". The same reads stay at those boundaries. "Current evidence governs live phase actions and Stop" stays as written. No requirement or scenario names `launchHeld`, its values or the attachment's fields. The status text about a worker that status verifies first during launch describes behaviour that stays the same.

## Impact

Code changes in `src/loop.ts` (`progress`, `resume`, `qualifyAdvance`, `reserveSuccessor`), `src/phase-execution.ts` (`attach`), `src/execution-record.ts` (`PhaseExecution.launchHeld` and `attachment`) and `src/transition-policy.ts` (`launchUnconfirmed`, `held`, `predecessor-held`). `checkDelegation`, `checkDelegatedLaunch` and the clearance's predecessor block in `phaseStep` stay as they are. New tests go in `tests/transition-policy.test.ts` and `tests/delegation.test.ts`. Two assertions in `tests/delegation.test.ts` change. No setting, CLI command, status field, operator document or contributor map changes.

A granted delivery saved by the old code suspends at its next completion and needs an explicit parent `advance`, because its attachments carry no `confirmed`. Old loops are abandoned, so no migration is added.

Out of scope: moving or removing any external read, the dispatch and clearance code paths, settlement internals, the sole-dispatch check's position, the compare ignore list and its contract cases, archive closeout, decisions, result acceptance, Stop, the UI and any change to delivery authority.
