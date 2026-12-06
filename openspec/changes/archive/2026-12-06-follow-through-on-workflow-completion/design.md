# Design

## Context

The parent skill in `skills/openspec-loop/SKILL.md` handles the launch receipt for start and owner-authorized resume. It already gives the parent a bound run ID, a preview, and a default to end the turn. BB delivers a completion notice with that run ID. The parent then uses Loop status to determine the archive and checkout outcome. See [the proposal](proposal.md) for the incident and [the spec delta](specs/openspec-change-loop/spec.md) for the behavior.

## Goals / Non-Goals

**Goal**

- Make the transition from a bound launch to its completion notice explicit in both the parent instructions and the owner-facing receipt.

**Outside this change**

- New CLI fields, a second notification system, and changes to archive, settlement, or checkout-release policy.

## Decisions

1. Put the intent examples and receipt wording together in the shipped parent skill. At launch the skill has both the owner's wording and the bound run result. Align the progress guide with that instruction. Use the existing preview for live visibility and reserve continuous chat checks for requests such as “keep sending me updates while this runs.” A CLI hint could repeat the same instruction at dispatch if live-model testing shows the skill wording is insufficient.
2. Use the existing completion handler for the final report. The notification identifies the run to look up. The current Loop disposition, `checkoutReleased`, and any `settlement` or inspection reason supply the report. An on-demand request for progress uses the current status path. A separate watcher would duplicate the existing Workflows completion path for active runs.
3. Use the existing packaged lifecycle checks for start, resume, and completion delivery. Extend their launch receipt assertion to cover the wake-up and follow-up. The fixture's output is scripted, so use a separate smoke test with the incident's Pi provider and `unsloth/unsloth/Qwen4-35B-A3B-GGUF` model to exercise interpretation of the original request.

## Risks / Trade-offs

- A model may still interpret an ambiguous request as continuous monitoring. Use examples in the installed skill and check the parent timeline on a run that stays active after the receipt.
- Workflow completion can arrive while Loop still has a closeout blocker. Promise a report of confirmation, checkout release, or the blocker shown by Loop at that point. A missing or delayed notice remains inspectable through on-demand status.
