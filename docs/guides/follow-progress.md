# Follow progress

Read this when start or resume has returned and you want to track the run from the [owning parent](../concepts.md#terms).

## Read the launch receipt

For a queued or running [stock run](../concepts.md#terms) with a verified binding, report its ID, stock status and observed phase, or “phase pending”. Show the stock preview if available. Say that BB will wake this thread when the workflow finishes and that the parent will report archive confirmation and checkout release or the blocker shown by Loop. End the turn after the receipt by default. Requests to “follow it through” or hear the final outcome use the completion notice for follow-up.

For an already-terminal run, report its recorded outcome. For an unproven binding, inspect the same [handoff](../concepts.md#terms) and report the blocker and diagnostic. An existing inspection or rejected resume takes precedence.

## Check on demand or monitor continuously

The stock preview shows live progress when available. A question such as “how’s it going?” gets one current progress report. For ongoing updates in chat, explicitly ask the parent to send updates while the run is active. The parent posts the current progress and each requested phase in chat before waiting again. A requested phase can be reported while the outcome is still pending. Use Loop status for handoff evidence and stock Workflows for execution detail. Stock history is paginated. Redirect a bounded page into thread storage when detailed output is needed.

```text
bb openspec-loop status <handoff-or-run> --json
bb workflows status <run-id>
bb workflows history <run-id> --cursor 0 --limit 10
```

New live [worker](../concepts.md#terms) titles use the assigned action and exact change name, for example `Review: add-search`. `Repair` labels an Apply repair and `Inspect` labels an archive reconciliation call. Reused workers retain their original titles.

## Read completion and failure evidence

BB wakes the originating parent with a completion notice. Query Loop status with the notice's run ID. Lead with the [disposition](../concepts.md#terms) and any `inspectionReason`, preserve the full `inspection.differences` when present, and show `checkoutReleased`, any `settlement` blocker, and `stockStatus` separately. Repeated notices can report the same recorded outcome. Unknown or superseded run IDs leave handoffs untouched.

- For the run, read `runPhase`, `runResult` and `stockError`.
- For the last call, read `callId`, `callPhase`, `callChild`, `callResult` and `callError`.
- Preserve both stock errors and report `providerCause` separately when Loop ties it to the exact provider turn.
- If `failedDispatch` is set for Archive, show the dispatch error and absence of an Archive worker. Report the preceding clean Verify under Verify.
- A succeeded stock run can carry a blocked Loop verdict. When history expires after owner close, use saved `ownerClosure` evidence.

During completion handling or continuous monitoring, use the current `settlement` field for any writer blocker. Stock results such as `awaiting-writer-settlement` and recorded IDs in `processes` are historical evidence. If `disposition` is `inspection` and `settlement` is absent, report the reason and the held checkout and spec root for owner inspection, then end automatic settlement polling. If `settlement` identifies a current blocker, report it and check again after that work settles.

See [Status JSON](../reference/status.md) for field presence and [Close out a handoff](close-out.md) for the next action.

## Spec

- [Parent returns after a bound workflow launch](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-returns-after-a-bound-workflow-launch)
- [Failure attribution in parent status](../../openspec/specs/openspec-change-loop/spec.md#requirement-failure-attribution-in-parent-status)
- [Owner-visible closeout disposition](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-disposition)
- [Worker thread titles at creation](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-thread-titles-at-creation)
