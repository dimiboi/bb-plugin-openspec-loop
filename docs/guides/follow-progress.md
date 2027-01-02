# Follow progress

Track delivery in the [owning parent](../concepts.md#terms), the BB project thread that prepared or started the handoff. The parent handles routine corrections and asks the owner when human direction is needed. Each phase attempt has its own run. After each completion notice, the parent runs `advance` to apply the [fixed phase transitions](../concepts.md#owner-driven-continuation).

| ID | Where to get it | Where to use it |
| --- | --- | --- |
| Preparation ID | `id` from `prepare` | `status` and `release` during planning. This becomes the handoff ID on admission. |
| Handoff ID | `handoff` from Loop | Use it for current `status`, `stop`, `answer` and `close`. It stays stable through delivery. |
| Loop run ID | `runId` in the receipt or the exact run ID in a BB completion notice | Query `bb openspec-loop status <run-id> --json`. Use the notice ID for `advance` and the current run ID for decision resume. |
| Attempt and decision IDs | `attempt`, `decisions` and `governingDecisions` from current status | [Answer each question](review-repair-resume.md#answer-a-decision-or-stop-a-run) with the handoff and attempt. Resume with the current run, attempt, complete governing ID set and one operation. |

## Read the launch receipt

Only the `start` that first reserves a delivery returns `previewDirective`, including promotion from a preparation and launch errors after reservation. Emit the returned line once on its own.

```text
::openspec-loop-preview{handoff="<handoff-id>"}
```

Replays, status, advance and resume keep exact attempt fields without another directive. Keep routine progress in the preview. Report `handoff`, `runId`, `phase` and `execution.state` when requested or explaining a problem.

Check `execution.continuation` in Loop status when you need the exact continuation mode. In a granted delivery, Loop can start a settled successor without a routine parent notice. Expect a BB completion notice here for exceptions or Archive closeout. Without the grant, expect one for each phase. Read the next disposition or start the authorized successor through `bb openspec-loop advance <completed-run-id> --json`. A launch hold notice calls for exact status inspection, never advance. For a workerless rejection or hold, report the saved diagnostic and checkout claim without expecting a worker completion. If a launch reply is lost, open the saved delivery above the parent composer and inspect the existing reservation with Loop status. Never resubmit to recreate a preview. A refusal before reservation has no preview.

End the turn after the receipt by default, including when asked to follow through to the final outcome. If the notice is unavailable and the parent later finds an exact terminal attempt during authorized follow-through, use `advance` on that run ID under the normal gates. The owner can direct the parent to run `bb openspec-loop stop <handoff> --json` to request cancellation and keep the checkout claim.

- **Rejected resume, recorded disposition, inspection or settlement.** Report that evidence first, including the diagnostic and held resources.
- **Bound run already terminal.** Read Loop status for that exact run and report the recorded outcome.
- **Existing archive intent with a lost reply.** Use the [handoff ID for closeout inspection](close-out.md#inspect-an-existing-intent).
- **Binding still unproven.** Run `bb openspec-loop status <handoff> --json` on the same handoff. Use its saved state, diagnostic and verified worker attachment, if present. Keep an uncertain launch on the inspection path.

## Check on demand or monitor continuously

Use the handoff ID for the current delivery and the run ID for an exact attempt. The delivery preview follows the current run. Run the status commands in the owning parent.

```text
bb openspec-loop status <handoff> --json
bb openspec-loop status <run-id> --json
```

When Loop loads, it inspects each open delivery's current attached run once. If BB saved a terminal turn for the original request before Loop recorded it, Loop saves that outcome and end time on the original attempt and sends the owning parent one ordinary completion notice. This pass starts no worker, launches no successor, does not poll and reconciles no Archive intent or claim. If the worker is still running or its history is unavailable, it records nothing and the parent's status read remains the way to inspect.

After such a notice for a successful run, read the saved attempt and [advance that exact run](#read-completion-and-failure-evidence) during an authorized delivery. Recovery on load grants no permission to advance, and a later BB callback cannot turn it into an automatic launch. A completion that the live callback saves first follows the normal rules instead, with at most one delegated successor and no routine notice. A status request alone also grants no permission to advance.

For “how's it going?”, give one current progress report and end the turn. For explicit ongoing updates in chat, post the current progress before the first wait. Use a short wait followed by a separate status read. As soon as status shows a requested phase, post it before waiting again, even if `disposition` is still `pending`. After the requested updates, yield to BB's completion notice.

The card shows the assigned task in context. Loop gives the [worker](../concepts.md#terms) its full assigned title at creation and keeps that title in the owning parent's exact attempt status. Titles include the assigned action and exact change name, as in `Review: add-search` or `Repair: add-search`. The owning parent handles archive reconciliation.

## Inspect a Loop attempt in BB

Select the change name or its icon in the preview header to open the right panel. You can also open the change above the composer. Both routes show the same compact card. The change name and overall state sit above a thin strip for **Review**, **Apply**, **Verify** and **Archive**. Read the phase headings and task rows below the strip for the specific state. A chevron opens a heading with recorded attempts in the order they ran. The active or blocked phase opens by default and its current task stands out. Completed headings collapse to a short summary. Your own expansion stays open as work advances.

Revisions stay under Review. Repairs and their fresh checks stay under Verify, and a repair that follows another repair stays there too. When work goes back to an earlier heading, the row says where it returned from. Results under later headings show **Needs a fresh check** until new proof exists. They keep their original outcome for reference. Muted labels show the work still expected. When saved progress calls for a fresh check in the current phase, a separate planned row such as **Review revision** or **Verify fix** sits below the recorded work until the attempt appears. Use **Show more attempts** for deliveries with many steps.

An agent row uses a short task label such as **Review plan** or **Fix findings**. While Review is running, its row shows observed elapsed time and the worker’s readable model name when known. A running repair shows elapsed time when observed. Finished rows show the saved outcome, such as **Changes requested**, and any later blocker. Select a row with a verified worker to open that worker. A deleted worker leaves its saved row with no link. A bare BB completion without an accepted result reads as **Finished · result not accepted yet**.

A reserved attempt without a worker distinguishes waiting for a worker, a blocked launch, a proved rejection and an unverified attachment. Click or tap the **Couldn’t start agent** row to see the parent’s next step. With a keyboard, focus the row and press Enter or Space. These rows have no worker link or Stop. When a worker attaches, the same row updates in place.

The panel distinguishes queued, starting and running work. After a successful phase that needs the parent to advance, a brief waiting status stays visible even with the phase collapsed. During closeout the card distinguishes pending confirmation, a confirmed archive with the checkout still held, and other outcomes such as owner closure. **Complete** appears after archive confirmation and checkout release. Expand **Archive** for the saved attempt, then hover over the **Archive change** row or focus it with Tab to see **Archive confirmed · Checkout released**. The view uses no identifiers. For exact run, call and attempt evidence, ask the owning parent to run `bb openspec-loop status <run-id> --json` or the handoff form. Status for the current Archive run can reconcile an existing intent and release the checkout after disk proof and settlement. Status for an earlier attempt leaves it alone.

## Answer in the composer

When the parent needs your direction, the phase row says you are waiting. **Answer** tells you to use the composer at the bottom of the owning conversation. It does not name a form, because the delivery view cannot see the composer. Check that the form names the right change and phase, especially if several changes are open. Compare the consequences and recommendation. Select an option or write a custom answer and submit once. There is no command to run. BB can also display this interaction in a compact child card.

If the form is missing after reload, the parent can [inspect the request](review-repair-resume.md#answer-a-decision-or-stop-a-run). A saved opening alone cannot confirm that a form is still available. Cancellation leaves the decision open. A native BB approval stays in its own interaction.

The original attempt shows whether the question is waiting, a response needs interpretation, the parent has recorded a resolution or the answer is moving to a worker. A routine decision may need only the parent. The local view omits question text, answers, interpretations and private evidence. The parent can inspect the [exact history](../reference/status.md#decision-history).

## Stop a worker

**Stop worker** in the panel requests external cancellation of the exact current eligible queued message or running turn. It appears only on that row. Loop rechecks the delivery, run, worker and target. A queued click cannot stop a turn that has since started. If Loop refuses the queued request and the running turn becomes eligible, use a fresh click to stop that turn. For an uncertain acknowledgement, ask the owning parent to inspect the delivery. Never replay a stale click. The checkout claim and any archive hold remain. Use the owning parent's CLI for owner stop, answers, advance, resume, close, release or resolution.

### Local client access

BB applies its local access policy to plugin RPC. Under SDK 0.6.255, app, agent and CLI RPC calls share a client kind without a trusted caller thread. A local client with matching selectors can read the saved view or request cancellation of an eligible exact worker. These IDs select records and the app never displays them. The view exposes typed progress and blockers. Use the owning parent for private results and exact diagnostics.

BB's CLI route passes the request-supplied thread context under its local access policy. Loop checks the owning parent and the applicable project, environment and target for delivery operations. The native Archive helper checks the assigned worker context and its exact current handoff, attempt, call, phase, attachment, clearance and native intent gates. These checks coordinate cooperating participants. A local client able to supply a false thread context falls outside that trust model. UI and RPC lookups confer no CLI or Archive helper authority.

## Glance at the closeout card

The OpenSpec Loop card above the parent thread's composer lists each open handoff or preparation by change name and typed hold reason, with a route to its delivery. It shows no identifiers or commands. It refreshes when Loop saves changes and is visible while the owning thread has a composer and open work. Ask the owning parent to inspect decision questions, escalation details, disk differences or live evidence. See [hold reason precedence](../reference/status.md#closeout-card).

## Read completion and failure evidence

1. **Advance the completed run.** In the parent that BB wakes, run `bb openspec-loop advance <completed-run-id> --json` with the exact ID from the notice. Loop uses its saved outcome to launch the fixed successor or report the current blocker or disposition. Yield quietly on a routine successor. A duplicate notice returns the existing successor or disposition. Avoid duplicate announcements. On an unrelated ID or ownership refusal, report the error and end handling of that notice.
2. **Wait for a finishing worker.** While Loop reports `settling`, describe the finishing worker on request. Wait briefly and repeat `advance` with the same completed ID within the 10-minute window from the run's finish. If Loop reports a `settlement` blocker, report the identified run, call, worker, task or process and the held checkout. Recheck after the reported work settles. Use the current `settlement` field for blockers and treat IDs in `processes` as recorded evidence. See [settlement details](../concepts.md#settlement).
3. **Handle a decision or failure.** Handle routine decisions quietly. Present a human choice once and wait for explicit direction. [Record the source and resume with the exact decisions](review-repair-resume.md#answer-a-decision-or-stop-a-run). Use the original worker interaction for native BB permissions. For a failed or escalated phase, read `stopReason`, `execution.acceptance` and any recovery advice. Follow the [resume guide](review-repair-resume.md#resume-ordinary-work) or [Verify-only guidance](review-repair-resume.md#recover-a-failed-verify) as applicable. A stopped handoff requires an explicit resume.
4. **Verify closeout.** Lead with `disposition` and any `inspectionReason`. A successful delivery through archive and release has `disposition: "confirmed-archive"` and `checkoutReleased: true`. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus` when confirmed. If the checkout is held, report the current blocker. For inspection, preserve the full `inspection.differences` and name the held checkout and spec root. If `settlement` is absent, end automatic settlement polling and direct the owner to [inspect the closeout](close-out.md). Show `execution.state` separately from the Loop disposition.

Report the exact run, phase, `execution.callId`, verified `execution.workerId` and `execution.completion.error` when available. Include `execution.completion.providerCause` separately when BB evidence attributes it to that turn. With `failedDispatch: true`, report the rejection diagnostic and say no worker started. Attribute a previous clean Verify to its own attempt. Use the attempt’s `execution.acceptance.result` for its saved outcome, including an escalation in a completed turn. Preserve the Archive helper’s diagnostic and exit code or signal even if later disk proof confirms the archive.

If settlement names an unresolved provider retry, use `bb provider-retry explain <worker-id> --json` for the recorded decision and `bb provider-retry status <worker-id> --json` for pending work. An empty queue needs corroborating settlement evidence. A disabled provider-retry plugin leaves no decline record for failures it missed.

See [Status JSON](../reference/status.md) for field presence and [Close out a handoff](close-out.md) for release and inspection commands.

## Spec

- [Attempt preview and progress](../../openspec/specs/openspec-change-loop/spec.md#requirement-attempt-preview-and-progress)
- [Panel Stop](../../openspec/specs/openspec-change-loop/spec.md#requirement-panel-stop-cancels-only-the-current-execution)
- [Parent-authorized phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-authorized-phase-transitions)
- [Parent completion and advance](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-completion-and-advance)
- [Recover missed completions on plugin load](../../openspec/specs/openspec-change-loop/spec.md#requirement-recover-missed-completions-on-plugin-load)
- [Exact execution failure attribution](../../openspec/specs/openspec-change-loop/spec.md#requirement-exact-execution-failure-attribution)
- [Owner-visible closeout and execution status](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-and-execution-status)
- [Open handoff closeout card](../../openspec/specs/openspec-change-loop/spec.md#requirement-open-handoff-closeout-card)
- [Closeout card refresh](../../openspec/specs/openspec-change-loop/spec.md#requirement-closeout-card-refresh)
- [Worker thread titles at creation](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-thread-titles-at-creation)
