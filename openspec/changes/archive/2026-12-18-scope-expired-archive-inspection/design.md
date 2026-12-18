# Design

## Context

See proposal.md for why. `reconcileIntent(r, owner)` already takes an opt-in flag, and `intentProof` uses the history-free proof only when that flag is set, the run is a definitive unknown run and the owner is live. The problem is in `status(owner, id?)`: it always passes `true`, and many internal paths end in `status`. `resolve` calls `intentProof(r, true)` before re-observing disk, then commits with `records.resolve`, which closes the handoff and deletes the archive hold in one transaction.

## Goals / Non-Goals

- Goal: exactly two opt-in entry points, an owner status naming the handoff and the exact inspected `resolve`.
- Goal: no change to full-history confirmation, release, stale release, close or quarantine behavior.
- Non-goal: changing the history-free proof itself, the deleted-owner start hint or any card or skill wording.

## Decisions

1. **Explicit inspection flag on `status`.** `status(owner, id?, hint?, inspect = false)` passes `inspect && id !== undefined` to `reconcileIntent`. Only the CLI status command, and any RPC that maps to it, passes `inspect = true`, and only when the caller named an ID. Every internal `status(...)` call stays at the default and so denies partial proof. Rejected alternative: a separate `inspect` API method. It would duplicate preparation-status routing in `src/cli.ts` for no gain.
2. **Recheck after re-observation in `resolve`.** After the re-observation matches the inspection, `resolve` runs `intentProof(r, true)` again and requires `ownerState(r.owner) === "live"`. It then calls `records.resolve`. Any failure throws before the commit, so the holds stay and no decision is recorded. The final `status(owner, id)` only reports the already closed record, so its default flag changes nothing. Rejected alternative: moving the proof into the `records.resolve` transaction. The proof is asynchronous and makes host calls, and the transaction is synchronous.

## Risks / Trade-offs

- [Risk] An owner who relied on untargeted status for an expired archive now sees a blocker. → The blocker names the expired run and the docs name the targeted command: `bb openspec-loop status <handoff> --json`.
- [Risk] The narrow window between the final proof and the commit remains. → It is bounded by one synchronous transaction, and any later activity still meets the archive hold until that commit.
