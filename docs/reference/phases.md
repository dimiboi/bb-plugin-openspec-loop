# Phases and outcomes

Each Loop run has one phase. The worker calls `openspec_loop_phase` with `action: "begin"` and the assigned handoff, attempt and phase before accessing the change. Launch carries instructions and identifiers. Wait read-only while attachment is pending. On a refused begin, stop without phase work or a result. Successful clearance supplies the pinned workspace, selected skills, ordered answers and prior evidence. Phase selections stay frozen across revisits. Revise, Apply and Verify then call `opened` and use the verified installed skill content before starting phase work. If opening fails, escalate before editing.

Clearance includes the latest accepted outcome per phase and bounded recent context plus required references. Resolve references in `accepted` by `acceptanceId` when present, otherwise by `call`. Check whether the inputs still match. Follow `rechecks` for open findings and linked repairs, including older calls. Read the human response and the parent's separate interpretation together. For composer exchanges, `responses` preserves prior replies in order. A direct clarification can also identify the latest `opening`. Preserve unaffected criteria and escalate ambiguity to the parent before acting. Only the owning parent can present a Loop decision. Keep private answers out of launch instructions and public diagnostics. Answers retain the requested operation, required authority, answering source, chosen operation and exact source references. `fromRequest` identifies a worker request, `fromBlocker` a saved blocker and `finding` drift observed outside an acceptance.

For a promoted preparation, successful Review and Revise `begin` responses include `brief` with the exact original wording. The admitted plan snapshot and ordered owner answers occupy separate fields. The latest authorized direction governs any criterion it amends, and unaffected criteria still apply. Direct named starts use the admitted plan and applicable canonical requirements, with any recorded answers.

Review and Revise cite the affected artifact path and section and paraphrase applicable scope. Workers omit the original text and verbatim excerpts from results, decision requests and their evidence, and diagnostics. Loop validates the result structure and preserves the worker's submitted text in accepted evidence.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Review | Independently check the full plan, applicable canonical requirements and scenarios, and agreement among the planning artifacts. Use the clearance assessment for strict validation and isolated native archive. Check any agreed criteria the assessment leaves open. Send back tasks that require Apply to edit reviewed plan content or require archive first. | Built-in Review instructions |
| Revise | Make the authorized correction and repair located plan findings. Preserve implementation, canonical specs and unaffected requirements and scenarios. Escalate if the repair needs new authority or an owner decision. | `openspec-update-change` |
| Apply | Inspect the existing patch, revisit affected completed tasks under the reviewed plan and repair outstanding findings even when every task is checked. The only allowed plan edit is completing an existing task checkbox. Record implementation and test evidence in the result. Escalate before editing the plan if it needs revision. | `openspec-apply-change` |
| Verify | Independently check the implementation against every task, acceptance criterion and prior finding. Before accepting, run every agreed final check on the final candidate and record the results in `checks`. For a failing check, report the actionable failures it already established. | `openspec-verify-change` |
| Archive | Follow the `nextAction` from clearance. Loop confirms the archive after disk observation and writer settlement. | Packaged `openspec-loop` helper |

## Three-destination outcome

Non-Archive workers submit `action: "result"` through `openspec_loop_phase` with a `result` object. It requires a `destination` and a nonblank `reason`. The optional arrays `findings` and `checks` default to empty. Each finding has nonblank `location`, `evidence` and `expected` strings. Each check is a string. Loop routes on `destination` and preserves the payload for the next worker or parent.

| Current phase | `next` | `iterate` | `escalate` |
| --- | --- | --- | --- |
| Review | Apply | Revise, then fresh Review | End run for the parent |
| Revise | Review | Invalid | End run for the parent |
| Apply | Verify | Invalid | End run for the parent |
| Verify | Archive | Apply repair, then fresh Verify | End run for the parent |
| Archive | Invalid. Successful closeout uses disk evidence. | Invalid | End run for the parent |

Use zero findings with `next` and at least one with `iterate`. An `escalate` may include a sibling `decision` object with `kind`, `question`, `evidence`, `consequence` and the boolean `planRevision`. Both `routine` and `scope` may propose an artifact correction (`planRevision: true`) or clarification (`false`). A missing test for agreed reconnect behavior can be routine. Choosing a different behavior requires scope authority. Native `permission` requires `false` and stays with BB. It opens no Loop decision. An escalation may also report pending `processes` as `{ pid, label? }` entries for settlement checks.

Verify uses `iterate` only for repairs within the reviewed plan and current authority. A plan flaw or missing authority takes precedence even alongside a reproduced defect or an unmet requirement despite passing tests. Use `escalate` with the issue and needed decision. In either case submit every established finding together with location, evidence and expected correction promptly after commands settle. Skip remaining expensive checks on that candidate. Escalate an unmet test prerequisite that prevents a verdict, identifying the affected checks.

For example, Verify can submit this `result` object for a failing acceptance test that Apply can fix under the reviewed plan.

```json
{
  "destination": "iterate",
  "reason": "Search omits exact matches.",
  "findings": [{
    "location": "src/search.ts",
    "evidence": "The exact-match test returned no rows for an existing title.",
    "expected": "Return the matching title when the full query matches it."
  }],
  "checks": ["The exact-match test failed. The empty-query test passed."]
}
```

