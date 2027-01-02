# Review, repair and resume

Run owner commands in the [owning parent](../concepts.md#terms). Start with `bb openspec-loop status <handoff> --json` and use the exact Loop run ID from the parent completion notice for `advance`.

| What you see | Next action |
| --- | --- |
| BB reports a phase completed | Run `bb openspec-loop advance <completed-run-id> --json`. Use the same ID if the notice repeats. |
| Status shows `settling` | On a completion notice, wait briefly and retry the same `advance` within the settlement window. |
| Status shows a `settlement` blocker | Report the blocker and held checkout. Recheck after the reported work or evidence is settled. |
| A decision is pending or answered | [Check decision authority](#answer-a-decision-or-stop-a-run), then [resume with all governing decisions](#resume-with-all-governing-decisions). |
| A native request is pending | Use the [original BB interaction](#native-interactions-and-stop). |
| The owner wants to halt work | Use [Stop](#native-interactions-and-stop) to request cancellation and retain the checkout claim. |
| A phase failed or the owner wants to restart stopped work | Check for [undelivered decisions](#recover-a-lost-reply-or-launch) before [ordinary resume](#resume-ordinary-work) or [Verify-only recovery](#recover-a-failed-verify). |
| An archive intent exists or the owner wants to release the checkout | Follow [Close out a handoff](close-out.md). |

## Review and repair

Review independently checks the plan against the agreed criteria and canonical requirements. It flags tasks that would make Apply edit reviewed planning content beyond a checkbox, or require Archive before Verify can pass. Verify independently checks the implementation and acceptance criteria.

On a prepared handoff, Review and Revise receive the original brief at successful clearance, including on fresh attempts after a restart. Review checks for agreed criteria missing from the plan. Revise addresses located findings and keeps unaffected criteria in scope. Both cite the affected artifact path and section and paraphrase applicable scope in their results, decision requests and diagnostics.

Each phase has its own Loop run. On a delegated transition or `advance`, Loop checks the exact worker completion, the current saved acceptance, settlement and the accepted inputs, and uses the [phase transition table](../reference/phases.md#three-destination-outcome). Review `iterate` sends findings to Revise and fresh Review. Verify `iterate` sends findings to Apply repair and fresh Verify. An implementation-only repair retains the applicable plan review and invalidates affected implementation, verification and archive proof. If Verify also needs a plan correction or more authority, it escalates with **all** established findings as soon as its commands settle. It skips remaining expensive checks on that candidate. Findings and linked repairs survive a revision until the relevant independent checker clears them. Clean Review cannot clear Verify findings.

Read `acceptedRounds`, `progress` and `stopReason`. Each checker stops on another `iterate` after repair on unchanged inputs or on its eighth finding round. An eligible clean judgment can pass on unchanged inputs. Escalations do not count as iterates. Ordinary and Verify-only recovery, answers, reload and revisions preserve outstanding checker progress. Only on explicit owner direction to restart a checker stopped for `checker-progress`, run `bb openspec-loop resume <stopped-run> --json` with that exact run ID. This resets only that checker's budget and retains the findings.

If that exact restart discovers plan or canonical drift, Loop records the restart request with the drift decision. Get the human answer, then use the scoped `revise` command below for the same run and matching inputs. The budget resets when Loop reserves that revision.

## Iteration and escalation

An unblocked fresh completion can trigger one authorized transition. If progress pauses, only a qualified parent advance or explicit resume can carry the existing grant into its exact successor. Recording an answer never launches work. Stop and cancellation revoke delegation, so later recovery remains parent-driven.

An `escalate`, failed turn or gate refusal brings the run back to the owning parent. Inspect `execution.acceptance`, `stopReason` and `execution.completion` for the exact run. A failed worker can leave an intact acceptance if the reply was lost. Use `execution.completion.providerCause` when Loop can attribute a provider error to the exact failed request and turn. A writer that needs a plan change or new authority escalates before editing the plan. Extra requests and workers receive no clearance. Continuing after a failure requires explicit owner action.

If a worker is still finishing its turn after the run ends, Loop can report `settling` for up to 10 minutes from run completion. Treat it as progress. When the window expires or evidence conflicts, report the specific `settlement` blocker and held checkout. Use the [settlement evidence](../concepts.md#settlement) to identify the relevant run, call, worker, task or process. To inspect reported background work, use `bb thread background-tasks list <worker-id> --json`.

If `advance` reports changed inputs after acceptance, inspect the changes and current holds before requesting a fresh independent check. Preserve all partial work. Loop refuses another return to the same unresolved phase with the same checked inputs, open checker work and operation. It identifies the earlier call even if the wording changed. Loop also limits returns to that unresolved phase to eight across changed inputs. Change approach within authority or stop. Never retry automatically.

## Answer a decision or stop a run

Read [decision history](../reference/status.md#decision-history) in the owning parent. Compare the proposed correction with the approved brief or admitted plan, evidence, criteria and later authorized answers. Use artifact locations and paraphrase scope to keep the prepared brief private. Keep routine decisions in the delivery history without interrupting the human.

- A missing test for agreed reconnect behavior can be a `routine` correction. The parent can authorize a revision.
- A choice between different reconnect behaviors requires human direction. Elevate an unanswered routine request when intent is uncertain, criteria would change, a consequential tradeoff or irreversible action is at stake, or new authority is needed. A `scope` request already requires human direction. Pause dependent work. Present the question once with evidence, alternatives, consequences and a recommendation with reasons. Allow a custom answer. Silence grants nothing.

For an accepted escalation without a question or a stopped native assessment before Archive intent, the parent can open a question against the exact completed call. Use `--plan-revision` to propose correcting artifacts. To elevate an existing question, use the second form alone. The original request and worker verdict stay intact. An owner Stop after completion still allows the parent to open or elevate that question. Answering it leaves the Stop in force.

```text
bb openspec-loop question <run> <attempt> --kind routine|scope --question <text> --evidence <text> --consequence <text> [--plan-revision] --json
bb openspec-loop question <run> <attempt> --elevate <decision> --json
```

For a human choice the owning parent uses `openspec_loop_decision` with the four saved identifiers (`handoff`, `run`, `attempt`, `decision`), distinct `options` containing an ID, label and consequence, the recommended ID and a rationale. The question appears in the [composer](follow-progress.md#answer-in-the-composer). End the turn when BB detaches the tool. A later result can reach an active turn or start a new one. It is separate from the phase completion notice.

Check exact status against the original request. If the response is ambiguous, ask a focused follow-up using the same tool with the latest `receipt`, a `clarification` and revised alternatives. Otherwise use the receipt to record how the response affects the plan. Loop retains the original words separately.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --receipt <id> --interpretation <text> --json
```

After a lost result, use an existing saved receipt even if BB no longer shows the form. If none exists, inspect the last opening. Reuse a pending form. Wait if the outcome is uncertain. After a confirmed interruption, an explicit new request uses the four identifiers and `reopen` with the last opening ID. Keep the decision open on cancellation. Never retry automatically.

For a routine decision or explicit human direction in the owning conversation when rendering is unavailable, record the exact answer directly. Include `--opening <id>` after a prior ended opening and `--interpretation <text>` to explain a human answer. A direct answer cannot supersede a form response.

If a clarification form ended without receiving a response, record the explicit human reply with its opening ID and an interpretation. If the last opening already has a response and a new form is unavailable, first ask a distinct follow-up in the owning conversation. Only after the person answers, use `--source human --opening <id> --clarification <question> --answer <text> --interpretation <text>`. This preserves both responses. Neither route clears Stop or lets the interrupted worker continue. Use `parent` for the parent's routine judgment and `human` for direction the person supplied. Loop relies on the parent for attribution. The latest authorized answer governs the criterion it amends. The current attempt stays blocked even if the answer arrives before settlement.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --source parent|human --answer <text> --json
```

## Resume with all governing decisions

After settlement, read `bb openspec-loop status <handoff> --json` again. Match the current completed `runId` and `attempt`. Include each `governingDecisions` ID exactly once and select one operation after interpreting the answers. Omitted, duplicate, extra, stale or unanswered decisions cannot authorize work. Advance, bare resume and Verify-only cannot consume these answers.

```text
bb openspec-loop resume <run> --attempt <attempt> --decision <id> [--decision <id> ...] --operation continue|revise [--after-stop] --json
```

**Use `continue` for intact terms and prerequisites**, including a declined proposal. Loop requires a new eligible call on the same handoff.

| Source | Required work |
| --- | --- |
| Review or Revise | Fresh independent Review or a fresh Revise for the pending correction, respectively. |
| Apply or Repair | Valid independent Review, unchanged reviewed meaning and canonical specs, and accounted partial edits. First implementation also requires the full reviewed inputs. |
| Verify | Fresh independent Verify on matching accepted Apply inputs. This is separate from failed-Verify recovery. |
| Archive before intent | Applicable clean Verify and renewed native assessment before fresh Archive. See [closeout](close-out.md). |

**Use `revise` for a plan correction**, including a changed criterion. Only Revise changes plan meaning. Earlier dependent proof, including direct Verify and any archive assessment, loses authority. Fresh independent Review checks the revised plan with current native prerequisites. Apply inspects the existing patch and revisits affected completed work even when every task is checked. Fresh independent Verify checks the resulting candidate. The parent cannot select a target phase.

If Loop observes drift in reviewed meaning or relevant canonical specs after implementation starts, it can record a separate human decision before or after a routine answer. The first resume that discovers it stops without consuming either answer. Inspect both records, obtain human direction for the observed fingerprint and answer each pending question. Even restoring files cannot erase the decision. For example, with exactly those two IDs use the following form on matching inputs.

```text
bb openspec-loop resume <run> --attempt <attempt> --decision <routine-id> --decision <drift-id> --operation revise --json
```

Loop consumes all answers with one successor reservation. At first eligible clearance the worker receives the answers in saved answer order regardless of flag order. A changed fingerprint, unsettled predecessor, permission blocker, quarantine or conflicting call evidence can still prevent progress. Follow any separate [interrupted baseline hold](#after-an-interrupted-writer).

### Recover a lost reply or launch

Inspect the exact source run and current handoff after a lost reply. Check the saved answer, operation, reservation and delivery links. Never resend a recorded answer or assume a missing worker means no dispatch.

- If answers remain `reserved`, target the **current successor's run and attempt** with the same decision IDs and operation. An expired reservation proved never sent can launch once under its original ID.
- If Loop first sees changed meaning or canonical specs after reservation, it records a separate human decision and holds the original reservation. Restoring inputs or adding an answer cannot change the reserved decision set. Keep the checkout held and report the mismatch. A fingerprint change alone still requires restoring the reserved inputs.
- A terminal rejection proved workerless, cancellation before dispatch or eligible interruption before clearance needs a fresh reservation after settlement. Keep the original diagnostic, obligations and ancestry. Apply all interruption checks. An uncertain dispatch stays held for inspection.
- For an explicit owner-directed decision restart when `ownerStopped` is true, add `--after-stop` to the exact scoped command. Omit it otherwise, including after panel cancellation alone. A permission answer or restart cannot waive settlement.

## Native interactions and Stop

A missing result, uncertain launch, settlement issue or Stop cannot supply a decision. For native questions or permissions use the original BB interaction in the worker identified by `execution.workerId` or follow the applicable policy.

When BB records **Deny** before a command runs, Loop can treat that operation as settled. It requires the exact approval lifecycle and pending command to match the denied, interrupted completion in the same worker turn. A later start, an exit code, duration, output or missing or conflicting approval evidence defeats that proof. An interrupted command without an exit or exact proof of denial before execution remains a settlement blocker.

Loop keeps a denial on its original call even when another inspection sees a clean turn. Report the native permission blocker even when the command has settled. Continuing requires the owner's explicit `resume` after the full settlement and normal resume checks pass.

Apply can also leave a separate human decision for observed drift. Restoring earlier inputs does not dismiss that decision, and answering it cannot settle a permission request.

```text
bb openspec-loop stop <handoff-or-run> --json
```

`stop` accepts the handoff or its current run ID. It saves the stop before requesting cancellation, including during a peer's archive hold. It retains the claim and blocks clearance and successor dispatch. If the full worker inventory is unavailable, an acknowledged child can still be stopped when Loop individually proves its exact active turn or queued first message. Loop can retain late attachment evidence for inspection and cancellation. Read `execution.cancellation` for the exact worker and request outcome.

If Stop wins before dispatch, `execution.state` becomes `cancelled` with no worker ID or dispatch time. Any eligible resume or close still requires all predecessors and processes to settle. If dispatch entered BB and its outcome is uncertain, the attempt stays held for inspection.

If a cancellation is uncertain, run status. When status supplies `execution.cancellation.retry`, the owner can issue that command to retry Stop on the same worker. Loop checks that the original turn is still active and that the preceding request no longer holds the cancellation claim. Panel Stop also blocks normal continuation. An existing archive intent still follows the [closeout path](close-out.md#read-the-native-archive-outcome).

`execution.evidenceGap: "queue-cancellation-unproven"` means Loop needs exact BB evidence for the original queued message. Queue disappearance, a Stop acknowledgement and worker archival can occur without proving what happened to that message. Keep the claim held and inspect the same attempt for exact cancellation or dispatch evidence.

## Resume ordinary work

```text
bb openspec-loop resume <handoff-or-run> --json
```

Run this on the owner's instruction after the current attempt and its predecessors settle. Loop checks the pinned change and saved phase choices. A retired choice or incompatible inherited permission mode can block launch. A proved rejection before spawn leaves a workerless run with its exact diagnostic and predecessor. An eligible resume reserves a fresh run. When dispatch is uncertain, inspect the same run and keep the checkout held.

Use ordinary resume only when no governing decisions await delivery. It can start Verify from an eligible Apply checkpoint, return to a pending correction or start fresh Review with earlier answers and outstanding findings. The receipt for a closed handoff returns its recorded disposition. An existing archive intent follows [closeout inspection](close-out.md#read-the-native-archive-outcome).

If a reservation expired before dispatch, use ordinary resume for a reservation made by start or advance. For a reservation made by resume, use the original form with the reserved run and its current attempt where required. An ordinary resume that selected Verify still uses ordinary resume. Loop rechecks the reserved inputs and any predecessor after checking the worker selection. It then confirms the owner and pinned environment before claiming dispatch. The inputs may include permitted edits already present when Loop qualified the reservation. A mismatch keeps the same reservation held.

### After a BB restart interrupted a worker

Loop notifies the owning parent once when a restart ends a worker's turn. Read `completion.restart` on the exact run. Without it, treat the interruption as unattributed: delegation is revoked and the same explicit resume applies. With it, check `continuation`. A suspended grant waits for explicit resume. If later evidence contradicts the saved restart, Loop retains the marker, revokes delegation and blocks recovery while the conflict remains. Run `bb openspec-loop status <run> --json` so Loop can retire the inactive worker, then resume that run. If resume reports a blocker, such as an unresolved host-daemon restart continuation, a missing provider-retry decision, a later request, queued work or active work, report the named worker and evidence. Recheck after it settles. Cleanup and a matching interruption reason never authorize progress. After eligible resume, Review is independent of any interrupted edits. Only a grant that remained suspended carries forward and lets a fresh success delegate. See [Settlement](../concepts.md#settlement).

### After an interrupted writer

When Review, Revise or Apply (including repair) ended without an accepted outcome, resume carries forward the interruption and its last trusted inputs. Keep the existing edits and checked tasks available for inspection. If Revise follows a Review finding and ends before a write grant, Loop compares the full workspace fingerprint with that accepted Review. Changed or unproved inputs, including planning-only changes, keep the baseline held. For a decision already delivered to Revise, a settled write grant can account for partial planning edits while implementation and canonical specs still match. Resume the pending correction through Revise and fresh independent Review. An interrupted writer's out-of-scope edits can also require a separate baseline decision.

Read exact owner status and inspect the edits associated with `interruptedBaseline.candidateFingerprint`. Use the current `attempt` and `interruptedBaseline.decisionId`. With explicit human direction to adopt those exact edits, run the adoption command.

```text
bb openspec-loop answer <handoff> <attempt> <decision> --adopt <fingerprint> [--answer <explanation>] --json
```

The optional explanation is recorded as evidence. Loop checks the fingerprint at adoption, resume and the first clearance of the resumed attempt. Adoption never answers a question. Exclude its ID from `--decision` even if other decisions require scoped resume. The composer list distinguishes a saved adoption awaiting resume or clearance from a pending decision. If the inputs changed before clearance, the decision remains available for inspection and the worker receives no grant. Inspect the new candidate before obtaining fresh authorization. The owner can leave the hold pending or restore the exact trusted inputs and resume once the usual checks pass. Adoption still requires fresh independent Review and Verify.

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
