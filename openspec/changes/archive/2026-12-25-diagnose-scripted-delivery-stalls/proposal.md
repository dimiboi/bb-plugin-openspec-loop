# Diagnose stalled scripted deliveries

## Why

A hosted revision trial failed after about 210 seconds and passed on the same revision on a fresh runner. CI kept only a failure status and a temporary report path, so the original trigger remains unknown. Controlled reproductions exposed a separate, actionable defect. The scripted parent can end its turn while a worker is finishing, leaving the driver waiting for a phase nobody has started.

## What Changes

- Reconcile concurrent responses before acting. Recheck only a finishing worker on the exact completed run. Surface unresolved blockers and command failures in the wait they interrupt.
- Give each wait a name. Share one timeout across consecutive observations between driver actions so a fast notification always has a deadline.
- Keep injected notices separate from genuine completions. Bind each scripted owner answer to its intended decision and require both archive confirmation and checkout release for success.
- Capture evidence before teardown and leave a sanitized failure summary in CI. Cover the reproduced stalls, safe progress and diagnostic failures with deterministic regressions.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bb-test-trials` — define how scripted delivery handles settlement and what evidence a failed trial leaves for contributors.

## Impact

This affects the default greeting, scripted brief delivery and three scripted revision variants. Changes belong in the shared fixture's trial path, Python drivers, tests, CI reporting and contributor guide. Stock integration cases, guidance and correction probes, native controls and live trials retain their existing behavior. Loop's coordinator, installed skill, checkout safeguards and public commands stay unchanged. No additional services or provider credentials are needed.
