# Proposal

## Why

A settled stock workflow can succeed with a blocked Loop verdict and leave its parent and checkout claimed indefinitely. The owner needs a way to move on when an assessed change was archived separately or a design decision is no longer worth pursuing.

## What Changes

- Add `bb openspec-loop close <handoff-or-run>` for the owning parent. Explicit close releases an open handoff only after Loop proves settlement of its exact bound attempt and confirms that native archive has no recorded intent.
- Preserve duplicate and conflict protection through that decision. Keep stop resumable. Refuse close with a concrete reason when binding, calls, workers, retries or subprocesses cannot be accounted for.
- Record `owner-closed` durably. Show the previous phase, verdict or blocker, decision and evidence alongside the separate stock execution status. Repeating close or resuming that closed handoff yields its status with zero submissions.
- Fence late deliveries and concurrent resume or archive authorization. Closing changes Loop metadata only. The physical spec-root hold for an unresolved intent still requires ordinary archive proof or exact inspected owner resolution.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains an explicit owner control for closing a settled pre-authorization handoff and reporting its disposition.

## Impact

The change touches Loop CLI registration, handoff persistence and reporting, stock history and worker settlement checks, the parent skill, operator documentation and synthetic acceptance tests. It uses the existing SQLite handoff table and stock BB Workflows. The two motivating handoffs are examples only and all exercises use disposable records.
