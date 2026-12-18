# Proposal

## Why

A temporary network or host failure today triggers Loop's single immediate retry. The retry usually fails the same way during an outage, which spends the retry and stops the attempt for the owner. Recovery from infrastructure interruptions needs two things first: a reliable way to tell such failures apart from code, test, model or authentication failures, and authority that applies only to deliveries admitted with it. Bounded automatic successors and backoff come in the next increment of the interrupted-delivery plan. This increment classifies failures and defers the immediate retry. It launches nothing new.

## What Changes

- New delivery admissions pin a versioned recovery policy. Existing handoffs, and any handoff without the field, keep owner-controlled recovery. An upgrade, read or resume never adds the policy.
- Classify a failed worker call as temporary infrastructure only from structured provider or host facts. Without structured metadata, accept a narrow transport signature such as `ENOTFOUND` in the matched terminal provider error. Model text, test or tool output, authentication refusals, owner cancellation, checker failures, code failures and unexplained timeouts never qualify.
- Under a pinned policy, when the workflow recognizes a temporary transport failure at dispatch time, it skips its immediate fresh retry and ends the attempt with the classification recorded. The coordinator reconfirms attribution from worker evidence before any later reliance. Without the policy, the current retry and block handling stay as they are.
- Status shows the recorded classification. Disposition semantics do not change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Automatic retry of a failed worker call defers for a classified infrastructure failure under a pinned recovery policy.

## Impact

Code: `src/handoffs.ts` (policy on admission), `src/loop.ts` (classification and status), `src/worker-settlement.ts` (failure attribution) and `src/workflow.ts` (deferral). Tests: `tests/workflow.test.ts` and its harness. Docs: `docs/reference/status.md` (the `deferral` step and the one-retry paragraph) and `docs/reference/phases.md` (the "Failed call" bullet). No dependency changes.
