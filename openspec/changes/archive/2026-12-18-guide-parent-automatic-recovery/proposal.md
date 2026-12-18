# Proposal

## Why

Loop now recovers deliveries in the background: bounded infrastructure successors and saved automatic revisions start without a parent turn. The parent skill and the progress guide still describe a world where only the parent's `advance` moves a delivery on. A parent following them would not tell the owner that recovery may continue automatically or how to stop it. It may also misreport a completion notice that arrives after Loop already started the successor. Status still tells the parent to run the `advance` command for a scheduled recovery, though the coordinator starts it once due.

## What Changes

- **Receipt.** The launch receipt for a delivery with the pinned recovery policy says that Loop may start up to three automatic infrastructure successors and advance saved revisions in the background within the approved scope, and that the owner can stop it.
- **Overtaken notice.** On a completion notice, the parent still runs `advance` with the exact completed ID. When Loop already recovered or advanced that attempt, the parent reports the saved successor or final disposition, keeps the original failures attributable and launches nothing more.
- **Progress reporting.** A scheduled recovery is progress with its due time, and a recorded background `reconciliation` reason is reported with its next check.
- **Status wording.** The scheduled-recovery instruction says that background reconciliation starts the successor once due and that the owning parent may also run the command.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Parent returns after a bound workflow launch recognizes an already advanced revision or recovery, states automatic recovery in its launch receipt for the pinned policy, and gains "An automatic successor overtakes the notice".

## Impact

- `skills/openspec-loop/SKILL.md`, `docs/guides/follow-progress.md`.
- `docs/reference/status.md` (the deferral paragraph and the `scheduled` row) and `docs/guides/review-repair-resume.md` (the scheduled-recovery sentence): they say that background reconciliation starts a due successor and the owning parent may also run `advance`.
- `src/loop.ts`: the scheduled-recovery instruction string.
- `tests/workflow.test.ts`.
