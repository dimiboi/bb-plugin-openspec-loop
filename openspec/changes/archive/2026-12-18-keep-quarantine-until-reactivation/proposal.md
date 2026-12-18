# Proposal

## Why

The quarantine increment narrowed the reviewed rule that no quarantined handoff is stale, and its lifecycle loses the quarantine on several paths. On the current code:
- A quarantined handoff whose owning parent was deleted is released as `stale-released` after the history-free proof, though that proof does not cover a possibly created unbound run.
- A quarantine recorded while the stale-release proof runs does not stop the release, because the final transaction ignores the quarantine field.
- A verified late acknowledgement binds a quarantined resume without recording restored proof.
- A definitive stock rejection restores the predecessor and drops the quarantine entirely.
- An explicit resume removes the quarantine before its settlement proof, so a resume that then fails leaves the handoff unquarantined.

The reviewed plan accepts indefinite protection when evidence or authority never returns, so each of these must hold the quarantine.

## What Changes

- Stale release refuses a quarantined blocker before either trigger, without the proof. The final stale-release transaction rechecks the quarantine. Ordinary blockers keep today's release.
- Every exact restoration records restored proof and keeps the quarantine: a verified late acknowledgement, an exact completion notice, or a definitive rejection.
- Explicit resume keeps the quarantine through failed or ineligible attempts and removes it only when the eligible resume commits.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Release of stale claims at start states that no quarantined handoff is stale, limits the deleted-owner scenario to blockers that are not quarantined (the scenario "A quarantined blocker's owner was deleted" now says Loop does not release it, including when quarantine arrives during the proof), keeps the unbound-submission exclusion on the unknown-run trigger, and adds a quarantined-blocker scenario. Worktree ownership boundary, scenario "A handoff is quarantined", covers restored proof on every exact restoration and removal only on a committed eligible resume.

## Impact

- `src/loop.ts`: `releaseStale`, `settle`, and `resume`.
- `src/handoffs.ts`: the `staleRelease` transaction.
- `tests/workflow.test.ts`.
- `docs/reference/status.md` and `docs/guides/close-out.md`.
