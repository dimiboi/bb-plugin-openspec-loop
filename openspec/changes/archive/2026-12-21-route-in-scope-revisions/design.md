# Design

## Context

The full workflow already routes typed receipts. Automatic revisions currently depend on an invented answer and a chain of single-phase runs.

## Goals / Non-Goals

Keep code responsible for validated transitions, evidence, limits and settlement. Independent Review judges scope. The owning parent handles discretionary choices and the human grants new authority. Leave infrastructure recovery, general retry policy and unrelated transport alone. No migrations or additional gates.

## Decisions

- Keep the revision finding and its identity as progress separate from real decisions. Preserve original approved plan content for comparison because fingerprints only establish drift. Retain the answer's link to the revision it covers.
- Use the existing workflow for Revise, independent Review, Apply, Verify and verified archive. Carry checker progress through rerouting and continuation so re-entry cannot buy extra rounds.
- Reuse the completed run's existing reservation and settlement proof for an eligible saved request. Both parent and background completion use that transition, eliminating per-phase dispatch and acknowledgements.

## Risks / Trade-offs

- A lost reply can resemble missing proof. Test exact accepted failure against missing or invalid required history, including on retry.
- A later edit can hide a removed criterion. Test what Review actually receives. After delivery inspect ordinary use for needless intervention or unauthorized advancement. Leave the question open if unobserved.
