# One fact list per launching action

## Why

`src/transition-policy.ts` keeps one ordered fact list for each of 16 stages, copied from where the checks used to sit. A removal pass showed that 129 of its 144 entries change nothing that is saved or dispatched today. At the three commits the whole-row compare refuses the same state first. At the earlier stages a later stage refuses it. The archived change "consolidate transition authority" gave each difference between stages a verdict: six are intended and ten have no recorded reason. A reviewer still has to read 16 lists to learn what one action requires, and a fact added to one stage is easy to forget at the next.

## What Changes

- Each launching action gets one ordered fact list: advance (reserve the successor), dispatch (send it to BB) and clear (grant its worker the first clearance). Every stage of the action evaluates that list as an early refusal, and the commit evaluates it again on the fresh row. Where a stage cannot evaluate a fact, the design says why.
- The six intended differences stay, as delegated-only entries or as stage-specific entries beside the shared list. The completion trigger keeps its own list.
- Each caller keeps a small map from fact to the form it reports today. The facts and their order are shared. The forms stay with the caller.
- The commits keep every entry the compare shadows and gain the rest of their action's list. A fact that only the compare refused before is refused in the compare's own form.
- Three stages that evaluated the same row as an earlier stage of the same call are removed: `reserve-ready`, `attached` and `clear-ready`. Their external reads stay where they are.
- `checkDelegatedLaunch` loses its checks of the successor's grant and the submission reason, which the reservation already proves. The `not-settled` entry becomes parent-only, because a delegated transition always refuses earlier on `not-completed`.
- The status projection `continuation` takes its decision term from the advance list's `decision` fact. Like `phaseStep`, it exempts the hold that the current attempt was reserved to clear.
- The per-stage pinning cases give way to one table per action, plus a table for the stage limits.

What is reserved, dispatched and cleared does not change. The design lists every case where a refusal now comes earlier, in another form, or after fewer external reads.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. "Parent-authorized phase transitions" and "Current evidence governs live phase actions and Stop" stay as written. No requirement or scenario describes the order of refusals within an action or the status projection's terms. Each launching commit still checks the latest durable facts that govern it, and no transition becomes eligible or ineligible.

## Impact

Code changes in `src/transition-policy.ts`, the reservation, dispatch and clearance commits in `src/handoffs.ts`, `progress`, `resume`, `launch`, `completeUnbound`, `checkDelegatedLaunch`, `live` and `phaseStep` in `src/loop.ts`, and `launch` and `live` in `src/phase-execution.ts`. `tests/transition-policy.test.ts` replaces its per-stage cases with per-action tables and gains harness cases for each changed ordering. The ignore-list contract cases stay unchanged. No saved field, setting, CLI command or status field changes. `docs/reference/status.md` stays as written, because no reachable row reports a different `continuation`.

Out of scope: collecting external evidence once per boundary, taking advance out of `resume`, the `launchHeld` inspection value, archive closeout, decisions, result acceptance, Stop and any change to delivery authority.
