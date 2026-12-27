# Follow progress

Track delivery in the [owning parent](../concepts.md#terms), the BB project thread that prepared or started the handoff. The owner directs decisions, stop and recovery. Each phase attempt has its own run. After each completion notice, the parent runs `advance` to apply the [fixed phase transitions](../concepts.md#owner-driven-continuation).

| ID | Where to get it | Where to use it |
| --- | --- | --- |
| Preparation ID | `id` from `prepare` | `status` and `release` during planning. This becomes the handoff ID on admission. |
| Handoff ID | `handoff` from Loop | Prefer it for `status`, `stop`, `resume` and `close`. It stays stable through delivery. |
| Loop run ID | `runId` in the receipt or the exact run ID in a BB completion notice | Open its preview or query `bb openspec-loop status <run-id> --json`. Use the notice ID for `advance`. |
| Attempt and decision IDs | `attempt` and `decision.id` from Loop status | Use both with the handoff ID to [record the owner's answer](review-repair-resume.md#answer-a-decision-or-stop-a-run). |

## Read the launch receipt

For a Loop execution, report the receipt's `handoff`, `runId`, `phase` and `execution.state`. Emit its `previewDirective` once for that attempt on its own line, including on an error response that identifies a reservation.

```text
::openspec-loop-preview{run="<run-id>"}
```

With a verified active worker, tell the owner that BB will wake this parent when the attempt finishes. Read the next disposition or start the authorized successor through `bb openspec-loop advance <completed-run-id> --json`. For a workerless rejection or hold, report the saved diagnostic and checkout claim without expecting a worker completion. If a launch reply is lost, inspect the existing reservation with Loop status. A refusal before reservation has no preview.

End the turn after the receipt by default, including when asked to follow through to the final outcome. BB delivers the completion notice while the parent is idle. The owner can direct the parent to run `bb openspec-loop stop <handoff> --json` to request cancellation and keep the checkout claim.

- **Rejected resume, recorded disposition, inspection or settlement.** Report that evidence first, including the diagnostic and held resources.
- **Bound run already terminal.** Read Loop status for that exact run and report the recorded outcome.
- **Existing archive intent with a lost reply.** Use the [handoff ID for closeout inspection](close-out.md#inspect-an-existing-intent).
- **Binding still unproven.** Run `bb openspec-loop status <handoff> --json` on the same handoff. Use its saved state, diagnostic and verified worker attachment, if present. Keep an uncertain launch on the inspection path.

## Check on demand or monitor continuously

Use the handoff ID for the current delivery and the run ID for an exact attempt. Check its preview for live progress. Run the status commands in the owning parent.

```text
bb openspec-loop status <handoff> --json
bb openspec-loop status <run-id> --json
```

For “how's it going?”, give one current progress report and end the turn. For explicit ongoing updates in chat, post the current progress before the first wait. Use a short wait followed by a separate status read. As soon as status shows a requested phase, post it before waiting again, even if `disposition` is still `pending`. After the requested updates, yield to BB's completion notice.

New live [worker](../concepts.md#terms) titles use the assigned action and exact change name, for example `Review: add-search`. `Repair` labels an Apply repair and `Inspect` labels an archive reconciliation call.

## Inspect a Loop attempt in BB

Active runs appear above the parent's composer. Expand a run to see its phase and worker, or open it in the right panel. A message preview and its panel stay attached to the original run ID after reload, settlement or a successor launch for as long as Loop retains the handoff. Select the worker row to open its BB thread when a verified attachment exists. The panel reports execution state and whether Loop accepted a result. Archive confirmation and checkout release are reported by Loop status.

**Stop worker** in the panel requests external cancellation of the exact current active attached worker. If BB cannot confirm the cancellation request, the panel shows that uncertainty against the same attempt. The checkout claim and any archive hold remain in place. Use the owning parent's CLI for delivery controls such as owner stop, answers, advance, resume, close, release or resolution.

### Local client access

BB applies its local access policy to plugin RPC. Under SDK 0.6.255, app, agent and CLI RPC calls share a client kind without a trusted caller thread. A local client with the matching parent and run IDs can read the attempt's scoped view and request cancellation of an eligible exact worker. These IDs select saved records. The attempt UI exposes state, selection, timing, verified worker and result availability. Full diagnostics, accepted result contents, workspace and native Archive evidence are available through the applicable CLI paths.

BB's CLI route passes the request-supplied thread context under its local access policy. Loop checks the owning parent and the applicable project, environment and target for delivery operations. The native Archive helper checks the assigned worker context and its exact current handoff, attempt, call, phase, attachment, clearance and native intent gates. These checks coordinate cooperating participants. A local client able to supply a false thread context falls outside that trust model. UI and RPC lookups confer no CLI or Archive helper authority.

## Glance at the closeout card

The OpenSpec Loop card above the parent thread's composer lists each open handoff or preparation and its saved hold reason. It refreshes when Loop saves changes and is visible while the owning thread has a composer and open work. Use it to spot a pending decision, archive settlement, inspection or another hold. The card and its RPC show scoped launch diagnostics for holds and rejections. Use Loop status in the owning parent for the exact error and live evidence. See [hold reason precedence](../reference/status.md#closeout-card).

## Read completion and failure evidence

1. **Advance the completed run.** In the parent that BB wakes, run `bb openspec-loop advance <completed-run-id> --json` with the exact ID from the notice. Loop uses its saved outcome to launch the fixed successor or report the current blocker or disposition. Give the receipt for any newly reported successor, then yield. Repeating the notice reports the existing successor or disposition. On an unrelated ID or ownership refusal, report the error and end handling of that notice.
2. **Wait for a finishing worker.** While Loop reports `settling`, tell the owner that the worker is finishing. Wait briefly and repeat `advance` with the same completed ID within the 10-minute window from the run's finish. If Loop reports a `settlement` blocker, report the identified run, call, worker, task or process and the held checkout. Recheck after the reported work settles. Use the current `settlement` field for blockers and treat IDs in `processes` as recorded evidence. See [settlement details](../concepts.md#settlement).
3. **Handle a decision or failure.** Present a pending owner decision once. After the owner answers, [record it and resume](review-repair-resume.md#answer-a-decision-or-stop-a-run). Use the original worker interaction for native BB permissions. For a failed or escalated phase, read `stopReason`, `execution.acceptance` and any recovery advice. Follow the [resume guide](review-repair-resume.md#resume-ordinary-work) or [Verify-only guidance](review-repair-resume.md#recover-a-failed-verify) as applicable. A stopped handoff requires an explicit resume.
4. **Verify closeout.** Lead with `disposition` and any `inspectionReason`. A successful delivery through archive and release has `disposition: "confirmed-archive"` and `checkoutReleased: true`. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus` when confirmed. If the checkout is held, report the current blocker. For inspection, preserve the full `inspection.differences` and name the held checkout and spec root. If `settlement` is absent, end automatic settlement polling and direct the owner to [inspect the closeout](close-out.md). Show `execution.state` separately from the Loop disposition.

Report the exact run, phase, `execution.callId`, verified `execution.workerId` and `execution.completion.error` when available. Include `execution.completion.providerCause` separately when BB evidence attributes it to that turn. With `failedDispatch: true`, report the rejection diagnostic and say no worker started. Attribute a previous clean Verify to its own attempt. Use the attempt’s `execution.acceptance.result` for its saved outcome, including an escalation in a completed turn. Preserve the Archive helper’s diagnostic and exit code or signal even if later disk proof confirms the archive.

If settlement names an unresolved provider retry, use `bb provider-retry explain <worker-id> --json` for the recorded decision and `bb provider-retry status <worker-id> --json` for pending work. An empty queue needs corroborating settlement evidence. A disabled provider-retry plugin leaves no decline record for failures it missed.

See [Status JSON](../reference/status.md) for field presence and [Close out a handoff](close-out.md) for release and inspection commands.

## Spec

- [Attempt preview and progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-attempt-preview-and-progress)
- [Panel Stop](../../openspec/specs/openspec-change-loop/spec.md#requirement-panel-stop-cancels-only-the-current-execution)
- [Parent-authorized phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-authorized-phase-transitions)
- [Parent completion and advance](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-completion-and-advance)
- [Exact execution failure attribution](../../openspec/specs/openspec-change-loop/spec.md#requirement-exact-execution-failure-attribution)
- [Owner-visible closeout and execution status](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-and-execution-status)
- [Open handoff closeout card](../../openspec/specs/openspec-change-loop/spec.md#requirement-open-handoff-closeout-card)
- [Closeout card refresh](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-refresh)
- [Worker thread titles at creation](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-thread-titles-at-creation)
