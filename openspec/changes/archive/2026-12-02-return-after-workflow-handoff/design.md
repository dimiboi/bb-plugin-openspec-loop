# Design

## Context

`bb openspec-loop start` and owner-authorized `resume` call the shared Loop launch function. That function uses the stock `run` command through `POST /api/v1/plugins/workflows/cli`, verifies the acknowledgement against authoritative stock history, binds the exact attempt and returns a report. That report already exposes `handoff`, `workflowId`, `stockStatus`, `phase` and any submission blocker. Today the report takes the phase from the last call even though stock also exposes a run phase. Stock delivers a completion notice with its run ID to the origin thread.

## Goals / Non-Goals

Put the decision to return or continue monitoring in the packaged parent skill. Use the existing Loop report and the stock turn lifecycle. The scope is parent guidance, any small receipt field adjustment needed to expose observed stock data, and verification of the existing dispatch and delivery path.

## Decisions

- Use the returned Loop snapshot for the receipt. Treat `queued` and `running` as active and `succeeded`, `failed` and `cancelled` as terminal. Use the stock run phase when recorded and the latest call phase from that same run as a fallback. Say “phase pending” when neither exists. If stock status is unavailable for a bound run, report the verified ID and the unavailable status using the existing inspection path. Give an explicit resume rejection or existing inspection precedence over a launch receipt. A terminal response follows the same recorded-outcome path as completion.
- Use BB's stock workflow preview only for the verified ID. The current stock server CLI response supplies the run ID, name and status. BB's installed Workflows tool shows that the preview renderer takes only the run ID in `::workflow-preview{run="<run-id>"}`. Where that stock preview is available, the parent can use the same directive once on its own line with the bound run ID. A missing preview does not delay turn return.
- Keep binding checks and recovery in Loop. For a response without a proven binding, use Loop status on that handoff and surface the recorded submission blocker and diagnostic. On-demand progress and explicitly requested continuous monitoring still use the existing status and bounded history commands.
- On BB completion, use the delivered run ID to read `bb openspec-loop status <run-id> --json` in the originating thread. That lookup checks ownership and uses the exact current binding, including closed handoffs. An unknown or superseded run does not select a different handoff. Report the returned disposition and inspection reason separately from `stockStatus`, using the existing outcome, settlement and decision details. A duplicate reads status through the same path and can repeat the report. Status retains its existing archive reconciliation proof.
- Use the disposable stock fixture in `tests/stock-integration.py` and its ACP parent in `tests/fixtures/agent.mjs`. Gate the first live Review while the fixture parent starts through the packaged `bb openspec-loop start` command and returns its receipt. Verify with BB that the origin is idle and the bound run is active before releasing the gate. Let workers progress through the real loopback dispatch and require a report traced to the actual stock completion message for the exact run in that origin, without a controller status or resume call reconciling archive first. Retain the duplicate-delivery assertion for the same outcome, stock run count and native archive invocation count. Exercise owner-authorized resume through the same launch reporting path and use the existing recovery and inspection cases for branch coverage.

## Risks / Trade-offs

- A run can finish while the launch response is in transit. Use the observed snapshot for the receipt and allow the subsequent completion turn to report the outcome.
- A phase may be dispatched after the parent returns. The receipt can say “phase pending” and stock status remains available on demand.
- A fixture agent can model the packaged instructions and prove the BB lifecycle. Independent verification should also read the installed skill to check its launch, completion and recovery instructions against the spec.
