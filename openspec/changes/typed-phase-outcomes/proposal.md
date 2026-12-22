# Proposal

## Why

Loop currently depends on model-written prose and model-copied data: workers must relay an opaque receipt or Archive result verbatim, worker-reported process and writable-scope strings are parsed later by regex, and automatic recovery/retry/revision paths branch on diagnostic wording. Normal model or upstream variation can stall valid delivery, hold a checkout, or misclassify a failure. Loop should instead take validated typed judgments, Loop/BB-observed facts and explicit human decisions, and never parse prose to decide a transition.

## What Changes

- **BREAKING** Replace the phase verdict contract with one strict outcome: `{ destination: "next" | "iterate" | "escalate", reason, findings?, checks? }`. Destination is the only routing field. `reason`, `findings` and `checks` are opaque payloads stored and passed verbatim; unknown fields are rejected rather than stripped.
- Define one fixed transition table. Checkers (Review, Verify) may use `next` or `iterate`; `iterate` sends findings to the fixed corrective writer and then re-checks the same checker. Writers (Revise, Apply) may use only `next` or `escalate`. `escalate` ends the run and hands the payload to the parent thread. Archive cannot be confirmed by a model destination.
- **BREAKING** Run one schema-less phase agent per stock Workflows run. The workflow script calls no `bb_workflow_result` and forwards no receipt or Archive observation. Loop advances the next attempt from its saved acceptance, correlated to the exact run, attempt, phase, call and worker, through the fixed transition table.
- Separate the current phase from explicit direct-Verify mode. Preserve the verified snapshot and native assessment across Verify `next` to Archive; rewrite Verify-only entry around the saved Apply checkpoint for one-call runs.
- Delete the automatic-behavior layer: automatic infrastructure recovery and deferral budgets, background reconciliation mutation, retryable-block replacements, automatic plan revisions/reroute, and the missing-exit exception. Keep a code-owned clearance veto for stock-created replacement workers and calls.
- Replace worker-declared `roots`/`unrestricted` with host path accessibility checks and BB permission evidence. Validate typed process identifiers before saving a result, and check native permission events for every result.
- Use structured BB/provider fields where the installed SDK provides them; document exact supported-BB envelopes for the fields it does not provide, with fail-closed behavior. Use OpenSpec-owned typed task and archive evidence instead of private Markdown parsing.
- Keep code-owned safety gates: live-call identity, workspace fingerprints, native strict validation and archive assessment, pending human decisions, checker round caps, claims, archive holds and settlement before release.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: three-destination outcome contract, Loop-owned phase transitions, removal of automatic recovery/retry/revision behavior, typed process and permission inputs, and machine-owned plan and archive evidence.

## Impact

Affects `src/loop.ts`, `src/workflow.ts`, `src/handoffs.ts`, `src/host-workspace.ts`, `src/host-contract.ts`, `host.ts`, `src/host-evidence.ts`, `src/native-closeout.ts`, `src/worker-settlement.ts`, `src/stock.ts`, `src/recovery-summary.ts`, `src/closeout.ts`, `src/cli.ts`, `server.ts`, the parent and worker skill instructions, the canonical `openspec-change-loop` spec, operator docs and the coordinator/fixture tests. No new plugin or BB Workflows dependency is required; Loop's own saved acceptance drives continuation.
