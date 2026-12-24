# Phases and outcomes

Read this when you need to know what a Workflows worker is assigned, how its result is interpreted or how the loop advances.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Review | Independently read the full plan and applicable canonical requirements and scenarios. Use the clearance assessment for strict validation and isolated native archive, and run any additional agreed checks. | |
| Revise | Repair located planning findings and preserve unaffected requirements and scenarios. Return `next` when complete or `escalate` for new authority or an owner decision. | `openspec-update-change` |
| Apply | Implement the reviewed tasks and repair outstanding findings, even when every task is checked. Preserve reviewed artifacts and task wording; only existing checkbox completions may change. Return `next`, or `escalate` before editing the plan if a plan change is needed. | `openspec-apply-change` |
| Verify | Independently check all tasks, agreed acceptance criteria, implementation and any prior findings. Run all agreed final checks on the final candidate, even if an earlier worker ran them, and report them in `checks`. | `openspec-verify-change` |
| Archive | Follow the cleared next action. Run the packaged native helper in the foreground when instructed, then observe, or observe directly when instructed. Archive confirmation comes from Loop's disk observation, not a model success result. | Packaged `openspec-loop` helper |

Loop runs **one phase assignment per stock Workflows run**. On the completion notice for that run, the owning parent runs `bb openspec-loop advance <completed-run-id> --json`; Loop finds the saved acceptance for that exact run, attempt, phase, call and worker and follows the fixed transition table. Loop never mutates an open handoff or starts a successor in the background.

## Three-destination outcome

Every non-Archive phase worker submits one strict result through `openspec_loop_phase`:

```json
{
  "destination": "next | iterate | escalate",
  "reason": "nonblank explanation",
  "findings": [{ "location": "...", "evidence": "...", "expected": "..." }],
  "checks": ["free-form notes"]
}
```

- `destination` is the only routing field.
- `reason`, `findings` and `checks` are stored and passed verbatim to the next worker or the parent. Loop never parses their wording.
- Every `next` has zero findings.
- A checker `iterate` has one or more findings. A writer `iterate` is invalid and is returned to the same worker in the same call.
- An `escalate` ends the run and hands the payload to the parent. It may carry a typed `decision` (`routine`, `scope` or `permission`); a `permission` decision records a native-permission blocker and is not answerable through `bb openspec-loop answer`.

| Current phase | `next` | `iterate` | `escalate` |
| --- | --- | --- | --- |
| Review (checker) | Apply | Revise, then Review | End run for the parent |
| Revise (writer) | Review | Invalid | End run for the parent |
| Apply (writer/repair) | Verify | Invalid | End run for the parent |
| Verify (checker) | Archive | Apply repair, then Verify | End run for the parent |
| Archive (terminal) | Loop-only closeout after disk observation and settlement | Invalid | End run for the parent |

## Code-owned gates

Loop keeps these checks independent of the model's destination:

- the live worker must be the caller for the exact bound run, call and phase;
- Review and Verify snapshots must stay unchanged during the check;
- reviewed, applied and verified input fingerprints must still match;
- native OpenSpec strict validation and isolated archive assessment must pass before Apply. A Review `iterate` can still send findings to Revise when the assessment reports defects. An unavailable assessment stops the run;
- pending owner decisions block clearance and `advance`;
- a checker that repeats findings on the same fingerprint after repair, or reaches eight rounds, is stopped with its findings preserved;
- pending or denied native BB permission blocks continuation on every result;
- stock-created replacement calls, workers and provider retries receive no clearance. Explicit owner resume requires settlement;
- claims, archive holds and settlement are always enforced before release.

Observed plan or main-spec drift is a veto: Loop records a parent/owner decision and does not automatically run Revise, Verify or Archive.

## Results and transport

Loop saves each accepted outcome once in its handoff record. Workers do not copy a receipt, verdict or Archive observation into stock. The workflow script uses a schema-less `agent()` call for one phase and ignores the model's final text; Loop's saved acceptance is authoritative. `advance` selects only the current non-superseded acceptance for the completed run and applies the fixed table; a missing, altered or paraphrased stock result cannot grant or deny the saved transition.

Archive is confirmed only from a fresh disk observation after writer settlement. The Archive worker runs the helper, calls `observe`, and ends its turn; status/advance confirms or reports inspection.

An explicit `--verify-only` owner resume can start a fresh Verify from a matching saved Apply checkpoint after a failed live Verify. The checkpoint is validated at resume and at first clearance across the one-phase runs.

## Removed automatic behavior

Loop no longer performs automatic infrastructure recovery, deferral scheduling, background reconciliation, retryable-block replacements, automatic plan revisions/reroute or missing-exit risk acceptance. A failed call, block or escalation ends the run for explicit owner/parent action. This removes the previous automatic transitions without removing the settlement, claim or archive proofs.

## Spec

- [Three-destination phase outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-three-destination-phase-outcomes)
- [Loop-owned phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-owned-phase-transitions)
- [Typed process and permission evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-typed-process-and-permission-evidence)
- [Structured upstream failure evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-structured-upstream-failure-evidence)
- [OpenSpec-owned plan and archive evidence](../../openspec/specs/openspec-change-loop/spec.md#requirement-openspec-owned-plan-and-archive-evidence)
- [Decisions and escalation outcomes](../../openspec/specs/openspec-change-loop/spec.md#requirement-decisions-and-escalation-outcomes)
- [Owner run controls](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-run-controls)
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
