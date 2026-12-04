# Proposal

## Why

Ordinary resume can submit a replacement while an idle worker still has queued or background work, or while an older worker can still affect the checkout. The checkout-release checks already account for those workers and distinguish a terminal Workflows run from settled execution.

## What Changes

- Require full settlement of the bound run and every stock resume predecessor before ordinary resume writes a scope decision, reserves an attempt, or submits to Workflows.
- Use stock dispatch records and qualified history coverage to account for every executable request, including corrective sends and provider retries on the same worker. Keep resume and checkout release blocked when stock evidence cannot resolve a possible dispatch, including a corrective send or automatic retry that can still enqueue or record a request.
- Require closure of stock host-daemon restart continuations for all implicated workers, including workers whose last request completed or was interrupted. Account for any continuation already queued or dispatched.
- Preserve the handoff and its claims on a settlement refusal. Report the implicated run, call, worker, and available activity or coverage details.
- Preserve exact stock errors and report the provider cause only when stock evidence identifies the turn that caused the call’s terminal failure, including after a retry on the same worker.
- Exercise genuine worker failure, later proven settlement, native archive confirmation, and checkout reuse in a packaged BB 0.51.0 fixture.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` covers the settlement gate for ordinary resume and exact provider failure attribution.

## Impact

The change affects Loop resume admission, shared settlement checks, parent status and completion reporting, and focused and packaged stock tests. Unbound, closed, and archive-intent resumes use their existing status paths. Direct Verify entry is a separate change.
