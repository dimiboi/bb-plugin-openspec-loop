# Review, repair and resume

Read this when a review returns findings, a worker needs an owner decision, or an interrupted run needs to continue.

## Review and repair

Independent Review checks the complete plan and canonical baseline. Planning findings go to Revise and a new reviewer. Apply implements the reviewed work, then independent Verify checks the implementation and acceptance criteria. Verify findings go to an Apply repair and a fresh independent Verify in the ordinary loop. Repair and recheck carry forward the findings and evidence. Changed inputs require fresh checks. Repeated findings on the same inputs or the eight-round limit bring the evidence back to the [owner and parent](../concepts.md#terms). See [Phases and verdicts](../reference/phases.md) for worker assignments and skills.

Review also reports plan defects that Loop's phase rules would hit later: a task that requires Apply to edit planning artifacts beyond its checkbox, and a tracked task whose acceptance needs the change archived first. Every worker receives the [accepted evidence record](../reference/phases.md#accepted-evidence), so checks that passed survive Review, Revise and resume.

## Resume a handoff that predates plan-first start

Earlier builds could write the plan themselves through a Propose phase. Such a handoff resumes at Review when its plan was admitted, reviewed or completed. If Loop never finished the plan, resume refuses with `This handoff began before Loop stopped writing plans and its plan was never finished. Close it with bb openspec-loop close <id> and start again once the plan exists.` and submits nothing. Status and close still work for these handoffs. A saved Propose phase-model choice is ignored.

## Automatic recovery

Loop retries routine hiccups itself before bringing them to the owner. A failed call, and a first Apply, Repair or Verify block that needs no decision, each get one fresh worker once the earlier worker is proven settled. Direct Verify findings go to repair and a fresh Verify. Each step is listed as `automaticSteps` in [status](../reference/status.md#automatic-steps). Treat them as progress. A second failure or block reaches the owner with both reports, and a decision requested by the first block is not lost. A worker still finishing its turn after the run ends shows as `settling` for up to 10 minutes.

A plan revision is routine too. When Apply reports blocked with a proposed revision, or the planning content or relevant main specs differ from the reviewed plan, Loop records an automatic `plan-revision` step and routes the change through Revise and a fresh independent Review, then Apply revisits the completed tasks and Verify checks the result. Loop allows two automatic revisions per handoff. A direct Verify attempt stops on such a block because it has no Revise or Review call. Status then gives an ordinary `resume` as the recovery action. Run it, with no decision to answer.

Review classifies each revised plan as `within-scope` or `beyond-scope` with a reason, measured against the approved proposal and the recorded owner answers. Owner constraints count only where the plan or a recorded owner answer states them. A beyond-scope automatic revision becomes an owner decision that quotes Review's reason. Answer it, and resume enters at Revise with your answer. See [Plan revisions and scope](../reference/phases.md#plan-revisions-and-scope).

## Answer a decision or stop a run

When a worker needs new authority or different acceptance criteria, the parent presents the question, evidence and consequence. Answer the exact pending [handoff and attempt](../concepts.md#terms) and decision in the owning parent. For BB-native questions and permission approvals, use the original interaction. The Loop answer records a scoped decision. For an Apply decision, a fresh owner-authorized bound attempt carries the answer after settlement. Material plan changes require Revise to record completion for that decision and independent Review to clear it.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --answer <text> --json
bb openspec-loop stop <handoff-or-run> --json
```

Stop cancels the bound stock run and retains the handoff and checkout claim. A cancellation through stock project permissions is also visible in status. A sibling's direct stock resume has a different run ID and cannot obtain Loop writer clearance.

## Resume ordinary work

```text
bb openspec-loop resume <handoff-or-run> --json
```

Ordinary owner resume uses the shared [settlement proof](../concepts.md#settlement) before reserving and submitting a successor with the pinned arguments and stock predecessor. If evidence is missing or work is unsettled, the current handoff and claims remain in place. A proven stock rejection caused by a moved parent restores the preceding attempt. An uncertain submission stays pending for inspection. Resumes use the original frozen phase choices. If a choice is retired or the current inherited permission mode is incompatible, Loop names the affected phase, selection and reason and keeps the predecessor bound. A legacy handoff needs verified historical choices that stock BB still accepts explicitly. Archive-intent reconciliation uses owner status without model discovery.

After settlement, an eligible failed live Verify can resume directly from accepted Apply. Otherwise normal Review and Apply routing uses the recorded answers, revision gates and outstanding findings from settled history. For an unbound or closed handoff, or one with an archive intent, ordinary resume follows status and inspection.

## Recover a failed Verify

Request status for an open, bound handoff with a failed live Verify and no accepted Verify verdict or archive intent. Loop assesses the current evidence and can report a [recovery result](../reference/status.md#recovery).

- `verify-only` gives the accepted Apply checkpoint and exact command. Direct entry requires a settled predecessor, matching stock Apply and Loop result, unchanged full snapshot, pinned workspace and change identity, and the same owner answers with no outstanding decision, revision or Review finding. The fresh Verify checks these again on clearance.
- `blocked` gives the diagnostic and available writer details. Settle the reported activity and recheck, or follow the applicable ordinary resume or decision path if the checkpoint changed.
- `missing-exit` identifies the one interrupted command and why the remaining evidence qualifies for the scoped exception below.

```text
bb openspec-loop resume <handoff> --verify-only --json
```

Use `--verify-only` to require direct Verify. Ineligibility leaves the handoff, evidence and claims in place without submitting. A clean independent Verify proceeds to native archive. Findings from direct Verify go to Apply repair and an independent re-Verify in the same attempt, within the ordinary round and progress limits. A failed Verify and its automatic retry count as one failed Verify for direct entry.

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
