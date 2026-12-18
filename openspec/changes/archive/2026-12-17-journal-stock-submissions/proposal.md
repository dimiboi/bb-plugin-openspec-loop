# Proposal

## Why

A Loop reservation overwrites the active attempt before stock acknowledges the launch, and the previous record lives only in memory until the launch returns. A crash or reload between reservation, the remote launch and binding can lose the predecessor, the acknowledged run ID or the knowledge that a launch was sent. The owner is then left to reconstruct what happened. Later increments of the interrupted-delivery plan, automatic recovery and the background coordinator, need a submission record that survives these crashes and never resends blindly.

## What Changes

- Add a transactional, versioned submission record to each handoff. The transaction that reserves an attempt retains the previous binding, inputs, source hash, answers, checkpoint, reason and intended successor identity.
- Route start, ordinary resume, `--verify-only` resume and advance through one shared reservation and dispatch transition. Only the transaction that moves `reserved` to `dispatching` may send. A trusted launch acknowledgement is saved before the first history read.
- While the reserving invocation's lease is live, it alone dispatches and duplicates inspect. After the lease expires, an owner-authorized resume completes a reservation proven never to have entered dispatch exactly once, after revalidation. Bind an acknowledged run whose validation was interrupted under the original identity checks, without launching again. A `dispatching` reservation without a trusted acknowledgement stays held and is never resent, apart from the existing exact completion-notice binding in advance, which is kept and marks the record `bound`.
- Reopen existing databases without changing any existing handoff.

Out of scope for this increment: new late-evidence reconciliation beyond the saved acknowledgement and the existing exact completion-notice binding, retry dispatch reconstruction, automatic recovery, scheduling, budgets, quarantine and status or card changes. These belong to later increments of the plan.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Stock workflow execution survives a crash between reservation and launch, and between acknowledgement and binding.

## Impact

Code: `src/handoffs.ts` (record format, transactions and reopening prior databases) and `src/loop.ts` (start, resume and advance launch through the shared transition). Tests: `tests/workflow.test.ts` and its shared harness, plus store tests. No new dependency, CLI option or external service.
