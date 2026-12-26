# Diagnose stock settlement blockers

## Why

Two hosted stock cases kept waiting for Archive after Loop had reported a detached-process scan denial and held the checkout. The explicit close in a third case failed immediately with the same Linux procfs denial, but the stock runner's failure output did not summarize where settlement stopped.

## What Changes

- Stop the affected Archive waits promptly when a genuine completion report shows an unresolved hard settlement blocker on the Loop-bound predecessor chain, with the exact attempt for each phase.
- Preserve the distinct expected outcomes for Archive dispatch failure, same-run Archive confirmation and release after resume, and explicit close after a saved Archive escalation.
- Report the first failure with bounded, sanitized observations and the teardown outcome. Treat legacy and structured Linux scan diagnostics as optional context. Replay the incident shapes and normal controls offline.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bb-test-trials` covers the focused stock cases' failure detection, run attribution, outcome assertions and CI evidence.

## Impact

The change is scoped to the stock test driver, its offline regressions and contributor guidance. Production Loop continues to enforce checkout and archive safeguards, including Linux process coverage. The observations establish a scan denial and a harness timeout. Process ownership, liveness at failure and the trigger of the earlier stall remain unknown.
