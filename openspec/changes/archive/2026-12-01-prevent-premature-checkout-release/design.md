# Design

## Context

`settled` checks the current stock run for a terminal status, its recorded children for active status, and known processes on the pinned host. On resume, Loop saves the immediate predecessor ID, assigns a new attempt, and clears attempt-local clearance and prior-worker witnesses. `close` currently performs stronger settlement checks for the bound run and can read its predecessor to validate cached replay. That replay lookup does not prove the predecessor's workers have settled.

The harness at `623053e` reproduced both a queued retry and an active background command surviving into a later attempt. The exact race has yet to be reproduced live. The owner's inspection of BB 0.50.1 found durable retry queue rows, background activity on idle threads, and asynchronous retirement and archiving of stock workers. Archiving suppresses automatic queue delivery, and separately launched work can still be active.

## Goals / Non-Goals

**Goals**

- Prove settlement at claim release for the bound run and its full ancestry using evidence available to existing handoffs.
- Reuse the current settlement standard for runtime, workers, and archived error workers.

**Non-Goals**

- Resume admission changes, new persisted worker ledgers, and a separate owner recovery path for unavailable evidence.

## Decisions

1. **Walk complete stock history at close.** Keep the archive-intent guard before settlement. Fetch the bound run by ID in complete mode, keep its exact binding, and follow its `resumedFromRunId` links to the null root. Use the existing complete reader with the handoff's stock context for each ID. Reject self-links, cycles, repeated attempt identities, missing or incomplete pages, nonterminal runs or calls, and conflicting evidence. Validate each predecessor's requested run ID, owner, project, environment, handoff, distinct attempt, and pinned change and workspace identity. Use each predecessor's own historical arguments where needed. Earlier workflow source hashes may differ from the bound run's hash. Share the fetched history with replay checks where applicable. Strengthening `resume` alone would help future admissions and leave already-resumed handoffs exposed. Stock ancestry gives close the relevant run IDs without a record migration.
2. **Use the existing inventory and worker checks for each run.** Attribute hidden and archived Workflows threads by run and call, including replacements discoverable only by metadata. Reuse coverage checks for the stock child and retry counts, cached replay provenance for calls without a child, and contradictory or unknown call attribution. Validate the observed history and worker evidence for each predecessor against its own identity. Keep current-attempt clearance, prior-worker and latest-result witnesses, exact verdict and cached-replay checks on the bound run. Keep the listed runtime and activity checks together, then use detailed thread, queue and interaction lookups. A detailed retry row can block even when the summary is clear. Use the existing standard for archived workers in error and report the run, call, worker, and specific blocker when known.
3. **Keep the existing claim transaction.** Run the pinned known-process gate after settlement, then use the existing transactional close against the original bound handoff. Preserve the current attempt's recorded disposition evidence. A failed gate leaves the claims in place, and the transaction still rejects a close superseded by resume or archive intent. Leave the existing archive inspection and resolution path in control of archive holds.

## Risks / Trade-offs

- A missing or expired history row, unavailable worker, or ambiguous attribution can hold a checkout. Refuse closure with the evidence gap identified. The owner's SQLite check of the shipped stock retention query preserved all three runs in an unexpired resume chain, and close still requires retrievable evidence in every case.
- A live reproduction depends on reliably pausing stock cleanup or a retry in the disposable fixture. Use deterministic harness tests for the race and record the precise live verification limit if the fixture cannot hold that state reliably.

## Migration Plan

Deploy the close-time checks using existing handoff records and stock history. A handoff resumed before deployment uses the same ancestry walk on its next close.
