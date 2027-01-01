# One evidence collector per launching boundary

## Why

The archived changes "consolidate transition authority" and "one fact list per action" gave the row facts behind Loop's launching commits one owner. The external evidence read at those boundaries still lives in three hand-written variants: the advance form of `resume`, `checkDelegatedLaunch` with its helper `checkDelegation`, and the predecessor block of `phaseStep`'s begin. Each orders the same kinds of reads differently, and a reviewer has to compare three places to learn what one boundary proves. The advance also runs through `resume`, which threads an `advancing` parameter through six branches of an unrelated command. Delegated launch authority is a mutable flag, `launchHeld: true | "inspection"`, that observers set and the original launch deletes.

## What Changes

- One function, `collect`, reads the external evidence behind a successor of a completed run at a named boundary: reservation, dispatch or clearance. It returns a typed bundle: the settlement chain, the completed run's acceptance and settled call window, the workspace identity, the frozen selections, the parent permission mode a delegated launch was checked against, and the inputs it matched. Each boundary keeps the reads it makes today, in today's order and with today's refusal class, message and saved diagnostic. `checkDelegation`, the advance block of `resume` and the inline predecessor block of `phaseStep` are deleted. `checkDelegatedLaunch` keeps only the dispatch list's delegated entries and calls `collect`.
- `progress` calls the policy, `collect` and the shared reservation commit directly. `resume` loses its `advancing` parameter and keeps its ordinary, Verify-only and decision forms. The reservation closure becomes one function, `reserveSuccessor`, used by both.
- The `"inspection"` value of `launchHeld` is replaced by a recorded fact, `attachment.confirmed`. It is set only when the original launch's own read produced or matches the binding of an attempt that carries a grant. The policy's `held` and `predecessor-held` facts derive the hold from `launchHeld: true` and that fact. Both branches of `attach` then only add launch-authority facts.
- New harness tests pin each boundary's reads where none did, including a deterministic race with a passing control for each boundary.

What is reserved, dispatched and cleared does not change, and no saved attempt outcome or status value changes. The saved attempt shape changes: `launchHeld` is never `"inspection"` and an attachment can carry `confirmed`. Two existing assertions on `launchHeld` change accordingly.

The approved plan also asked the executor to take the parent permission mode from the bundle and stop reading it a second time, and expected one read per boundary. Neither can be done without a behaviour change. Every duplicate read refuses in some ordering that no other read covers. The design shows where, and this change keeps every read.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. "Parent-authorized phase transitions" requires qualification with "current governing evidence at reservation, before external dispatch and at live clearance as applicable". The three rechecks stay at those boundaries with the same reads. "Current evidence governs live phase actions and Stop" stays as written. No requirement or scenario names `launchHeld`, its values or the attachment's fields. The status text about a worker that status verifies first during launch describes behaviour that stays the same.

## Impact

Code changes in `src/loop.ts` (`collect`, `checkDelegatedLaunch`, `progress`, `resume`, `reserveSuccessor`, `phaseStep`), `src/phase-execution.ts` (`attach`), `src/execution-record.ts` (`PhaseExecution.launchHeld` and `attachment`) and `src/transition-policy.ts` (`launchUnconfirmed`, `held`, `predecessor-held`). New tests go in `tests/transition-policy.test.ts` and `tests/delegation.test.ts`. Two assertions in `tests/delegation.test.ts` change. No setting, CLI command or status field changes. `docs/reference/status.md` stays as written. The transition-policy row of the `AGENTS.md` map and the "Give each state transition one owner" bullet of `docs/design-principles.md` name the collector next to the policy.

Out of scope: removing any external read, settlement internals, the sole-dispatch check's position, the compare ignore list and its contract cases, archive closeout, decisions, result acceptance, Stop, the UI and any change to delivery authority.
