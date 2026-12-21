# Phases and verdicts

Read this when you need to know what a Workflows worker is assigned or how its result is evaluated.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Review | Independently read the full plan and applicable canonical requirements and scenarios. Use the clearance assessment for strict validation and isolated native archive, and run any additional agreed checks. | |
| Revise | Repair located planning findings and preserve unaffected requirements and scenarios. Prefer an alternative that keeps the approved plan's named acceptance criteria. For an observed plan edit, keep, rewrite or undo it and say which. A new Review rechecks the full plan. | `openspec-update-change` |
| Apply | Implement the reviewed tasks and repair outstanding findings, even when every task is checked. Preserve reviewed artifacts and task wording. Only existing checkbox completions may change. A needed plan revision goes in a blocked result before any plan edit, for Loop to route. | `openspec-apply-change` |
| Verify | Independently check all tasks, agreed acceptance criteria, implementation and any prior findings. Run all agreed final checks on the final candidate, even if an earlier worker ran them, and report them in `checks`. | `openspec-verify-change` |
| Archive | Follow the cleared next action. Run the packaged native helper in the foreground when instructed, then observe, or observe directly when instructed. | Packaged `openspec-loop` helper |

The owning parent prepares missing plan artifacts before submission. The first stock phase for an admitted plan is independent Review. A clean Review leads to Apply, then Verify, then Archive. Review findings lead to Revise and a new Review. Verify findings in the ordinary loop lead to Apply repair and a new Verify. A direct Verify recovery enters the same repair round as ordinary Verify: findings go to Apply repair and a fresh independent Verify within the same limits, and only a clean result advances to Archive. Archive reconciliation starts with Archive.

Stock Workflows dispatches each live call with its phase’s frozen provider, model and reasoning preference. Repair uses Apply’s preference and skill. Inspect uses Archive’s preference. Loop freezes these choices only when stock BB accepts them explicitly in the pinned environment. If BB cannot verify an inherited reasoning level, retry when BB can verify it or choose a supported override for each affected phase. BB history records the resolved worker preference. Provider-side effort requires evidence from the provider.

Skill-backed phases resolve the exact installed source for their selected provider at start. After clearance the worker calls `openspec_loop_phase` with `action: opened` and supplies nothing. Loop reads the installed source at that moment, checks its path and digest against the pin and returns the checked content as `skill.content`. A missing, unreadable or changed installation is refused, which blocks the phase before any edit. A worker digest is never requested, because it cannot prove reading.

## Accepted evidence

Loop keeps the latest accepted result of each phase on the handoff across all attempts and gives that record to every later worker at begin clearance as `accepted`, not in the prompt. Each entry names its phase, attempt and call. At clearance, Loop marks whether the planning and full fingerprints it was accepted on still match the current inputs. Review and Revise are told that results kept only in the Accepted evidence record are not missing evidence. Verify reruns the agreed final checks on the final candidate.

## Automatic steps

