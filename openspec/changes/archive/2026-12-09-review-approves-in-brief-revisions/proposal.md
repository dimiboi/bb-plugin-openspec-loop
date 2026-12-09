# Proposal

## Why

Any difference between the current plan and the one Review approved raises an owner decision, whoever made the change and however small it is. A blocked Apply that proposes a plan revision raises one too. In recent handoffs this caused 4 of the 12 owner stops, and in 3 of them the next run was refused at Review until the owner answered. The canonical requirement already says routine work within the approved scope is resolved by Loop, and only decisions that need new authority go to the owner. But Loop cannot tell a routine revision from one that needs new authority. The owner has decided that an independent Review may make that call against the scope of the plan it approved. The owner does not write briefs, so the brief can only narrow that scope through an explicit constraint, never widen it.

## What Changes

- Route plan drift after Review to Revise and a fresh independent Review, whoever made the change: a Loop worker, the owner or another thread. Do the same for an Apply block that proposes a plan revision. Neither records an owner decision.
- Review of a revised plan reports whether the revision is within-scope or beyond-scope, with a reason. Scope is the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers. An explicit constraint in the brief narrows it, while an instruction to deliver the plan is not a constraint. A beyond-scope revision becomes an owner decision that quotes Review's reason. A within-scope revision continues to Apply. Apply revisits the affected completed tasks, then Verify runs.
- Revise picks the alternative that keeps the approved plan's acceptance criteria when a proposed revision offers several. Faced with an observed plan edit, it keeps, rewrites or undoes it.
- Allow at most two automatic plan revisions per handoff. A third needed revision becomes an owner decision listing the earlier ones.
- Record each automatic revision as an automatic step in status, and have the parent report it as progress.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop`:
  - adds automatic plan revision within the approved scope and Review's scope classification;
  - changes the "plan changes after implementation starts" behavior so that it goes to the owner only for beyond-scope revisions or past the limit;
  - narrows the decisions requirement, the Apply and Repair prompt rule and the direct Verify block rule to match.

## Impact

- **Code:** the workflow script's routing and the Review verdict schema (`src/workflow.ts`), and Loop's drift handling, decision recording, resume entry selection and status (`scopeChange`, `pendingRevision`, `requireScopeAnswer` in `src/loop.ts`).
- **Docs and tests:** the parent skill, `docs/guides/review-repair-resume.md`, `docs/reference/phases.md`, `docs/reference/status.md`, harness regressions, and the `apply-drift` stock case.
- **Dependency:** this change builds on `resolve-routine-loop-stops`, which provides the accepted-evidence record and the record of automatic steps. Apply it after that change.
- **Recorded handoffs:** decisions already recorded keep their current meaning and must still be answered by the owner.
