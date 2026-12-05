# Phases and verdicts

Read this when you need to know what a Workflows worker is assigned or how its result is evaluated.

| Phase | Assignment | Installed skill |
| --- | --- | --- |
| Propose | Create the named change and complete its planning artifacts. Register the new directory as soon as it exists, before populating it. An interrupted author continues the owned proposal. | `openspec-propose` |
| Review | Independently read the full plan and applicable canonical requirements and scenarios. Use the clearance assessment for strict validation and isolated native archive, and run any additional agreed checks. | |
| Revise | Repair located planning findings and preserve unaffected requirements and scenarios. A new Review rechecks the full plan. | `openspec-update-change` |
| Apply | Implement the reviewed tasks and repair outstanding findings, even when every task is checked. Preserve reviewed artifacts and task wording. Only existing checkbox completions may change. | `openspec-apply-change` |
| Verify | Independently check all tasks, agreed acceptance criteria, implementation and any prior findings. Run all agreed final checks on the final candidate before returning clean. | `openspec-verify-change` |
| Archive | Follow the cleared next action. Run the packaged native helper in the foreground when instructed, then observe, or observe directly when instructed. | Packaged `openspec-loop` helper |

Fresh changes begin at Propose. An admitted existing plan starts at Review. A clean Review leads to Apply, then Verify, then Archive. Review findings lead to Revise and a new Review. Verify findings in the ordinary loop lead to Apply repair and a new Verify. A direct Verify recovery calls Verify once and advances only on a clean result. Archive reconciliation starts with Archive.

Stock Workflows dispatches each live call with its phase’s frozen provider, model and reasoning preference. Repair uses Apply’s preference and skill. Inspect uses Archive’s preference. Loop freezes these choices only when stock BB accepts them explicitly in the pinned environment. If BB cannot verify an inherited reasoning level, retry when BB can verify it or choose a supported override for each affected phase. BB history records the resolved worker preference. Provider-side effort requires evidence from the provider.

Skill-backed phases resolve the exact installed source for their selected provider. The worker opens it after clearance and reports its identity before editing. A missing, unreadable or mismatched source blocks the phase.

## Results

A phase verdict contains `kind`, `findings`, `checks` and `evidence`. Evidence must be nonblank. Checks are strings. Each finding has nonblank `location`, `evidence` and `expected` strings.

| Kind | Meaning |
| --- | --- |
| `done` | A writer completed the assignment with zero findings. |
| `clean` | An independent checker accepted the candidate with zero findings. Verify also requires at least one nonblank check. |
| `findings` | An independent checker identified one or more actionable issues. |
| `blocked` | The worker cannot proceed and reports the reason. |

The current Archive assignment uses the same fields with kinds `awaiting-writer-settlement` and `blocked`. The worker passes back Loop's observation verdict. If the helper fails, it reports the diagnostic and available exit code or signal in a blocked result, or returns the exact stock execution error. The owning parent checks Loop status for closeout.

Review and Verify each have an eight-round limit in the ordinary loop. Invalid checker verdicts consume rounds. Repeated findings on the same inputs can stop the loop early. See [workflow source](../../src/workflow.ts) and [phase skills](../../src/phase-skills.ts) for the assignment contracts.