- **Failed call.** A failed or refused Review, Revise, Apply, Repair or Verify call gets one fresh worker with the same assignment and the stock error. Under a pinned recovery policy, a failure that names a temporary transport signal (`ENOTFOUND`, `EAI_AGAIN`, `ECONNRESET` or `ECONNREFUSED`) is deferred instead: no fresh worker starts, the attempt stops, and the owner resumes ordinarily. Loop records the deferral as a progress step, with the stop and the resume as for any stopped attempt. Authentication refusals, `ETIMEDOUT` and other timeouts, and structured-output failures keep the single retry. Loop pins the policy on new deliveries only. Archive and Inspect calls are not retried.
- **First block.** A blocked Apply, Repair or Verify result gets one fresh worker with the blocked report, unless a decision or drift is pending or it requests a plan revision. Loop records no decision for that first block. If the retry blocks, Loop records the retry's requested decision, else the first block's, with both reports as evidence. If the retry fails in stock, Loop records the first block's decision, if any, with its report and the stock error. Loop reads retries from stock history and never trusts what the worker says it retries.
- **Results wait for background work.** Review, Revise, Apply, Repair and Verify workers never end a turn before submitting their result. They split a command that cannot finish within the foreground limit, or wait for it inside the call, and stop a command they cannot wait for before reporting blocked. If the worker's thread still has live background tasks when it submits a phase `result`, Loop refuses it with a correction naming each task. It records no verdict, retry or decision, and the worker submits again in the same call. If BB cannot list the tasks, Loop accepts the result and settlement still checks them.
- **Settlement.** Loop clears a retry only after it proves the earlier worker settled. Clearance is pending while the earlier worker settles and denied 10 minutes after the failed call ended, or after Loop accepted the blocked verdict.
- **Record.** Each step appears in [status](status.md#automatic-steps).

## Plan revisions and scope

A plan revision comes from an Apply or Repair block that proposes one, or from planning content or relevant main specs that differ from the reviewed plan, whoever changed them. Loop routes it through Revise and a fresh independent Review without recording an owner decision, up to two automatic revisions per handoff. Each appears in [status](status.md#automatic-steps) as `plan-revision`.

- **Accepted revision.** Loop saves the revision, with no simulated answer, before returning the Apply or Repair verdict, and the same run continues through Revise and independent Review before Apply revisits completed tasks. Verify and native Archive follow. Review also receives the originally approved plan files as `approved`, so a criterion removed from the live plan stays visible.
- **Recovery.** When the run ended at the accepted revision, because the worker lost its stock response or Repair asked during direct Verify, the parent advances the completed run once after settlement and one successor enters at Revise with the revision as its finding. Checker progress and the revision limit carry over. An explicit owner stop requires owner-directed resume. Drift found at resume still enters through Revise.
- **Past the limit.** With no automatic revisions left, Loop records an owner decision that lists the earlier automatic revisions.

A Review that follows a plan revision must set `scope` to `within-scope` or `beyond-scope` and give `scopeReason`. A verdict without them is invalid and the reviewer can correct it. Review measures the revision against the approved proposal (Why and What Changes, plus acceptance criteria named in the design or tasks) and the recorded owner answers. Owner constraints count only where the approved plan or a recorded owner answer states them. A revision is beyond-scope when it changes a named acceptance criterion, adds or drops a requirement the proposal covers, widens the write scope, or contradicts a recorded owner answer. When unsure, Review reports beyond-scope.

A beyond-scope verdict on an automatic revision does not record the revision as reviewed. Loop records an owner decision under a new ID that quotes `scopeReason`, and the attempt stops. After recording the answer, the parent uses `resume` to send it through Revise and a fresh Review. If Review clears that same revision under the answer, Loop retains the reason without asking twice. New authority still requires a human decision.

## Planning and live-check rules

Review reports as findings any tracked task that requires Apply to edit planning artifacts beyond marking its checkbox, and any tracked task whose acceptance needs the change archived first. Revise plans within the same rules. Apply, Repair and Verify do not install into or change the owner's running applications, installed plugins or user configuration. They run live checks on an isolated instance they start and stop themselves, or report blocked naming the check.

## Results

A phase verdict contains `kind`, `findings`, `checks` and `evidence`. Review also reports `scope` and `scopeReason` as described above, and Loop sets `reroute` on an accepted blocked Apply or Repair verdict for an automatic revision when the run can enter Revise. Evidence must be nonblank. Checks are strings. Each finding has nonblank `location`, `evidence` and `expected` strings.

| Kind | Meaning |
| --- | --- |
| `done` | A writer completed the assignment with zero findings. |
| `clean` | An independent checker accepted the candidate with zero findings. The `checks` strings are notes that Loop does not read. |
| `findings` | An independent checker identified one or more actionable issues. |
| `blocked` | The worker cannot proceed and reports the reason. |

The Archive assignment uses the same fields with kinds `awaiting-writer-settlement` and `blocked`. The worker passes back Loop's observation verdict. If the helper fails, it reports the diagnostic and available exit code or signal in a blocked result, or returns the exact stock execution error. The owning parent checks Loop status for closeout.

### Result transport

Loop saves each verdict once. Review, Revise, Apply (including Repair) and Verify use the same receipt format across all runs. The worker submits its complete verdict to Loop and passes back only the returned `workflowResult`: a single opaque `{ receipt }`. The receipt is `loop-rc-v2:`, the verdict kind, the routing flags Loop recorded (`t` retry, `r` revise, `s` stop) and a SHA-256 digest of the handoff, attempt, run, call, worker, phase, checked workspace fingerprint, complete saved verdict and that route. The script decodes the kind and flags from the receipt for routing alone, which grants no authority, and never compares or copies findings, checks or evidence. Archive keeps its own `awaiting-writer-settlement` or `blocked` result.

A worker denied clearance submits `{ receipt: "unrecorded" }` and does not copy the refusal. Loop records the exact error itself for the live worker of the current call, one record per call, cleared by the next successful clearance, and status reports it as `beginRefusal`; the record confers no clearance, grant or verdict. That result grants nothing: the run ends and no successor is cleared. Before it clears a successor, Loop looks up the saved acceptance for the immediately preceding call and requires the stock result to equal the receipt it would have issued, field for field, including the call and worker identity. A missing, altered, extra, replayed or substituted receipt, a copied verdict (even one identical to the record), a forged retry or correction and a refused clearance followed by a new attempt are all refused with `Stock result differs from the independently recorded phase evidence`. A repeated checker call has no correction path in a receipt run. A worker can fail after a refusal without returning it, so a replacement's clearance request still checks the receipt of the call before the failed one (the step's actual predecessor), including after a reload. A failed call proves nothing, and a first call has no predecessor. A history that lost the accepted predecessor never counts as a first call: once the attempt has an accepted result, a missing predecessor call or result at either live read refuses clearance, and Loop prepares the clearance response from the final read before it records anything, so a refusal leaves the handoff, clearance, automatic steps and writer grants unchanged. A result Loop already accepted before its return was lost keeps its ordinary retry. A direct Verify replacement repeats the complete entry checkpoint, including the prior Apply receipt, until Loop grants the first Verify clearance of that attempt. Later Verify retries, repairs and re-verification use the ordinary checks.

Begin clearance returns the original evidence from Loop's records: `accepted` (the latest accepted verdicts with their calls and fingerprints), `rechecks` (the outstanding checker findings with repair history) and `answers` (the recorded owner answers), beside the existing `evidence` view. They survive reload, retry, automatic revision and direct Verify, and are what a worker and Archive's independent Verify rely on. Stock results stay raw transport and are never accepted evidence.

Review and Verify each have an eight-round limit in the ordinary loop. Progress is judged on Loop's checked workspace fingerprint, never on wording: a checker that reports findings again on the workspace it checked last time, after a repair was accepted, receives `stop: true` and the run stops before another writer or Archive with the findings preserved. A changed fingerprint continues within the round limit, and a clean verdict clears the checker's progress. An ordinary resume starts new rounds and a direct Verify or advance continues them. See [workflow source](../../src/workflow.ts) and [phase skills](../../src/phase-skills.ts) for the assignment contracts.

## Spec

- [Automatic retry of a failed worker call](../../openspec/specs/openspec-change-loop/spec.md#requirement-automatic-retry-of-a-failed-worker-call)
- [One fresh retry before a block reaches the owner](../../openspec/specs/openspec-change-loop/spec.md#requirement-one-fresh-retry-before-a-block-reaches-the-owner)
- [Workers report only after their own commands exit](../../openspec/specs/openspec-change-loop/spec.md#requirement-workers-report-only-after-their-own-commands-exit)
- [Phase results wait for the worker's background work](../../openspec/specs/openspec-change-loop/spec.md#requirement-phase-results-wait-for-the-workers-background-work)
- [Isolated live checks](../../openspec/specs/openspec-change-loop/spec.md#requirement-isolated-live-checks)
- [Accepted evidence across steps and attempts](../../openspec/specs/openspec-change-loop/spec.md#requirement-accepted-evidence-across-steps-and-attempts)
- [Review checks the plan against phase rules](../../openspec/specs/openspec-change-loop/spec.md#requirement-review-checks-the-plan-against-phase-rules)
- [Automatic plan revision within the approved scope](../../openspec/specs/openspec-change-loop/spec.md#requirement-automatic-plan-revision-within-the-approved-scope)
- [Review classifies plan revisions against the approved scope](../../openspec/specs/openspec-change-loop/spec.md#requirement-review-classifies-plan-revisions-against-the-approved-scope)
