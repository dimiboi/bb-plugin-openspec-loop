# Follow progress

Read this when start or resume has returned and you want to track the run from the [owning parent](../concepts.md#terms).

## Read the launch receipt

For a queued or running [stock run](../concepts.md#terms) with a verified binding, report its ID, stock status and observed phase, or “phase pending”. Show the stock preview if available. Say that BB will wake this thread when this phase finishes and that the parent will run `advance` and report the next fixed phase or the final archive and release status. End the turn after the receipt by default. Requests to “follow it through” or hear the final outcome use the completion notice for follow-up. The owner can stop the handoff with `bb openspec-loop stop <handoff> --json`. Each phase is its own stock run; Loop does not start successors or mutate handoffs in the background.

For an already-terminal run, report its recorded outcome. For an unproven binding, inspect the same [handoff](../concepts.md#terms) and report the blocker and diagnostic. An existing inspection or rejected resume takes precedence.

## Check on demand or monitor continuously

The stock preview shows live progress when available. A question such as “how’s it going?” gets one current progress report. For ongoing updates in chat, explicitly ask the parent to send updates while the run is active. The parent posts the current progress and each requested phase in chat before waiting again. A requested phase can be reported while the outcome is still pending. Use Loop status for handoff evidence and stock Workflows for execution detail. Stock history is paginated. Redirect a bounded page into thread storage when detailed output is needed.

```text
bb openspec-loop status <handoff-or-run> --json
bb workflows status <run-id>
bb workflows history <run-id> --cursor 0 --limit 10
```

New live [worker](../concepts.md#terms) titles use the assigned action and exact change name, for example `Review: add-search`. `Repair` labels an Apply repair and `Inspect` labels an archive reconciliation call.

## Glance at the closeout card

While a parent thread owns an open handoff or an active preparation, BB shows an OpenSpec Loop card above that thread's composer. It lists each change with one reason it is held, in this order of precedence:

1. an owner decision is waiting, shown with its question;
2. archive is confirmed and the checkout is held for writer settlement;
3. inspection is required, shown with the first recorded difference;
4. an archive hold;
5. a submission not yet proven bound to a stock run;
6. stopped by the owner;
7. the checkout held for delivery.

A preparation is listed as held for plan preparation. The card disappears when the thread owns nothing open, and it refreshes whenever Loop saves one of the owner's records. It follows the thread's composer, so BB hides it on an archived thread or one whose environment was removed. It is saved evidence only: it calls no stock or host service, can lag live status, and has no actions. Answer, resume, stop and close with the commands in this guide.

## Read completion and failure evidence

BB wakes the originating parent with a completion notice for each phase run. Run `bb openspec-loop advance <completed-stock-run-id> --json` in that parent with the ID from the notice. Loop finds the current saved outcome for that exact run and either starts the fixed next phase or reports escalation, a blocker or a final disposition. For an owner decision, [record the answer and resume](review-repair-resume.md#answer-a-decision-or-stop-a-run). Report a launched successor and end the turn for its completion notice. Repeat the same ID while Loop reports a finishing worker within the settlement window. Lead with the [disposition](../concepts.md#terms) and any `inspectionReason`, preserve the full `inspection.differences` when present, and show `checkoutReleased`, any `settlement` blocker, and `stockStatus` separately. Repeated notices report the same fixed outcome and launch nothing more. Unknown or superseded run IDs leave handoffs untouched. Only an explicit resume restarts a stopped delivery.

- For the run, read `runPhase`, `runResult` and `stockError`.
- For the last call, read `callId`, `callPhase`, `callChild`, `callResult` and `callError`.
- Preserve both stock errors and report `providerCause` separately when Loop ties it to the exact provider turn.
- If `failedDispatch` is set for Archive, show the dispatch error and absence of an Archive worker. Report the preceding clean Verify under Verify.
- A succeeded stock run can carry an escalated Loop outcome. When history expires after owner close, use saved `ownerClosure` evidence.

During completion handling or continuous monitoring, use the current `settlement` field for any writer blocker. Recorded IDs in `processes` are historical evidence whose current state requires a separate check. If `disposition` is `inspection` and `settlement` is absent, report the reason and the held checkout and spec root for owner inspection, then end automatic settlement polling. If `settlement` identifies a current blocker, report it and check again after that work settles.

If Loop reports an unresolved automatic retry for a stock provider request, use `bb provider-retry explain <worker-id> --json` for the latest recorded decision and `bb provider-retry status <worker-id> --json` for pending work. An empty queue alone cannot establish that the request has finished. The stock provider-retry plugin records a decline when it handles an ineligible failure. Disabling it before the failure leaves that evidence unavailable, and enabling it later does not recreate the decision.

See [Status JSON](../reference/status.md) for field presence and [Close out a handoff](close-out.md) for the next action.

## Spec

- [Loop-owned phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-owned-phase-transitions)
- [Parent completion and advance](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-completion-and-advance)
- [Failure attribution in parent status](../../openspec/specs/openspec-change-loop/spec.md#requirement-failure-attribution-in-parent-status)
- [Owner-visible closeout disposition](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-disposition)
- [Open handoff closeout card](../../openspec/specs/openspec-change-loop/spec.md#requirement-open-handoff-closeout-card)
- [Closeout card refresh](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-refresh)
- [Worker thread titles at creation](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-thread-titles-at-creation)