Apply, Repair and Verify check the project's runtime pin, child runtime and dependencies first. Prefer a relevant focused reproduction before an expensive matrix. Repair traces the rule to its source, checks direct callers and verifies the failure and normal success paths. Use isolated live instances and stop them. Run commands in the foreground and wait for them before reporting. Split long commands or stop and escalate if they cannot finish in the call. If Loop returns a validation correction before acceptance, address it and resubmit in the same worker call. The first accepted result is authoritative for that call. Repeating it preserves the checker round, findings and stop. A changed submission cannot replace the accepted judgment.

## Code-owned gates

- Loop checks the caller against the bound run, call, worker and phase. Clearance, result intake and native authorization require a unique live original request, start and acceptance. An unexplained extra start or accepted input blocks authority even when its request event is missing. A concurrent status read can record the dispatch start. Clearance independently proves the request ID, turn ID and start time and requires them to agree. Complete project inventory and predecessor settlement still apply at clearance. The saved begin refusal identifies the worker and any known run or call.
- Review and Verify must leave their checked snapshots unchanged. Loop checks the accepted fingerprints again before a successor can use them.
- To advance from Review to Apply, native strict validation and the isolated archive assessment must pass. If the assessment finds plan defects, a Review `iterate` can route to Revise. If Loop cannot reassess the plan, the run stops.
- An authorized revision goes through Revise, independent Review with fresh native assessment, Apply and independent Verify. Changes to reviewed meaning or relevant canonical specs observed outside that authority after implementation begins require a separate human decision. A pending decision or native permission blocks continuation.
- A checker `iterate` stops if repair left the checked fingerprint unchanged or the checker reached eight rounds. Escalations do not count as iterates. Each independent checker retains its own findings and repair history through revisions and resumes until an eligible clean result clears that work.
- Loop checks claims, archive holds and settlement before release. Ordinary resume requires settlement. An eligible Verify-only resume checks the saved Apply checkpoint both at resume and at Verify clearance.

## Results and transport

The owning parent runs `bb openspec-loop advance <completed-run-id> --json` on each completion notice. Loop matches the exact run, attempt, phase, call and worker to the current saved acceptance, then applies the table. Each assignment goes to one worker. The worker submits its typed result directly to Loop and finishes its turn. BB events establish execution completion. Loop's saved acceptance drives transitions. If a call ends without a usable acceptance, or a blocker or escalation prevents advance, the owning parent decides how to proceed. Under `--continue-phases`, one fresh successful completion may trigger the same checks and launch one unblocked successor. A failed turn with a saved acceptance requires parent handling. The grant ends at Archive dispatch and cannot authorize the native helper, reconcile intent or release claims. [Decision resume](../guides/review-repair-resume.md#resume-with-all-governing-decisions) selects an operation. Loop derives the eligible phase from its prerequisites. A reason naming a phase has no routing effect.

## Archive actions

- For `run-helper`, use Node to run the installed skill's sibling `archive.mjs` once in the foreground with `nextAction.handoff` and `nextAction.attempt`, in that order. On success, end the call. On failure, return `escalate` with the exact available diagnostic and exit code or signal in `reason`, then end the call.
- For `end-call`, end the turn immediately. The existing archive intent governs closeout.

After settlement, the owning parent checks `status` or runs `advance` to observe the disk and determine closeout. Only that proof can confirm a successful archive. See the [Loop skill](../../skills/openspec-loop/SKILL.md) for the helper procedure.

## Removed automatic behavior

Loop leaves failed calls, blocked runs and escalations for [explicit action by the parent](../guides/review-repair-resume.md). It does not schedule retries, reroute revisions, accept missing exit evidence or reconcile open handoffs in the background.

## Spec

- [Three-destination phase outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-three-destination-phase-outcomes)
- [Parent-authorized phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-authorized-phase-transitions)
- [Typed process and permission evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-typed-process-and-permission-evidence)
- [Structured BB failure evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-structured-bb-failure-evidence)
- [OpenSpec-owned plan and archive evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-openspec-owned-plan-and-archive-evidence)
- [Decisions and escalation outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-decisions-and-escalation-outcomes)
- [Owner controls for Loop execution](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-controls-for-loop-execution)
- [Verify-only owner action after a failed Verify](../../openspec/specs/openspec-change-loop/spec.md#requirement-verify-only-owner-action-after-a-failed-verify)
- [Parent completion and advance](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-completion-and-advance)
- [Open handoff closeout card](../../openspec/specs/openspec-change-loop/spec.md#requirement-open-handoff-closeout-card)
- [Pinned planning and implementation locations](../../openspec/specs/openspec-change-loop/spec.md#requirement-pinned-planning-and-implementation-locations)
- [Direct Verify from saved Apply evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-direct-verify-from-saved-apply-evidence)
- [Accepted evidence across phase runs](../../openspec/specs/openspec-change-loop/spec.md#requirement-accepted-evidence-across-phase-runs)
- [Workers report only after their own commands exit](../../openspec/specs/openspec-change-loop/spec.md#requirement-workers-report-only-after-their-own-commands-exit)
- [Phase results wait for the worker's background work](../../openspec/specs/openspec-change-loop/spec.md#requirement-phase-results-wait-for-the-workers-background-work)
- [Isolated live checks](../../openspec/specs/openspec-change-loop/spec.md#requirement-isolated-live-checks)
- [Review checks the plan against phase rules](../../openspec/specs/openspec-change-loop/spec.md#requirement-review-checks-the-plan-against-phase-rules)
