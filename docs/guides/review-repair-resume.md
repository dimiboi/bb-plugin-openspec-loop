# Review, repair and resume

Read this when a review returns findings, a worker needs an owner decision, or an interrupted run needs to continue.

## Review and repair

Independent Review checks the complete plan and canonical baseline. Review `iterate` findings go to Revise and a new reviewer. Apply implements the reviewed work, then independent Verify checks the implementation and acceptance criteria. Verify `iterate` findings go to an Apply repair run and a fresh independent Verify run. Repair and recheck carry forward the findings and evidence. Changed inputs require fresh checks. Repeated findings on the same inputs or the eight-round limit bring the evidence back to the [owner and parent](../concepts.md#terms). See [Phases and outcomes](../reference/phases.md) for worker assignments and skills.

Every phase runs as its own stock Workflows run. On a completion notice, the parent runs `bb openspec-loop advance <completed-run-id> --json`; Loop reads the current non-superseded saved outcome for that exact run and applies the fixed transition table. A model result copied into stock is never required and never authoritative.

Review also reports plan defects that Loop's phase rules would hit later: a task that requires Apply to edit planning artifacts beyond its checkbox, and a tracked task whose acceptance needs the change archived first.

## Iteration and escalation

A non-Archive worker returns one strict outcome through `openspec_loop_phase`:

- `next` with zero findings advances along the fixed table (Review→Apply, Revise→Review, Apply→Verify, Verify→Archive).
- `iterate` is allowed only from Review or Verify and requires one or more findings. It runs the fixed corrective writer (Revise for Review, Apply repair for Verify), whose `next` returns to the same checker.
- `escalate` ends the run and hands its payload to the parent. It may carry a typed decision (`routine`, `scope` or `permission`). A `permission` decision is a native BB permission blocker and is not answered through `answer`; all other decisions can be resolved with `answer` and an explicit resume.
- Writers (Revise and Apply) cannot use `iterate`. If a writer needs a plan change or new authority, it returns `escalate` before editing the plan.

There are no automatic retries, automatic infrastructure recovery successors, background transitions or automatic plan revisions. A failed call, a blocked worker or an `escalate` ends the run. The owning parent inspects the status and uses only explicit `advance`, `resume`, `answer` or `close` commands. Loop still enforces stock replacement clearance: if stock creates a replacement call or worker, it receives no clearance without the shared settlement proof.

A worker still finishing its turn after the run ends shows as `settling` for up to 10 minutes; a later `status` or `advance` rechecks it. [Status reference](../reference/status.md#settling)

Observed plan drift is a code-owned veto. If planning content other than checkbox state, or relevant main specs, differs from the reviewed plan, Loop stops and records a parent/owner decision. It never auto-routes to Revise, Verify or Archive. After an owner answer, the parent uses explicit `resume` into Revise and a fresh independent Review.

## Answer a decision or stop a run

When a worker needs new authority or different acceptance criteria, the parent presents the question, evidence and consequence. Answer the exact pending [handoff and attempt](../concepts.md#terms) and decision in the owning parent. For BB-native questions and permission approvals, use the original interaction. BB presents a permission approval in the worker that requested it, and stock call history identifies that worker. Approve or deny it there: a Loop answer cannot resolve it, and the owning parent does not mirror it. Apply and Repair workers are told to prefer native file-editing tools for authorized writes and to run checks as separate foreground commands.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --answer <text> --json
bb openspec-loop stop <handoff-or-run> --json
```

An answer is recorded immediately. The current attempt stays blocked even if its worker is still running or the original files have been restored. Loop retains any further valid results and process reports as evidence without granting progress. Wait for settlement and explicitly resume to deliver the answer to a fresh attempt. A material plan revision must pass through Revise and independent Review before Apply.

Stop is saved before anything else, so it works even while a peer handoff holds an archive intent on the shared planning root. It then asks stock to cancel the bound run, retains the handoff and checkout claim, and blocks worker clearance and every automatic launch. A launch that was in flight when you stopped has its run kept for inspection only and cancelled. If stock is unreachable, `stop` still succeeds and status shows `cancellation` with the error and the command that retries it. Run `stop` again or check status once stock is back. Loop clears the record when stock shows the run cancelled or finished. Only an explicit `resume` restarts delivery. A cancellation through stock project permissions is also visible in status. A sibling's direct stock resume has a different run ID and cannot obtain Loop writer clearance.

## Resume ordinary work

```text
bb openspec-loop resume <handoff-or-run> --json
```

Ordinary owner resume uses the shared [settlement proof](../concepts.md#settlement) before reserving and submitting a successor with the pinned arguments and stock predecessor. If evidence is missing or work is unsettled, the current handoff and claims remain in place. A proven stock rejection caused by a moved parent restores the preceding attempt. An uncertain submission stays pending for inspection. Resumes use the original frozen phase choices. If a choice is retired or the current inherited permission mode is incompatible, Loop names the affected phase, selection and reason and keeps the predecessor bound. Archive-intent reconciliation uses owner status without model discovery.

After settlement, an eligible failed live Verify can resume directly from accepted Apply. Otherwise normal Review and Apply routing uses the recorded answers, pending decisions and outstanding findings from settled history. For an unbound or closed handoff, or one with an archive intent, ordinary resume follows status and inspection.

### After an interrupted writer

When a Review, Revise, Apply or Repair run ended without an accepted result, resume records the interrupted phase, call, worker and its last write grant. Partial edits, checked tasks, outstanding findings and revision state stay as they are, but nothing the interrupted worker checked or reported is trusted.

The attempt enters at independent Review even when the plan is unchanged. If the plan changed, Loop's observed drift veto records a parent/owner decision and requires owner-directed Revise and Review first. Review compares the live plan, task checkboxes and implementation with the last trusted inputs and write grants. Checked tasks it cannot verify go in its evidence, not its findings.

Review returns `next` when it accepts the remaining work as within scope, or `escalate` when effects are uncertain or outside its authority; Loop independently checks observed fingerprints, plan meaning, native validation and settlement. A `next` Review continues to Apply or Repair, which inspects the existing diff against the tasks and findings and verifies or redoes the partial work before editing. Independent Verify then confirms the result, and a checkbox alone never proves implementation or authorizes archive.

If a retry or the fresh Review is interrupted too, the interruption stays open with the inputs last trusted before the first untrusted write, and every later resume, even after a reload, hands Review those inputs rather than the live ones. A writer with no recorded inputs falls back to the last accepted snapshot.

## Recover a failed Verify

Request status for an open, bound handoff with a failed live Verify and no accepted Verify verdict or archive intent. Loop assesses current evidence and can report a [Verify-only action](../reference/status.md#verify-only-owner-action).

- `verify-only` gives the accepted Apply checkpoint and exact command. Direct entry requires a settled predecessor, a saved Apply acceptance for the exact predecessor, unchanged full snapshot, pinned workspace and change identity, and the same owner answers with no outstanding decision, revision or Review finding. The fresh Verify checks these again on clearance.
- `blocked` gives the diagnostic and available writer details. Settle the reported activity and recheck, or follow the applicable ordinary resume or decision path if the checkpoint changed.

```text
bb openspec-loop resume <handoff> --verify-only --json
```

Use `--verify-only` to require direct Verify. Ineligibility leaves the handoff, evidence and claims in place without submitting. A Verify `next` with zero findings and passing native prerequisites allows Archive in a fresh run. Findings from direct Verify (`iterate`) go to a separate Apply repair run, then a separate independent Verify run, within the ordinary round and progress limits. A failed Verify without a matching checkpoint goes through ordinary resume. There is no missing-exit exception or risk-acceptance route.

An archived Verify worker that failed without a verdict, for example after a network outage, settles only from complete recorded evidence. Settlement grants no verdict and the failures stay on record. It still needs matching terminal-failure and provider-retry decline evidence, complete command exits and no active work. See [Settlement](../concepts.md#settlement) for the evidence that still blocks.

## Spec

- [Independent plan review](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-plan-review)
- [Independent implementation verification](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-implementation-verification)
- [Decisions and escalation outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-decisions-and-escalation-outcomes)
- [Owner run controls](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-run-controls)
- [OpenSpec skill selection by worker phase](../../openspec/specs/openspec-change-loop/spec.md#requirement-openspec-skill-selection-by-worker-phase)
- [Verification findings across repair rounds](../../openspec/specs/openspec-change-loop/spec.md#requirement-verification-findings-across-repair-rounds)
- [Direct Verify from saved Apply evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-direct-verify-from-saved-apply-evidence)
- [Verify-only owner action after a failed Verify](../../openspec/specs/openspec-change-loop/spec.md#requirement-verify-only-owner-action-after-a-failed-verify)
