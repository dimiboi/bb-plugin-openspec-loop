# Proposal

## Why

Loop's transitions depend on model-written prose and model-copied transport data: workers must relay an opaque receipt or Archive result verbatim, worker-reported process and writable-scope strings are parsed later by regex, and automatic recovery/retry/revision paths branch on diagnostic wording. A normal variation in model or upstream output can stall valid delivery, hold a checkout, or misclassify a failure. The loop should instead take validated typed judgments, Loop/BB-observed facts and explicit human decisions, and never parse prose to decide a transition.

## What Changes

- **BREAKING** Replace the phase verdict contract with one three-destination outcome: `{ destination: "next" | "iterate" | "escalate", reason, findings?, checks? }`. The destination is the only routing field; `reason`, `findings` and `checks` are opaque payloads stored and passed verbatim.
- Define one fixed transition table. Checkers may use `next` or `iterate`; `iterate` sends findings to the fixed corrective writer and then re-checks the same checker. Writers may use only `next` or `escalate`; an `apply`/`revise` writer cannot iterate. `escalate` ends the run and hands the payload to the parent thread.
- **BREAKING** Run one phase per stock Workflows run. Loop advances the next attempt from its saved acceptance and the transition table instead of requiring a worker to copy a Loop-generated receipt or Archive observation into stock.
- Delete the automatic-behavior layer: automatic infrastructure recovery and deferral budgets, background reconciliation mutation, retryable-block replacements, automatic plan revisions/reroute, and the missing-exit exception.
- Replace free-form process and writable-root reports with typed values or host-observed facts. Remove the worker-supplied `unrestricted` permission bypass.
- Replace remaining prose-based parsers with structured BB/provider evidence and OpenSpec-owned task and archive output.
- Keep code-owned safety gates: live-call identity, workspace fingerprints, native strict validation and archive assessment, permissions, pending human decisions, checker round caps, claims, archive holds and settlement before release.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: phase outcome contract, Loop-owned phase transitions, removal of automatic recovery/retry/revision behavior, typed process and permission inputs, and machine-owned plan/archive evidence.

## Impact

Affects `src/loop.ts`, `src/workflow.ts`, `src/handoffs.ts`, `src/host-workspace.ts`, `src/host-evidence.ts`, `src/native-closeout.ts`, `src/worker-settlement.ts`, `src/stock.ts`, `src/recovery-summary.ts`, `src/closeout.ts`, `src/cli.ts`, `server.ts`, the parent and worker skill instructions, the canonical `openspec-change-loop` spec, operator docs and the coordinator/fixture tests. No new plugin or BB Workflows dependency is required; Loop's own saved acceptance drives continuation.
