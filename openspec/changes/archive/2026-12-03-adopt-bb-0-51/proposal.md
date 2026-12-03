# Proposal

## Why

When a phase fails, the owner can see a clean verdict from the preceding worker alongside the failed phase. BB 0.51 exposes the provider error and individual background tasks, giving Loop enough evidence to explain both what failed and what still holds a checkout.

## What Changes

- **BREAKING** Require BB 0.51.0 or newer and Plugin SDK 0.6.216 or newer. Pin development types to 0.6.216.
- Show stock run and call failures in ordinary Loop status and in the parent’s completion report. Attribute each error, worker and verdict to the phase that produced it, including when dispatch failed before a worker started.
- Discover workers through the 0.51 thread-list contract with explicit limits. Account for hidden, archived and superseded workers across resumed attempts before releasing the checkout. Surface a coverage blocker if page changes leave a gap.
- Recheck each worker for background tasks before release, even after a quiet inventory. Identify a task holding the checkout by its worker, item ID and description when BB supplies them. The owner can inspect that task while the handoff is open.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains requirements for reporting execution failures and identifying the workers and tasks that block settlement.

## Impact

The package manifest and lockfile, Loop’s status and settlement code, the parent skill, user documentation and the BB test fixtures are affected. Existing handoffs and saved owner-closure evidence must remain readable after upgrading.
