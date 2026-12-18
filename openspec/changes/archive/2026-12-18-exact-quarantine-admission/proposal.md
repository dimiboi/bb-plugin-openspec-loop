# Proposal

## Why

Same-parent admission beside a quarantined handoff is meant to admit only a proven disjoint workspace and to keep exact replays working. Two acceptance cases still fail. Path independence tests whether a relative path starts with the characters `..`, so a child directory named `..linked` counts as outside the quarantined workspace. It also accepts blank identity fields. A prepare replay of the quarantined handoff's exact promoted request and brief is refused when the parent has an unrelated active preparation with another brief, because the pending brief check runs first.

## What Changes

- **Segment-aware independence.** A relative path is outside only when it equals `..` or starts with `..` followed by the path separator. It is checked in both directions. Every checkout, change directory and planning root on both sides must be absolute, nonblank and canonical, or admission is denied.
- **Exact promoted replay first.** `prepare` recognizes an exact replay of an open promoted preparation, with the same request and agreed brief, before checking the pending preparation's brief. It returns that handoff and leaves the unrelated preparation unchanged. A different brief for the unrelated preparation is still refused.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Worktree ownership boundary. "A handoff is quarantined" states segment-aware, absolute-path independence and exact promoted prepare replay beside an unrelated preparation.

## Impact

- `src/handoffs.ts`: `independent`.
- `src/loop.ts`: `prepareOnce` replay order.
- `tests/workflow.test.ts`.
