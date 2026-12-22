# Review, repair and resume

Read this when a review returns findings, a worker needs an owner decision, or an interrupted run needs to continue.

## Review and repair

Independent Review checks the complete plan and canonical baseline. Planning findings go to Revise and a new reviewer. Apply implements the reviewed work, then independent Verify checks the implementation and acceptance criteria. Verify findings go to an Apply repair and a fresh independent Verify in the ordinary loop. Repair and recheck carry forward the findings and evidence. Changed inputs require fresh checks. Repeated findings on the same inputs or the eight-round limit bring the evidence back to the [owner and parent](../concepts.md#terms). See [Phases and verdicts](../reference/phases.md) for worker assignments and skills.

Review also reports plan defects that Loop's phase rules would hit later: a task that requires Apply to edit planning artifacts beyond its checkbox, and a tracked task whose acceptance needs the change archived first. Every worker receives the [accepted evidence record](../reference/phases.md#accepted-evidence), so checks that passed survive Review, Revise and resume.

## Automatic recovery

An eligible first Apply, Repair or Verify block gets one fresh worker when the block explicitly requests it and the earlier workers settle. A failed call ends the attempt. Direct Verify findings go to repair and a fresh Verify. Status lists these steps in `automaticSteps`. If a replacement fails or blocks, the owner can inspect both reports and any governing decision. A worker still finishing its turn after the run ends shows as `settling` for up to 10 minutes. [Status reference](../reference/status.md#automatic-steps)

A plan revision is routine too. When Apply reports blocked with a proposed revision, or the planning content or relevant main specs differ from the reviewed plan, Loop records an automatic `plan-revision` step and routes the change through Revise and a fresh independent Review, then Apply revisits the completed tasks and Verify checks the result. Loop allows two automatic revisions per handoff. A full run continues through Revise, a fresh independent Review, Apply and Verify in the same run, whether Apply or Repair requested the revision. When the run ends first, for example because the worker lost its reply or Repair asked during direct Verify, the owning parent advances the completed run after settlement and one successor enters at Revise. Each checker keeps its progress across that successor.

A temporary provider failure on the initial call of a step can end the attempt with a `deferral` under the pinned recovery policy. A failed replacement for an accepted block spends no recovery slot. Its report keeps the first block and the replacement failure, with the original permission, outstanding decision or explicit resume action as applicable. Loop then allows at most three automatic successors per handoff. They are due 1, 5 and 30 minutes after the respective failures, or later when the provider reports a longer delay. Status always summarizes this as `recoverySummary` with the state, cause, checkpoint, budget, next check and action. Before a successor is due, status shows `recovery.kind: "scheduled"` with the due time and the exact `advance` command. Nothing is required of the owner. After the due time, background reconciliation starts the successor, and the owning parent may also run `advance` for the completed run. Either way, Loop checks the failure again from the exact worker, call and failed turn, requires the settlement proof, and starts one successor. After a failed Verify with an unchanged accepted Apply, the successor enters a fresh independent Verify under the same strict checks as `--verify-only`. Otherwise it follows ordinary routing, including the reassessment of partial work. Loop records a deferral only after matching the failed provider turn to the exact live call. An authentication or permission refusal prevents recovery. Once three successors have been dispatched, status asks for the owner's action. Explicit `resume` stays available throughout and spends no recovery slot. When stock definitively rejects a dispatched successor, the slot stays charged and that completed run gets no further automatic dispatch. Replaying its notice, a repeated `advance` or a reload launches nothing and spends no slot. Status shows the rejection diagnostic and asks for an explicit `resume`. A later deferred failure on an actual successor run gets its own due time and may use the remaining slots.

If stock reopens the call and a later turn fails with the same signal, Loop keeps the first deferral in the audit history and shows the latest stock error. The old deadline grants no automatic successor. Changed timing evidence also prevents dispatch. The owner can resume explicitly without spending a recovery slot.

If Loop cannot read the failed worker's metadata or events, status and advance still show the exact stock errors and report the attribution problem. Automatic recovery requires that evidence. If a replacement fails while its permission evidence is unavailable, the first routine question stays in the accepted block and promotion waits for readable evidence. An attributable denial still directs the owner to the original BB interaction or policy.

Review classifies each revised plan as `within-scope` or `beyond-scope` with a reason, measured against the approved proposal and the recorded owner answers. Owner constraints count only where the plan or a recorded owner answer states them. A beyond-scope automatic revision becomes an owner decision that quotes Review's reason. Answer it once. The parent records your answer with `answer` and runs `bb openspec-loop resume <handoff> --json` after settlement. Revise and independent Review consider your answer before Apply continues. See [Plan revisions and scope](../reference/phases.md#plan-revisions-and-scope).

## Answer a decision or stop a run

When a worker needs new authority or different acceptance criteria, the parent presents the question, evidence and consequence. Answer the exact pending [handoff and attempt](../concepts.md#terms) and decision in the owning parent. For BB-native questions and permission approvals, use the original interaction. BB presents a permission approval in the worker that requested it, and stock call history identifies that worker. Approve or deny it there: a Loop answer cannot resolve it, and the owning parent does not mirror it. Apply and Repair workers are told to prefer native file-editing tools for authorized writes and to run checks as separate foreground commands. The Loop answer records a scoped decision. For an Apply decision, a fresh owner-authorized bound attempt carries the answer after settlement. Material plan changes require Revise to record completion for that decision and independent Review to clear it.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --answer <text> --json
bb openspec-loop stop <handoff-or-run> --json
```

Stop is saved before anything else, so it works even while a peer handoff holds an archive intent on the shared planning root. It then asks stock to cancel the bound run, retains the handoff and checkout claim, and blocks worker clearance and every automatic launch. A launch that was in flight when you stopped has its run kept for inspection only and cancelled. If stock is unreachable, `stop` still succeeds and status shows `cancellation` with the error and the command that retries it. Run `stop` again or check status once stock is back. Loop clears the record when stock shows the run cancelled or finished. Only an explicit `resume` restarts delivery. A cancellation through stock project permissions is also visible in status. A sibling's direct stock resume has a different run ID and cannot obtain Loop writer clearance.

## Resume ordinary work

```text
bb openspec-loop resume <handoff-or-run> --json
```

Ordinary owner resume uses the shared [settlement proof](../concepts.md#settlement) before reserving and submitting a successor with the pinned arguments and stock predecessor. If evidence is missing or work is unsettled, the current handoff and claims remain in place. A proven stock rejection caused by a moved parent restores the preceding attempt. An uncertain submission stays pending for inspection. Resumes use the original frozen phase choices. If a choice is retired or the current inherited permission mode is incompatible, Loop names the affected phase, selection and reason and keeps the predecessor bound. Archive-intent reconciliation uses owner status without model discovery.

After settlement, an eligible failed live Verify can resume directly from accepted Apply. Otherwise normal Review and Apply routing uses the recorded answers, revision gates and outstanding findings from settled history. For an unbound or closed handoff, or one with an archive intent, ordinary resume follows status and inspection.

### After an interrupted writer

When a Review, Revise, Apply or Repair call ended without an accepted result, resume records the interrupted phase, call, worker and its last write grant. Partial edits, checked tasks, outstanding findings and the revision count stay as they are, but nothing the interrupted worker checked or reported is trusted. A result that stock saved but Loop never accepted is not promoted either.

The attempt enters at independent Review even when the plan is unchanged. If the plan changed, it runs the usual Revise and Review first. Review compares the live plan, task checkboxes and implementation with the last trusted inputs and the write grants, and classifies its scope. Checked tasks it cannot verify go in its evidence, not its findings. After a writer was interrupted, Loop holds a Review that rules beyond-scope, or gives no scope, as an owner decision that quotes Review's reason. Nothing is revised or applied until you answer and resume. A within-scope Review continues to Apply or Repair, which inspects the existing diff against the tasks and findings and verifies or redoes the partial work before editing. Loop clears the record when that Apply is accepted. Independent Verify then confirms the result, and a checkbox alone never proves implementation or authorizes archive.

If the retry or the fresh Review is interrupted too, the interruption stays open with the inputs last trusted before the first untrusted write, and every later resume, even after a reload, hands Review those inputs rather than the live ones. A writer with no recorded inputs falls back to the last accepted snapshot, and an interrupted Revise that left implementation or canonical spec edits is held as an owner decision. Answering such a hold accepts the inputs as they stand as the baseline for that interruption. It is not accepted progress, and independent Verify is still required.

## Recover a failed Verify

Request status for an open, bound handoff with a failed live Verify and no accepted Verify verdict or archive intent. Loop assesses the current evidence and can report a [recovery result](../reference/status.md#recovery).

- `verify-only` gives the accepted Apply checkpoint and exact command. Direct entry requires a settled predecessor, matching stock Apply and Loop result, unchanged full snapshot, pinned workspace and change identity, and the same owner answers with no outstanding decision, revision or Review finding. The fresh Verify checks these again on clearance.
- `blocked` gives the diagnostic and available writer details. Settle the reported activity and recheck, or follow the applicable ordinary resume or decision path if the checkpoint changed.
- `missing-exit` identifies the one interrupted command and why the remaining evidence qualifies for the scoped exception below.

```text
bb openspec-loop resume <handoff> --verify-only --json
```

Use `--verify-only` to require direct Verify. Ineligibility leaves the handoff, evidence and claims in place without submitting. A clean independent Verify and passing native prerequisites allow Archive. Findings from direct Verify go to Apply repair and an independent re-Verify in the same attempt, within the ordinary round and progress limits. A failed Verify without a matching checkpoint goes through ordinary resume. A qualifying failed Verify can enter a fresh attempt at Verify after settlement.

An archived Verify worker that failed without a verdict, for example after a network outage, settles from its recorded terminal failure, so even two archived failures leave direct entry available without sending either worker another turn. Settlement grants no verdict and the failures stay on record. It still needs matching terminal-failure and provider-retry decline evidence, complete command exits and no active work. See [Settlement](../concepts.md#settlement) for the evidence that still blocks.

### Accept one missing command exit

An owner can accept exactly one missing exit record for an interrupted local command in an archived failed Verify worker. Stock evidence must tie the command, interruption, stopped local task and process family to the exact run, call, worker, turn and pinned host. Full process-family termination and the end of write activity remain unproven. Every other settlement and checkpoint check must pass.

The status template names the failed run and command via `--failed-run` and `--accept-missing-exit`. Its empty `--risk-acceptance ''` is rejected as displayed. Supply the owner's explicit rationale, including the limits of observations cited. Loop retains the original failure and missing exit, rechecks the witness at Verify clearance and later settlement, and keeps the audit in `missingExitException` even after archive and release. Exact replay returns that audit without another submission.

## Spec

- [Independent plan review](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-plan-review)
- [Independent implementation verification](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-implementation-verification)
- [Decisions in the change thread](../../openspec/specs/openspec-change-loop/spec.md#requirement-decisions-in-the-change-thread)
- [Run control and recovery](../../openspec/specs/openspec-change-loop/spec.md#requirement-run-control-and-recovery)
- [OpenSpec skill selection by worker phase](../../openspec/specs/openspec-change-loop/spec.md#requirement-openspec-skill-selection-by-worker-phase)
- [Verification findings across repair rounds](../../openspec/specs/openspec-change-loop/spec.md#requirement-verification-findings-across-repair-rounds)
- [Direct Verify from accepted Apply evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-direct-verify-from-accepted-apply-evidence)
- [Owner acceptance of one missing command exit](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-acceptance-of-one-missing-command-exit)
- [Owner-visible recovery action after a failed Verify](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-recovery-action-after-a-failed-verify)
