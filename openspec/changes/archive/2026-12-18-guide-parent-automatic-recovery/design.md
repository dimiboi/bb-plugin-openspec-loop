# Design

## Context

`advance(owner, runId)` already reports the saved successor without launching when a completed run is in `continuation.runs` or a newer reservation supersedes it. The coordinator (`reconcile`) calls the same `advance`. So the behavior exists, but the parent skill (`skills/openspec-loop/SKILL.md`) and `docs/guides/follow-progress.md` do not describe it. Status's `recovery.kind: "scheduled"` instruction in `src/loop.ts` says "Run this command once it is due".

## Decision 1: skill and guide text

In the skill's receipt paragraph, add one sentence for deliveries with the pinned recovery policy: up to three automatic infrastructure successors and background advancement of saved revisions within the approved scope, stoppable with `bb openspec-loop stop <handoff> --json`. In the completion paragraph, say that when `advance` returns a successor Loop already started, or a recorded final disposition, the parent reports it with the original failures and launches nothing. In the progress paragraph, report `recovery.kind: "scheduled"` as progress with `dueAt`, and report `reconciliation` with its reason and next check.

`docs/guides/follow-progress.md` gets matching text in its receipt and completion sections, linking the background reconciliation section of `docs/concepts.md`.

## Decision 2: scheduled instruction

Change the instruction to: "Automatic recovery is scheduled for <time>. Background reconciliation starts it once due; the owning parent may also run this command then. No owner action is required before then."

The operator docs that paraphrase the parent-only wording get the same correction: `docs/reference/status.md` (the deferral paragraph and the `scheduled` row) and `docs/guides/review-repair-resume.md` (the scheduled-recovery sentence) say that background reconciliation starts a due successor and the owning parent may also run `advance`.

## Decision 3: tests

Behavior tests pin what the skill now promises:
- The parent's `advance` after a coordinator-advanced revision, and after a coordinator-started recovery, returns the bound successor's `workflowId`, `stockStatus` and `phase` with no extra dispatch.
- A not-yet-due recovery shows the new instruction.

The existing documented-commands test keeps the skill's commands valid.
