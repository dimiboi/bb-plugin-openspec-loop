# Record launch confirmation

## Why

A fresh completion under the `continuePhases` grant may launch its successor only if the original launch proved its own worker. Today that authority is a mutable flag, `launchHeld: true | "inspection"`. An inspection that binds the worker before the original launch confirms it must remember to write `"inspection"`, and the original launch later deletes it. A future path that writes an attachment without that write would leave a delegated transition unheld.

## What Changes

- The `"inspection"` value of `launchHeld` is replaced by a recorded fact, `attachment.confirmed`. It is set only when the original launch's own read produced or matches the binding of an attempt that carries a grant.
- The policy's `held` and `predecessor-held` facts derive the hold through one function, `launchUnconfirmed`: an attempt with `launchHeld: true`, or an attached attempt with a grant that lacks `confirmed`, is held. An attachment that nothing confirmed is held by default.
- `attach` only adds launch facts. It no longer deletes one.
- A new test pins the race between the original launch's confirmation and the worker's first begin, with a passing control.

What is reserved, dispatched and cleared does not change, and no saved attempt outcome or status value changes. The saved attempt shape changes: `launchHeld` is never `"inspection"`, and an attachment can carry `confirmed`. Two existing assertions on `launchHeld` change accordingly.

The approved plan also proposed an evidence collector per launching boundary, the executor taking the parent permission mode from it, and taking the advance out of `resume`. The design records why each is not done.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. No requirement or scenario names `launchHeld`, its values or the attachment's fields. "Parent-authorized phase transitions" and "Current evidence governs live phase actions and Stop" stay as written, because the hold each delegated transition checks is the same in every reachable state. The status text about a worker that status verifies first during launch describes behaviour that stays the same.

## Impact

Code changes in `src/execution-record.ts` (`PhaseExecution.launchHeld` and `attachment`), `src/transition-policy.ts` (`launchUnconfirmed`, `held`, `predecessor-held`) and `src/phase-execution.ts` (`attach`). New tests go in `tests/delegation.test.ts` and `tests/transition-policy.test.ts`. Two assertions in `tests/delegation.test.ts` change. No setting, CLI command, status field, operator document or contributor map changes.

A granted delivery saved by the old code has attachments that carry no `confirmed`. With no successor in flight, it suspends at its next completion and needs an explicit parent `advance`. With a delegated successor already reserved or dispatched, that successor is refused at its dispatch or its worker's first begin ("No current delegation from …"), including a worker that is already running, and the parent has to recover the delivery. Old loops are abandoned, so no migration is added.

Out of scope: every external read at the reservation, dispatch and clearance boundaries, `resume` and `progress`, settlement, the compare ignore list and its contract cases, archive closeout, decisions, result acceptance, Stop, the UI and any change to delivery authority.
