# Review, repair and resume

Run owner commands in the [owning parent](../concepts.md#terms). Start with `bb openspec-loop status <handoff> --json` and use the exact Loop run ID from the parent completion notice for `advance`.

| What you see | Next action |
| --- | --- |
| BB reports a phase completed | Run `bb openspec-loop advance <completed-run-id> --json`. Use the same ID if the notice repeats. |
| Status shows `settling` | On a completion notice, wait briefly and retry the same `advance` within the settlement window. |
| Status shows a `settlement` blocker | Report the blocker and held checkout. Recheck after the reported work or evidence is settled. |
| A decision or native permission is pending | [Record the owner's answer or use the original BB interaction](#answer-a-decision-or-stop-a-run). |
| The owner wants to halt work | Run `stop` to request cancellation and retain the checkout claim. |
| A phase failed or the owner wants to restart stopped work | Check [ordinary resume](#resume-ordinary-work) or [Verify-only recovery](#recover-a-failed-verify). |
| An archive intent exists or the owner wants to release the checkout | Follow [Close out a handoff](close-out.md). |

## Review and repair

Review independently checks the plan against the agreed criteria and canonical requirements. It flags tasks that would make Apply edit reviewed planning content beyond a checkbox, or require Archive before Verify can pass. Verify independently checks the implementation and acceptance criteria.

On a prepared handoff, Review and Revise receive the original brief at successful clearance, including on fresh attempts after a restart. Review checks for agreed criteria missing from the plan. Revise addresses located findings and keeps unaffected criteria in scope. Both cite the affected artifact path and section and paraphrase applicable scope in their results, decision requests and diagnostics.

Each phase has its own Loop run. On `advance`, Loop checks the exact worker completion, the current saved acceptance, settlement and the accepted inputs, and uses the [phase transition table](../reference/phases.md#three-destination-outcome). Review `iterate` sends findings to Revise and fresh Review. Verify `iterate` sends findings to Apply repair and fresh Verify. Findings and evidence carry forward. Loop stops iteration when the checked inputs are unchanged after repair or the checker reaches the eight-round limit. Read `acceptedRounds` and `stopReason` for the recorded evidence.

## Iteration and escalation

An `escalate`, failed turn or gate refusal brings the run back to the owning parent. Inspect `latest`, `stopReason` and `execution.completion`. Use `execution.completion.providerCause` when Loop can attribute a provider error to the exact failed request and turn. A writer that needs a plan change or new authority escalates before editing the plan. Extra requests and workers receive no clearance. Continuing after a failure requires explicit owner action.

If a worker is still finishing its turn after the run ends, Loop can report `settling` for up to 10 minutes from run completion. Treat it as progress. When the window expires or evidence conflicts, report the specific `settlement` blocker and held checkout. Use the [settlement evidence](../concepts.md#settlement) to identify the relevant run, call, worker, task or process. To inspect reported background work, use `bb thread background-tasks list <worker-id> --json`.

Drift in reviewed planning content beyond task checkbox state, or in relevant main specs, can stop progress and record an owner decision. Present the decision and record the answer. The parent then uses explicit `resume` for owner-directed Revise and fresh independent Review. If `advance` reports changed inputs after a phase acceptance, use ordinary resume for a fresh independent check.

## Answer a decision or stop a run

Open **Attempt history** to trace the finding, revision or repair and fresh independent check. **Follow current work** returns to the latest attempt. A waiting decision and a recorded answer awaiting resume are separate states.

For a Loop decision, present its question, evidence and consequence once. Use the current `attempt` and `decision.id` from status with the handoff ID. For native BB permission, use the original interaction in the worker identified by `execution.workerId`, or follow the applicable permission policy.

When BB records **Deny** before a command runs, Loop can treat that operation as settled. It requires the exact approval lifecycle and pending command to match the denied, interrupted completion in the same worker turn. A later start, an exit code, duration, output or missing or conflicting approval evidence defeats that proof. An interrupted command without an exit or exact proof of denial before execution remains a settlement blocker.

The original native permission blocker stays on the attempt. Report it even when the command has settled. Continuing requires the owner's explicit `resume` after the full settlement and normal resume checks pass.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --answer "<owner's answer>" --json
bb openspec-loop stop <handoff-or-run> --json
```

`answer` records the answer immediately. The current attempt stays blocked and Loop can retain later valid reports as evidence. Wait for settlement, then run `resume` to deliver the answer to a fresh attempt. Clearance supplies answers in recorded order and preserves whether a request was routine or needed plan revision. The owning parent can answer routine questions within existing authority. It obtains explicit human direction for material scope or irreversible actions. Loop checks and records the exact parent action. The latest authorized direction governs where it changes the brief or an earlier answer. A material plan revision goes through Revise and independent Review before Apply. Replaying a completion notice leaves the answer for explicit resume.

`stop` accepts the handoff or its current run ID. It saves the stop before requesting cancellation, including during a peer's archive hold. It retains the claim and blocks clearance and successor dispatch. If the full worker inventory is unavailable, an acknowledged child can still be stopped when Loop individually proves its exact active turn or queued first message. Loop can retain late attachment evidence for inspection and cancellation. Read `execution.cancellation` for the exact worker and request outcome.

If Stop wins before dispatch, `execution.state` becomes `cancelled` with no worker ID or dispatch time. Explicit ordinary resume or close still requires all predecessors and processes to settle. If dispatch entered BB and its outcome is uncertain, the attempt stays held for inspection.

If a cancellation is uncertain, run status. When status supplies `execution.cancellation.retry`, the owner can issue that command to retry Stop on the same worker. Loop checks that the original turn is still active and that the preceding request no longer holds the cancellation claim. Panel Stop also blocks normal continuation. An existing archive intent still follows the [closeout path](close-out.md#read-the-native-archive-outcome).

`execution.evidenceGap: "queue-cancellation-unproven"` means Loop needs exact BB evidence for the original queued message. Queue disappearance, a Stop acknowledgement and worker archival can occur without proving what happened to that message. Keep the claim held and inspect the same attempt for exact cancellation or dispatch evidence.

## Resume ordinary work

```text
bb openspec-loop resume <handoff-or-run> --json
```

Run this on the owner's instruction after the current attempt and its predecessors settle. Loop checks the pinned change and saved phase choices. A retired choice or incompatible inherited permission mode can block launch. A proved rejection before spawn leaves a workerless run with its exact diagnostic and predecessor. An eligible resume reserves a fresh run. When dispatch is uncertain, inspect the same run and keep the checkout held.

Ordinary resume can start Verify from an eligible Apply checkpoint, send an answered material revision to Revise, or start a fresh Review with the recorded answers and outstanding findings. The receipt for a closed handoff returns its recorded disposition. An existing archive intent follows [closeout inspection](close-out.md#read-the-native-archive-outcome).

If a reservation expired before dispatch, use ordinary resume for a reservation made by start or advance. For a reservation made by resume, repeat the original form. An ordinary resume that selected Verify still uses ordinary resume. Loop rechecks the reserved inputs and any predecessor after checking the worker selection. It then confirms the owner and pinned environment before claiming dispatch. The inputs may include permitted edits already present when Loop qualified the reservation. A mismatch keeps the same reservation held.

### After an interrupted writer

When Review, Revise or Apply (including repair) ended without an accepted outcome, resume carries forward the interruption and its last trusted inputs. Keep the existing edits and checked tasks available for inspection. For each Revise that ends before a write grant, Loop compares the full workspace fingerprint with the exact accepted Review predecessor of that attempt. Changed or unproved inputs, including planning-only changes, keep the baseline held. An interrupted writer's out-of-scope edits can also require a separate baseline decision.

Read exact owner status and inspect the edits associated with `interruptedBaseline.candidateFingerprint`. Use the current `attempt` and `interruptedBaseline.decisionId`. With explicit human direction to adopt those exact edits, run the adoption command.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --adopt <fingerprint> [--answer <explanation>] --json
```

The optional explanation is recorded as evidence. Loop checks the fingerprint at adoption, ordinary resume and the first clearance of the resumed attempt. The composer list distinguishes a saved adoption awaiting resume or clearance from a pending decision. If the inputs changed before clearance, the decision remains available for inspection and the worker receives no grant. Inspect the new candidate before obtaining fresh authorization. The owner can leave the hold pending or restore the exact trusted inputs and resume once the usual checks pass. Adoption still requires fresh independent Review and Verify.

Fresh Review compares the live plan and partial work against the trusted inputs and write grants. The checker records checked tasks it cannot verify as evidence for Apply. Apply inspects the existing diff and verifies or redoes partial work before relying on it. Independent Verify then checks the result. If another interruption occurs while that work is still untrusted, Loop carries the original trusted inputs forward across resumes.

## Recover a failed Verify

If the attempt is still reserved, inspect `execution.state` and `execution.diagnostic` first. Use `--verify-only` to recover an expired reservation only if its original command used that flag.

For an open, bound handoff with a failed live Verify before archive intent, check the [Verify-only advice](../reference/status.md#verify-only-owner-action) in status.

- `recovery.kind: "verify-only"` supplies the Apply checkpoint and exact command. On explicit owner instruction, use it to require direct entry to Verify.
- `recovery.kind: "blocked"` supplies the reason and any available writer details. Recheck after the reported activity settles. If the checkpoint or owner answers changed, use the applicable decision or ordinary resume path.

```text
bb openspec-loop resume <handoff> --verify-only --json
```

Use strict resume on the open, bound handoff named by the advice. Direct entry requires a settled chain, a current accepted Apply checkpoint linked to its exact Loop call, and a failed Verify worker turn with no later accepted outcome. Loop also checks the pinned workspace and change identity, full snapshot, reviewed plan and main specs, and owner answers. An outstanding decision, revision or Review recheck blocks direct entry. Verify clearance checks the checkpoint again. Verify `iterate` still routes to Apply repair and independent Verify, while an accepted `next` can advance to Archive after the gates pass.

A worker that failed without a verdict can settle while its thread is still unarchived. Loop needs the matching terminal failed call and worker turn, the matching recorded provider-retry decline, and complete command exits with no active work. The failure stays on record. See [Settlement](../concepts.md#settlement) for the full proof.

## Spec

- [Independent plan review](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-plan-review)
- [Independent implementation verification](../../openspec/specs/openspec-change-loop/spec.md#requirement-independent-implementation-verification)
- [Decisions and escalation outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-decisions-and-escalation-outcomes)
- [Owner controls for Loop execution](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-controls-for-loop-execution)
- [OpenSpec skill selection by worker phase](../../openspec/specs/openspec-change-loop/spec.md#requirement-openspec-skill-selection-by-worker-phase)
- [Verification findings across repair rounds](../../openspec/specs/openspec-change-loop/spec.md#requirement-verification-findings-across-repair-rounds)
- [Direct Verify from saved Apply evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-direct-verify-from-saved-apply-evidence)
- [Verify-only owner action after a failed Verify](../../openspec/specs/openspec-change-loop/spec.md#requirement-verify-only-owner-action-after-a-failed-verify)
