# Phases and verdicts

Read this when you need to know what a Workflows worker is assigned or how its result is evaluated.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Review | Independently read the full plan and applicable canonical requirements and scenarios. Use the clearance assessment for strict validation and isolated native archive, and run any additional agreed checks. | |
| Revise | Repair located planning findings and preserve unaffected requirements and scenarios. Prefer an alternative that keeps the approved plan's named acceptance criteria. For an observed plan edit, keep, rewrite or undo it and say which. A new Review rechecks the full plan. | `openspec-update-change` |
| Apply | Implement the reviewed tasks and repair outstanding findings, even when every task is checked. Preserve reviewed artifacts and task wording. Only existing checkbox completions may change. A needed plan revision goes in a blocked result before any plan edit, for Loop to route. | `openspec-apply-change` |
| Verify | Independently check all tasks, agreed acceptance criteria, implementation and any prior findings. Run all agreed final checks on the final candidate, even if an earlier worker ran them, and report them in `checks`. | `openspec-verify-change` |
| Archive | Follow the cleared next action. Run the packaged native helper in the foreground when instructed, then observe, or observe directly when instructed. | Packaged `openspec-loop` helper |

The owning parent prepares missing plan artifacts before submission. The first stock phase for an admitted plan is independent Review. A clean Review with its native gates satisfied leads to Apply, then Verify, then Archive. Review findings lead to Revise and a new Review. Verify findings in the ordinary loop lead to Apply repair and a new Verify. A direct Verify recovery enters the same repair round as ordinary Verify: findings go to Apply repair and a fresh independent Verify within the same limits, and only a clean result advances to Archive. Archive reconciliation starts with Archive.

Stock Workflows dispatches each live call with its phase’s frozen provider, model and reasoning preference. Repair uses Apply’s preference and skill. Inspect uses Archive’s preference. Loop freezes these choices only when stock BB accepts them explicitly in the pinned environment. If BB cannot verify an inherited reasoning level, retry when BB can verify it or choose a supported override for each affected phase. BB history records the resolved worker preference. Provider-side effort requires evidence from the provider.

Skill-backed phases resolve the exact installed source for their selected provider at start. After clearance the worker calls `openspec_loop_phase` with `action: opened` and supplies nothing. Loop reads the installed source at that moment, checks its path and digest against the pin and returns the checked content as `skill.content`. A missing, unreadable or changed installation is refused, which blocks the phase before any edit. A worker digest is never requested, because it cannot prove reading.

## Accepted evidence

The bootstrap prompt contains instructions and identifiers. Begin clearance gives each authorized worker the pinned workspace, selected skill and saved results. Review receives the canonical specs and proposed deltas alongside its native assessment. Review and Revise can use results kept in Loop's accepted evidence even when the planning artifacts omit them. Verify reruns the agreed final checks on the final candidate.

## Automatic steps

