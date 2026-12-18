# Design

## Context

See [the proposal](proposal.md) and [the scenarios](specs/openspec-change-loop/spec.md). `create` in `src/handoffs.ts` builds the initial arguments, including `coordinatorVersion`. `src/workflow.ts` runs each phase call through `agent()` and makes one immediate retry (`retried[stage]`) after a stock failure or a retryable block, passing the earlier stock error as a string. `failedCallTurn` and `failureCause` in `src/worker-settlement.ts` attribute a failed call to the worker's unique terminal failed turn and its provider error. Status already reports `providerCause` from `attributedFailure`.

## Goals / Non-Goals

**Goals:** a pinned policy on new admissions, a narrow and testable classifier, and deferral of the immediate retry under the policy.

**Non-goals:** launching successors, deadlines, budgets, scheduling, quarantine and card work, which belong to later increments. Behavior for handoffs without the policy does not change.

## Decisions

### 1. Pin the policy on new admissions

Add `recovery: { version: 1 }` to the arguments that `create` writes for a new delivery. Successor arguments copy it from the predecessor, unchanged. Nothing adds it to an existing record: reads, status, resume and close preserve whatever the record holds. The workflow and coordinator treat a missing field as owner-controlled.

### 2. One classifier, two evidence levels

Add `classifyFailure(evidence)` in `src/worker-settlement.ts`. It returns `{ kind: "infrastructure", signal }` or `{ kind: "other" }`:

- **Structured:** the only structured facts read are `errorInfo.httpStatusCode` and `errorInfo.providerCode` on the worker's terminal `provider/error` event. Qualifying values: `httpStatusCode` 429 (rate limit), and a `providerCode` that is exactly `ENOTFOUND`, `EAI_AGAIN`, `ECONNRESET` or `ECONNREFUSED` (transport). `errorInfo.category` never qualifies by itself. Every other category, status or code, such as HTTP 500, 401 or 403 or an authentication category, returns `other`.
- **Narrow signature:** without structured codes, the matched terminal provider error message contains exactly one of `ENOTFOUND`, `EAI_AGAIN`, `ECONNRESET` or `ECONNREFUSED`, as a token.
- **Everything else** returns `other`. That covers authentication or permission refusals, `ETIMEDOUT` and other ambiguous timeouts, owner cancellation, structured-output or checker failures, tool or test output and model text.

The workflow uses the same token list on the stock error string it already receives for the failed call, and only when `args.recovery` is present. It never defers on a `Structured output failed` or `Could not handle worker result` error. The coordinator reconfirms with `failedCallTurn` and `classifyFailure` on the worker's events before any later reliance, such as status or the next increment's successor.

### 3. Deferral in the workflow

In `src/workflow.ts`, when `args.recovery` is present and the first call's stock error matches the transport signature, skip the immediate retry. Return a blocked result with `infrastructure: { signal, call }`, so the stock run ends without a fresh worker. Without the policy, or for any other failure, keep the current retry. Deferral consumes no finding round or revision allowance.

### 4. Status

Record the deferral on the handoff as a `deferral` automatic step in the existing step shape `{ kind, reason, run, call, worker, request, missing, at }`, with `run`, `call` and `worker` present only when observed and the rest listed in `missing`. `reason` is always present and describes the deferral: the classified signal and the stock error. The step adds `signal` and `confirmed`. When the coordinator reconfirms with `failedCallTurn` and `classifyFailure`, `confirmed` is true. When it cannot, for example with no unique failed turn, a reopened call or a stock error from a system or error event, the step keeps the workflow's signal with `confirmed: false` and an `unconfirmed` field naming the reconfirmation failure; `reason` keeps its meaning. Later recovery relies only on confirmed steps. Show the step through the existing `automaticSteps` field and document the step kind, its `signal`, `confirmed` and `unconfirmed` fields, and the changed retry statements in `docs/reference/status.md` and `docs/reference/phases.md`. This change adds no new status key and leaves the existing `recovery` advice field alone: the pinned policy stays on the handoff arguments and is not reported. Disposition and recovery advice are unchanged. The owner can resume ordinarily, as today.

## Risks / Trade-offs

- [A transport token can appear in a real code failure's message] → Only the worker's matched terminal provider error is inspected, never tool output or model text. Reconfirmation needs the unique failed turn.
- [Deferring ends an attempt that one immediate retry might have saved] → This applies only to new deliveries with the policy. The next increment adds bounded successors with backoff.

## Migration Plan

An optional argument on new admissions only. Rollback: an older reader ignores it, and the workflow without the deferral code retries as before.
