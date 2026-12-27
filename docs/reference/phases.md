# Phases and outcomes

Each Loop run has one phase. The worker calls `openspec_loop_phase` with `action: "begin"` and the assigned handoff, attempt and phase before accessing the change. Clearance identifies the pinned workspace and supplies prior outcomes, owner answers and outstanding findings. Revise, Apply and Verify then call `opened` and use the accepted skill content before starting phase work.

For a promoted preparation, successful Review and Revise `begin` responses include `brief` with the exact original wording. The admitted plan snapshot and ordered owner answers occupy separate fields. The latest authorized direction governs any criterion it amends, and unaffected criteria still apply. Direct named starts use the admitted plan and applicable canonical requirements, with any recorded answers.

Review and Revise cite the affected artifact path and section and paraphrase applicable scope. Workers omit the original text and verbatim excerpts from results, decision requests and their evidence, and diagnostics. Loop validates the result structure and preserves the worker's submitted text in accepted evidence.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Review | Independently check the full plan, applicable canonical requirements and scenarios, and agreement among the planning artifacts. Use the clearance assessment for strict validation and isolated native archive. Check any agreed criteria the assessment leaves open. Send back tasks that require Apply to edit reviewed plan content or require archive first. | Built-in Review instructions |
| Revise | Repair the located planning findings. Preserve unaffected requirements and scenarios. Escalate if the repair needs new authority or an owner decision. | `openspec-update-change` |
| Apply | Implement the reviewed tasks and repair outstanding findings, even when every task is checked. The only allowed plan edit is completing an existing task checkbox. Record implementation and test evidence in the result. Escalate before editing the plan if it needs revision. | `openspec-apply-change` |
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

Use zero findings with `next` and at least one with `iterate`. An `escalate` may include a sibling `decision` object with `kind`, `question`, `evidence`, `consequence` and the boolean `planRevision`. The kinds are `routine`, `scope` and `permission`. Only `scope` can set `planRevision: true`. For `permission`, Loop records the blocker and the owner follows BB's native permission path. An escalation may also report pending `processes` as `{ pid, label? }` entries for settlement checks.

For example, a Verify worker that found a failing acceptance test could submit this `result` object with its assigned handoff, attempt and phase.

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

Run commands in the foreground and wait for them before reporting. If Loop returns a validation correction before acceptance, address it and resubmit in the same worker call. The first accepted result is authoritative for that call. Repeating it preserves the checker round, findings and stop. A changed submission cannot replace the accepted judgment.

## Code-owned gates

- Loop checks the caller against the bound run, call, worker and phase. Clearance, result intake and native authorization require a unique live original request, start and acceptance. An unexplained extra start or accepted input blocks authority even when its request event is missing. A concurrent status read can record the dispatch start. Clearance independently proves the request ID, turn ID and start time and requires them to agree. Complete project inventory and predecessor settlement still apply at clearance. The saved begin refusal identifies the worker and any known run or call.
- Review and Verify must leave their checked snapshots unchanged. Loop checks the accepted fingerprints again before a successor can use them.
- To advance from Review to Apply, native strict validation and the isolated archive assessment must pass. If the assessment finds plan defects, a Review `iterate` can route to Revise. If Loop cannot reassess the plan, the run stops.
- Observed drift in the plan or relevant main specs can require an owner decision, followed by Revise and fresh Review. A pending owner decision or native permission blocks continuation.
- A checker `iterate` stops if repair left the checked fingerprint unchanged or the checker reached eight rounds. The findings stay in the report.
- Loop checks claims, archive holds and settlement before release. Ordinary resume requires settlement. An eligible Verify-only resume checks the saved Apply checkpoint both at resume and at Verify clearance.

## Results and transport

The owning parent runs `bb openspec-loop advance <completed-run-id> --json` on each completion notice. Loop matches the exact run, attempt, phase, call and worker to the current saved acceptance, then applies the table. Each assignment goes to one worker. The worker submits its typed result directly to Loop and finishes its turn. BB events establish execution completion. Loop's saved acceptance drives transitions. If a call ends without a usable acceptance, or a blocker or escalation prevents advance, the owning parent decides how to proceed. Each successor requires a parent command.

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