- **Failed call.** A repeat requires positive machine evidence that the earlier call supplied no information and that the assignment and inputs are unchanged. The current stock contract supplies no such proof, so Loop ends the attempt and keeps the available error. Under a pinned recovery policy, only a transient failure attributable to the initial call's exact failed provider turn enters [delayed recovery](status.md#recovery).
- **First block.** An Apply, Repair or Verify worker can set `retryable: true` only when a fresh worker can try the same assignment under existing authority. A pending decision, a plan revision, drift, or a scope or permission request prevents retry. One eligible block gets one fresh replacement. A later round can have its own replacement. When a replacement stops, Loop keeps both reports, or the first report and the replacement's stock error. The replacement's outstanding question takes priority over the first routine question. An original BB permission interaction or policy takes precedence over either question.
- **Results wait for background work.** Review, Revise, Apply, Repair and Verify workers never end a turn before submitting their result. They split a command that cannot finish within the foreground limit, or wait for it inside the call, and stop a command they cannot wait for before reporting blocked. If the worker's thread still has live background tasks when it submits a phase `result`, Loop refuses it with a correction naming each task. It records no verdict, retry or decision, and the worker submits again in the same call. If BB cannot list the tasks, Loop accepts the result and settlement still checks them.
- **Settlement.** Clearance stays read-only and pending until every worker stock attributes to the earlier call settles, including archived or hidden workers it replaced. At ten minutes from acceptance of the block, missing proof stops the attempt and preserves its holds.
- **Record.** Each step appears in [status](status.md#automatic-steps).

## Plan revisions and scope

A plan revision comes from an Apply or Repair block that proposes one, or from planning content or relevant main specs that differ from the reviewed plan, whoever changed them. Loop routes it through Revise and a fresh independent Review without recording an owner decision, up to two automatic revisions per handoff. Each appears in [status](status.md#automatic-steps) as `plan-revision`.

- **Accepted revision.** Loop saves the revision, with no simulated answer, before returning the Apply or Repair verdict, and the same run continues through Revise and independent Review before Apply revisits completed tasks. Verify and native Archive follow. Review also receives the originally approved plan files as `approved`, so a criterion removed from the live plan stays visible.
- **Recovery.** When the run ended at the accepted revision, because the worker lost its stock response or Repair asked during direct Verify, the parent advances the completed run once after settlement and one successor enters at Revise with the revision as its finding. Checker progress and the revision limit carry over. An explicit owner stop requires owner-directed resume. Drift found at resume still enters through Revise.
- **Past the limit.** With no automatic revisions left, Loop records an owner decision that lists the earlier automatic revisions.

A Review that follows a plan revision must set `scope` to `within-scope` or `beyond-scope` and give `scopeReason`. A verdict without them is invalid and the reviewer can correct it. Review measures the revision against the approved proposal (Why and What Changes, plus acceptance criteria named in the design or tasks) and the recorded owner answers. Owner constraints count only where the approved plan or a recorded owner answer states them. A revision is beyond-scope when it changes a named acceptance criterion, adds or drops a requirement the proposal covers, widens the write scope, or contradicts a recorded owner answer. When unsure, Review reports beyond-scope.

A beyond-scope verdict on an automatic revision does not record the revision as reviewed. Loop records an owner decision under a new ID that quotes `scopeReason`, and the attempt stops. After recording the answer, the parent uses `resume` to send it through Revise and a fresh Review. If Review clears that same revision under the answer, Loop retains the reason without asking twice. New authority still requires a human decision.

## Planning and live-check rules

When a check exposes a defect that prevents acceptance, Verify reports all actionable failures that check already exposed. It submits findings as soon as its commands settle, without searching for more defects or starting the remaining expensive checks. A clean verdict still requires all agreed final checks.

Repair reproduces the failure, traces the decision and checks direct callers that rely on the same rule. It fixes demonstrated related defects together within the approved scope and checks both the failing and normal success paths. This guidance also applies when a resumed run picks up outstanding findings.

Review reports as findings any tracked task that requires Apply to edit planning artifacts beyond marking its checkbox, and any tracked task whose acceptance needs the change archived first. Revise plans within the same rules. Apply, Repair and Verify do not install into or change the owner's running applications, installed plugins or user configuration. They run live checks on an isolated instance they start and stop themselves, or report blocked naming the check.

## Results

A phase verdict contains `kind`, `findings`, `checks` and `evidence`. Review also reports `scope` and `scopeReason` as described above,. Specify `decision.kind` as `routine` for an implementation question within existing authority, `scope` for a plan revision or a request for new authority, or `permission` for a required native BB permission. Only a scope request can set `planRevision: true`. Loop saves the worker verdict verbatim. It records routing, native prerequisite failures and pending decisions beside that verdict. A clean judgment can remain visible while a separate gate prevents the next phase. Evidence must be nonblank. Checks are strings. Each finding has nonblank `location`, `evidence` and `expected` strings.

A later verdict from the same Verify call leaves its pending owner decision in force, including on a replacement call. Loop saves the verdict and stops the run before native closeout assessment. The owner answer takes effect in a fresh bound attempt after settlement.

| Kind | Meaning |
| --- | --- |
| `done` | A writer completed the assignment with zero findings. |
| `clean` | An independent checker accepted the candidate with zero findings. The `checks` strings are notes that Loop does not read. |
| `findings` | An independent checker identified one or more actionable issues. |
| `blocked` | The worker cannot proceed and reports the reason. |

The Archive assignment uses the same fields with kinds `awaiting-writer-settlement` and `blocked`. The worker passes back Loop's observation verdict. If the helper fails, it reports the diagnostic and available exit code or signal in a blocked result, or returns the exact stock execution error. The owning parent checks Loop status for closeout.

### Result transport

Loop saves each verdict once. Review, Revise, Apply (including Repair) and Verify use the same receipt format across all runs. The worker submits its complete verdict to Loop and passes back only the returned `workflowResult`: a single opaque `{ receipt }`. The receipt is `loop-rc-v2:`, the verdict kind, the routing flags Loop recorded (`t` retry, `r` revise, `s` stop) and a SHA-256 digest of the handoff, attempt, run, call, worker, phase, checked workspace fingerprint, complete saved verdict, any recorded blocker or submitted decision request, and the route. The script decodes the kind and flags from the receipt for routing alone, which grants no authority, and never compares or copies findings, checks or evidence. Archive keeps its own `awaiting-writer-settlement` or `blocked` result.

A worker denied clearance submits `{ receipt: "unrecorded" }` and does not copy the refusal. Loop records the exact error itself for the live worker of the current call, one record per call, cleared by the next successful clearance, and status reports it as `beginRefusal`; the record confers no clearance, grant or verdict. That result grants nothing: the run ends and no successor is cleared. Before it clears a successor, Loop looks up the saved acceptance for the immediately preceding call and requires the stock result to equal the receipt it would have issued, field for field, including the call and worker identity. A missing, altered, extra, replayed or substituted receipt, a copied verdict (even one identical to the record), a forged retry or correction and a refused clearance followed by a new attempt are all refused with `Stock result differs from the independently recorded phase evidence`. A repeated checker call has no correction path in a receipt run. A worker can fail after a refusal without returning it, so a replacement's clearance request still checks the receipt of the call before the failed one (the step's actual predecessor), including after a reload. A failed call proves nothing, and a first call has no predecessor. A history that lost the accepted predecessor never counts as a first call: once the attempt has an accepted result, a missing predecessor call or result at either live read refuses clearance, and Loop prepares the clearance response from the final read before it records anything, so a refusal leaves the handoff, clearance, automatic steps and writer grants unchanged. When a reply is lost, the saved result remains evidence. Any continuation still needs its own authority and settlement proof. A direct Verify replacement repeats the complete entry checkpoint, including the prior Apply receipt, until Loop grants the first Verify clearance of that attempt. Later Verify retries, repairs and re-verification use the ordinary checks.

Before granting new Archive clearance after Verify, Loop requires the accepted Verify call, worker and bound receipt on both live stock history reads. If that proof is missing or conflicts, Loop withholds the helper action and records the refusal without granting write authority. A recorded archive intent follows the existing observation and settlement rules.

Begin clearance returns each structured verdict once in `accepted`. Each entry names its phase, attempt and call, and indicates whether its planning and full fingerprints still match the current inputs. Resolve a verdict reference using the entry's `acceptanceId` when present and its `call` otherwise. The `evidence` map identifies the latest verdict for each phase. In `rechecks`, the checker verdict and its repair history also point into `accepted`. Referenced verdicts remain available after they leave the recent history. Archive receives the latest verdict for each phase. Stock relays the bound receipt, and accepted evidence comes from Loop's records.

Workers receive owner answers in recorded order, with their decision IDs, and the current automatic revision separately. An answer, revision or blocker can link to a specific acceptance. `fromRequest` points to its `requested` field, `fromBlocker` to its observed blocker, and `fromReview` to its Review verdict, including any scope classification. If a call submits another valid result, the decision still points to the original acceptance and the later verdict has its own reference. An answer about partial work also identifies the interrupted writer's phase and call in `interruptedWriter`. `firstBlock` and `retryBlock` identify the original and replacement reports. A replacement's stock error is on the linked answer when the replacement failed without an acceptance. Drift detected outside result recording is included as a finding. When an owner decision cites earlier automatic revisions, its `priorRevisions` list points to their evidence in the `priorRevisions` map. Owner status keeps the full decision evidence.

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
