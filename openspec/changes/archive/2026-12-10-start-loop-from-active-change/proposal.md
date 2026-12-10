# Proposal

## Why

`start` requires a `--brief`, but owners don't write one. They hand over a plan that already exists. When no brief is given, the parent agent writes a generic one, such as "implement the change as written and carry it through archive". Loop then sends it to every phase and uses it as Review's measure. The plan is already the agreed contract, so a second statement of intent can only repeat it or contradict it.

In recent real use, every handoff started from an existing plan with `--from-existing-plan`. Loop's own Propose phase only covered the older path, where the parent condensed an exploration into a brief for a worker that never saw it. Writing the plan in the parent gives a better plan, since the agent that took part in the exploration writes it. It also lets the owner read the plan before handing it off.

`start` also requires the change name even when the checkout has only one active change, and `--from-existing-plan` repeats what the disk already shows.

## What Changes

- **BREAKING** `bb openspec-loop start [<change>] [--store <id>] [--checkout <path>]`: the `--brief` and `--from-existing-plan` options are removed and rejected.
- When the change name is omitted, `start` uses the only active change in the resolved planning root. With no active change or more than one, it refuses and lists the active change names.
- Every new handoff starts from an existing plan and enters at independent Review. Intake checks stay as they are: complete artifacts, strict validation and the tracking-file checks.
- **BREAKING** Loop no longer writes plans. The Propose phase, its `created` operation, proposal ownership checks and the Propose skill requirement are removed. Phase model settings drop the Propose row.
- Workers no longer receive a brief, and no direction measures anything against it:
  - First Review checks the plan against the canonical requirements and scenarios and against its own consistency.
  - Review of a revised plan measures scope against the approved proposal and the recorded owner answers alone.
- An owner constraint that matters must be written in the plan before handoff. The parent skill says so and no longer writes a brief.
- A same-owner replay matches on change, store and explicit checkout. A bare `start` resolves the change name before the replay check, so it returns the open handoff for that change.
- Existing handoffs stay readable for status, close and inspection. A legacy handoff whose plan Loop never finished writing cannot resume: resume refuses it and points to close. Legacy handoffs that have already passed Propose resume at their normal entry. Saved phase selections that include Propose stay valid.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop`:
  - changes start and intake: no brief, optional change name, every handoff starts from an existing plan;
  - removes Propose from plan review, skill selection, worker titles, stock execution and automatic retry;
  - changes what Review measures a plan and its revisions against;
  - adds resume refusal for legacy handoffs whose plan was never finished.

## Impact

- **Code:**
  - CLI parsing: `src/cli.ts`.
  - Requests, replay identity and new handoff args: `src/handoffs.ts`.
  - Start, resume entry selection and Propose clearance and result handling: `src/loop.ts`.
  - Change resolution and intake: `src/host-workspace.ts`, `src/native-closeout.ts`, `src/host-contract.ts`, `host.ts`.
  - Workflow script directions and entry routing: `src/workflow.ts`.
  - Phase lists and skills: `src/phases.ts`, `src/phase-skills.ts`.
  - Phase model settings: `src/phase-preferences.ts`, `src/worker-preferences.ts`, `app.tsx`.
- **Skill and docs:** `skills/openspec-loop/SKILL.md`, `README.md`, `PLUGIN_OVERVIEW.md`, `docs/concepts.md`, `docs/guides/start.md`, `docs/guides/review-repair-resume.md`, `docs/reference/cli.md`, `docs/reference/phases.md`, `docs/reference/status.md`.
- **Tests:** `tests/workflow.test.ts` and its harness, `tests/preflight.test.ts`, `tests/phase-preferences.test.ts`, `tests/stock-launch.test.ts`, `tests/native-closeout.test.ts`, and the packaged stock cases and fixture agent. Those cases currently start without a plan and rely on the fixture Propose.
- **Recorded handoffs:** legacy records keep their stored request, brief and args. Status, close and replay read them unchanged.
