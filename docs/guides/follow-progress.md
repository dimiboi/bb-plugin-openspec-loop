# Follow progress

Track delivery in the [owning parent](../concepts.md#terms), the BB project thread that prepared or started the handoff. The owner directs decisions, stop and recovery. Each phase has its own stock Workflows run. After each completion notice, the parent runs `advance` to apply the [fixed phase transitions](../concepts.md#owner-driven-continuation).

| ID | Where to get it | Where to use it |
| --- | --- | --- |
| Preparation ID | `id` from `prepare` | `status` and `release` during planning. This becomes the handoff ID on admission. |
| Handoff ID | `handoff` from Loop | Prefer it for `status`, `stop`, `resume` and `close`. It stays stable through delivery. |
| Stock run ID | Bound `workflowId`, or the exact run ID in a BB completion notice | Use the current `workflowId` for stock status and history. Use the ID from the notice for `advance`. |
| Attempt and decision IDs | `attempt` and `decision.id` from Loop status | Use both with the handoff ID to [record the owner's answer](review-repair-resume.md#answer-a-decision-or-stop-a-run). |

## Read the launch receipt

For a bound `workflowId` with `stockStatus` of `queued` or `running`, report the handoff ID, run ID, stock status and returned `phase`. Say “phase pending” if Loop has yet to record a phase. If the stock preview is available, show `::workflow-preview{run="<run-id>"}` once on its own line with the bound ID. Tell the owner that BB will wake this parent when the phase finishes and the parent will run `advance` and report the next phase or final archive and release status.

End the turn after the receipt by default, including when asked to follow through to the final outcome. BB delivers the completion notice while the parent is idle. The owner can direct the parent to run `bb openspec-loop stop <handoff> --json` to request cancellation and keep the checkout claim.

- **Rejected resume, recorded disposition, inspection or settlement.** Report that evidence first, including the diagnostic and held resources.
- **Bound run already terminal.** Read Loop status for that exact run and report the recorded outcome.
- **Stock history unavailable.** Report the verified run ID and `stockStatus` of `unavailable`. For an archive intent with expired history, use the [handoff ID for closeout inspection](close-out.md#inspect-after-workflows-history-expires).
- **Binding still unproven.** Run `bb openspec-loop status <handoff> --json` on the same handoff. If status proves a binding, use the result. Otherwise report `submissionBlocker` and any `submissionDiagnostic`. Keep the reservation pending for inspection and end the turn without resubmitting.

## Check on demand or monitor continuously

Use Loop status for handoff evidence and stock Workflows for execution detail. The stock preview shows live progress when available. Run these commands in the parent, replacing the placeholders with the IDs above. For detailed history, read a bounded page and save it to thread storage if needed.

```text
bb openspec-loop status <handoff> --json
bb workflows status <run-id>
bb workflows history <run-id> --cursor 0 --limit 10
```

For “how's it going?”, give one current progress report and end the turn. For explicit ongoing updates in chat, post the current progress before the first wait. Use a short wait followed by a separate status read. As soon as status shows a requested phase, post it before waiting again, even if `disposition` is still `pending`. After the requested updates, yield to BB's completion notice.

New live [worker](../concepts.md#terms) titles use the assigned action and exact change name, for example `Review: add-search`. `Repair` labels an Apply repair and `Inspect` labels an archive reconciliation call.

## Glance at the closeout card

The OpenSpec Loop card above the parent thread's composer lists each open handoff or preparation and its saved hold reason. It refreshes when Loop saves changes and is visible while the owning thread has a composer and open work. Use it to spot a pending decision, archive settlement, inspection or another hold. See [hold reason precedence](../reference/status.md#closeout-card). Use Loop status to recheck live evidence, and run controls in the owning parent.

## Read completion and failure evidence

1. **Advance the completed run.** In the parent that BB wakes, run `bb openspec-loop advance <completed-stock-run-id> --json` with the exact ID from the notice. Loop uses its saved outcome to launch the fixed successor or report the current blocker or disposition. For a successor with a verified binding, give its launch receipt and yield again. Repeating the notice reports the existing successor or disposition. On an unrelated ID or ownership refusal, report the error and end handling of that notice.
2. **Wait for a finishing worker.** While Loop reports `settling`, tell the owner that the worker is finishing. Wait briefly and repeat `advance` with the same completed ID within the 10-minute window from the run's finish. If Loop reports a `settlement` blocker, report the identified run, call, worker, task or process and the held checkout. Recheck after the reported work settles. Use the current `settlement` field for blockers and treat IDs in `processes` as recorded evidence. See [settlement details](../concepts.md#settlement).
3. **Handle a decision or failure.** Present a pending owner decision once. After the owner answers, [record it and resume](review-repair-resume.md#answer-a-decision-or-stop-a-run). Use the original worker interaction for native BB permissions. For a failed or escalated phase, read `stopReason`, `latest` and any recovery advice. Follow the [resume guide](review-repair-resume.md#resume-ordinary-work) or [Verify-only guidance](review-repair-resume.md#recover-a-failed-verify) as applicable. A stopped handoff requires an explicit resume.
4. **Verify closeout.** Lead with `disposition` and any `inspectionReason`. A successful delivery through archive and release has `disposition: "confirmed-archive"` and `checkoutReleased: true`. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus` when confirmed. If the checkout is held, report the current blocker. For inspection, preserve the full `inspection.differences` and name the held checkout and spec root. If `settlement` is absent, end automatic settlement polling and direct the owner to [inspect the closeout](close-out.md). Show `stockStatus` separately from the Loop disposition.

Keep failure evidence attached to the phase that produced it. Use `runPhase`, `runResult` and the exact `stockError` for the run, and `callId`, `callPhase`, `callChild`, `callResult` and the exact `callError` for the last call. Include `providerCause` and `failureAttribution` when present. If `failedDispatch` is true, report the dispatch error and that no worker started for that phase. For failed Archive dispatch, report the preceding clean Verify under Verify. Preserve the Archive helper's exact diagnostic and exit code or signal when recorded. A succeeded stock run can carry a Loop escalation. When stock history expires after owner close, use saved `ownerClosure` evidence.

If settlement names an unresolved stock provider retry, use `bb provider-retry explain <worker-id> --json` for the recorded decision and `bb provider-retry status <worker-id> --json` for pending work. An empty queue needs corroborating settlement evidence. A disabled provider-retry plugin leaves no decline record for failures it missed.

See [Status JSON](../reference/status.md) for field presence and [Close out a handoff](close-out.md) for release and inspection commands.

## Spec

- [Loop-owned phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-owned-phase-transitions)
- [Parent completion and advance](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-completion-and-advance)
- [Failure attribution in parent status](../../openspec/specs/openspec-change-loop/spec.md#requirement-failure-attribution-in-parent-status)
- [Owner-visible closeout disposition](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-disposition)
- [Open handoff closeout card](../../openspec/specs/openspec-change-loop/spec.md#requirement-open-handoff-closeout-card)
- [Closeout card refresh](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-refresh)
- [Worker thread titles at creation](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-thread-titles-at-creation)
