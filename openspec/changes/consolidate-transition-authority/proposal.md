# Evaluate one transition policy at every launching commit

## Why

Whether a completed phase may start its successor is decided in several places. These are the completion trigger in the executor, `progress` and the advance form of `resume`, `checkDelegation` and `checkDelegatedLaunch`, `requireDelegation`, the dispatch transaction, the clearance block of `phaseStep` and the status projection `continuation`. Each place lists its own subset of the governing facts. Review of the delegated-continuation change repeatedly found a boundary where one fact was missing. One instance was a predecessor deleted between read and commit, because the shared compare-and-swap ignores worker deletion.

The canonical requirements already ask Loop to "check the latest durable facts that govern each action when recording its grant". The design principles already say each transition has one owner. The code reaches that result through duplicated lists that are hard to review. A later change to delivery authority should edit one policy, and a missed boundary should fail a test before it reaches review.

## What Changes

- Record the facts that govern each launching action and the boundaries that check them today. Give each asymmetry a verdict.
- Add a pure module, `src/transition-policy.ts`. It holds the existing row-only predicates for successor choice, advance, dispatch and clearance, and the status projection. The predicates move unchanged.
- Evaluate the policy on the fresh row inside the reservation, dispatch and clearance commits in `src/handoffs.ts`. Callers stop repeating these checks.
- Pin every policy fact with a test, and pin the compare-and-swap ignore list with a contract test covering each field and each launching commit.
- Remove the `"delegated"` purpose from `releaseProof` and `checkWorker`. Settlement reports the observed dispatch for each attempt, and the policy checks sole-dispatch attribution.
- Add the policy module to the contributor maps.

Behaviour stays the same. Every asymmetry the inventory marks as unexplained is kept exactly as it is.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change restructures how existing requirements are enforced. "Parent-authorized phase transitions" and "Current evidence governs live phase actions and Stop" stay as written.

## Impact

`src/transition-policy.ts` and `tests/transition-policy.test.ts` are new. Call sites change in `src/handoffs.ts`, `src/loop.ts`, `src/phase-execution.ts` and `src/execution-record.ts`. `AGENTS.md`, `CONTRIBUTING.md` and `docs/design-principles.md` get the new module in their maps. Saved handoff records, CLI output, status fields, settings and delivery authority stay unchanged. Existing tests stay unchanged.

Out of scope: the evidence collector, moving advance out of `resume`, and replacing the `launchHeld` inspection flag with a recorded fact. A later change covers these. Also out of scope are archive closeout, decisions, result acceptance, Stop cancellation, settlement internals, the UI and any expansion of delivery authority.
