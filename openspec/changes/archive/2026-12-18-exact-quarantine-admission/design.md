# Design

## Context

See proposal.md for why. `independent(a, b)` in `src/handoffs.ts` uses `relative(x, y)` with `rel.startsWith("..")` and `every(Boolean)`. `prepareOnce` in `src/loop.ts` refuses a different pending brief before it looks for an exact promoted replay, and it returns that replay only when nothing is pending.

## Decisions

1. **Whole-segment check.** `related(x, y)` is true when `rel === ""`, or when `rel` is not absolute and is neither `..` nor starts with `".." + sep`. Before any comparison, `independent` requires each of the six paths to be a string that is non-empty after trimming, absolute and already in `normalize` form. Otherwise it returns false. Rejected alternative: realpath inside the transaction. Paths are already canonicalized when identity is resolved, and the synchronous transaction must not touch the filesystem.
2. **Replay before pending.** `prepareOnce` computes the exact promoted match first: same owner, promoted, same brief, the deep-equal request, still open. If there is a match, it returns `status(owner, promoted.id)` whatever preparation is pending. Only then does it apply the pending-brief refusal. `records.prepare` is not reached on that path, so the unrelated preparation is not touched.

## Risks / Trade-offs

- [Risk] A legitimately canonical path that `normalize` would rewrite, such as one with a doubled separator or a `.` or `..` segment, now denies admission. → Workspace identity already stores normalized real paths, and denial is the safe default.
