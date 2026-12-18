# Proposal

## Why

After a network failure, two archived Verify workers could keep a checkout locked. BB had recorded both terminal failures, every command exit and a decision against further provider retries. The shared settlement proof only accepts a failed worker that already has a saved continuation acceptance, and a verifier that failed before reporting never has one. The packaged recovery cases work around this by sending the archived worker another turn, which an owner should never need to do.

This change is the first increment of the broader interrupted-delivery recovery plan. It fixes worker settlement on its own, so later increments can build automatic recovery on a proof that already works for explicit owner resume.

## What Changes

- Separate proof that a failed worker finished from permission to reuse its verdict. An archived worker in `error/error` with no result counts as settled when stock history and the worker's own events explain the terminal failure and the remaining shared proof passes. Loop needs no saved continuation acceptance and sends the worker no message, retry, stop, archive or unarchive command.
- Use the same terminal-failure predicate in the worker inventory pass, retry clearance and the final worker recheck.
- Check every earlier worker of a retried or replaced call before new write clearance or release. Tie each matching provider retry decline to its worker and request, and reject conflicting evidence on recheck.
- Let explicit owner resume of an existing handoff, ordinary or `--verify-only`, reach one fresh independent Verify from a matching accepted Apply checkpoint after two archived Verify failures.
- Remove the synthetic no-op turn from the packaged Verify recovery cases and keep negative controls for uncertain work. Document the proof and its limits.

Out of scope for this increment: automatic or scheduled recovery, submission journaling, retry budgets and backoff, quarantine, archive-hold recovery and new status or card fields. These stay in the broader plan.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: worker settlement accepts a proven terminal failure without a verdict. Direct Verify from accepted Apply evidence covers two archived Verify failures under explicit owner resume.

## Impact

Code: `src/loop.ts` and `src/worker-settlement.ts`. Tests: `tests/workflow.test.ts`, its shared harness `tests/fixtures/workflow-harness.ts` and the packaged stock cases in `tests/stock-integration.py`. Docs: `docs/concepts.md` and `docs/guides/review-repair-resume.md`. No database schema, CLI option, status field, external service or dependency changes.
