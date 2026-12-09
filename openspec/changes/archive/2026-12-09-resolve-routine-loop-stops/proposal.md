# Proposal

## Why

Of the 12 times recent multi-run handoffs stopped for the owner, only one was a decision that needed the owner's authority. The rest were routine hiccups:
- a crashed or refusing worker;
- checks that already passed but were lost on resume, then redone;
- plan defects that Review could have caught before Apply;
- a capability block that a fresh worker could have worked around;
- defects found by a direct Verify that had nowhere to go but the owner.

The settling gap at the end of each run is also reported as a blocker, which has led the parent to ask the owner needless questions. Each stop costs the owner a turn and costs the handoff a new run, which defeats the point of handing work to Loop.

## What Changes

- Retry a failed or refused Review, Revise, Apply, Repair or Verify call once with a fresh worker, after the failed worker settles, before the run stops for the owner.
- Give a blocked Apply, Repair or Verify report that requests no plan revision one fresh retry per workflow call. The new worker receives the earlier report and evidence. Only a block from the retry reaches the owner.
- Direct workers not to install into or change the owner's running apps, installed plugins or user configuration. They use isolated instances instead, or report blocked.
- Keep a record of accepted evidence on the handoff, and give it to every later step and attempt. Checks that passed survive Review, Revise and resume.
- Have Review report plan defects that Loop's own phase rules would hit later as findings:
  - tasks that require Apply to edit planning artifacts beyond ticking checkboxes;
  - tracked tasks whose acceptance needs the change to be archived first.
- Route findings from a direct Verify to Apply repair and an independent re-Verify within the existing round limits, instead of stopping for the owner.
- Report the gap between a run ending and its reporting worker settling as `settling` progress, not as a blocker. Settling becomes a blocker only after a bounded wait or on conflicting evidence.
- Record every automatic retry and re-route, including direct Verify findings sent to repair, in Loop status, and have the parent report them as progress without asking the owner.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop`:
  - adds automatic recovery with fixed limits for worker failures and blocks;
  - adds isolated live checks;
  - adds the accepted-evidence record across steps and attempts;
  - adds Review's checks of the plan against phase rules;
  - adds settling status and the record of automatic steps;
  - changes direct Verify findings to continue to repair.

## Impact

- **Code:** the stock workflow script and phase directions (`src/workflow.ts`), the Loop coordinator's result acceptance, resume arguments, clearance and status (`src/loop.ts`), and turn settlement (`src/worker-settlement.ts`).
- **Docs:** the parent skill (`skills/openspec-loop/SKILL.md`), `docs/reference/status.md`, `docs/reference/phases.md` and `docs/guides/review-repair-resume.md`.
- **Tests:** coordinator regressions in `tests/workflow.test.ts` with the shared harness, and stock integration cases.

Owner decision rules for plan changes are unchanged; `review-approves-in-brief-revisions` covers those. Recorded handoffs keep their protocol, and existing decisions and answers keep their meaning.
