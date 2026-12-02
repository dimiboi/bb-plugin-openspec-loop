# Design

## Context

The packaged workflow sends every assignment through `call(stage, prior)` in `src/workflow.ts`. It already passes the stage and the worker title as separate stock call options. Only the title reads the role-label table. See the [proposal](proposal.md) for the observed ambiguity.

## Goals / Non-Goals

Choose the display verb from information available at dispatch. Scope the change to the stock title option and its tests. The stage continues to select the prompt, skill, permissions and phase heading. Historical titles belong to stock call history.

## Decisions

- **Default to the stage.** Remove the display-role table and append the literal separator `: ` and `args.change` to the chosen verb. A second table for all six stages would duplicate their existing names.
- **Recognize both sources of repair work.** For Apply, a current finding arrives as the direct `prior` verdict with `kind === "findings"`. A resumed Apply can receive a clean Review as `prior` and still have outstanding `rechecks.Verify` in its assignment. Use `Repair` for either case. A completed task tracker, a repeated call, or an owner answer alone does not establish a verification finding.
- **Label explicit observation at dispatch.** Use `Inspect` for Archive at the workflow’s `reconcile` entry. Use `Archive` for the call after clean Verify. The host chooses the actual next action at begin clearance, after the title exists. A worker following the helper with an observation keeps its creation title. Owner resume with a recorded intent already goes through status without dispatch.

## Risks / Trade-offs

- A repair label applied to the checker would hide the independent Verify. Assert stage and title together for the repair and its recheck.
- A fresh Archive title describes an assignment, while only settled evidence can establish its outcome. Keep confirmation and owner inspection in the existing status reporting path.
