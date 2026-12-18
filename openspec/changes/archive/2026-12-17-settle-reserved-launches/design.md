# Design

## Context

See [the proposal](proposal.md) and [the scenario](specs/openspec-change-loop/spec.md). `completeUnbound` in `src/loop.ts` completes an expired `reserved` submission. It checks the workflow source, the owning parent, the pinned change identity, the predecessor run's identity and terminal status, the advance input fingerprint and any Verify checkpoint, then calls `launch(r, true)`. Ordinary resume of a bound handoff calls `releaseProof(r, recovery)` first. Phase clearance for a reserved step calls `releaseProof(r, r.missingExitException, r.predecessor)`.

## Goals / Non-Goals

**Goals:** the same settlement proof before any never-dispatched successor is sent, with a refusal that leaves no trace.

**Non-goals:** changes to `dispatching` or `acknowledged` handling, to the proof itself, or to automatic recovery.

## Decisions

### 1. Run the shared proof against the retained predecessor

In `completeUnbound`, after the predecessor identity check and before the input gates, call `releaseProof` for the retained predecessor binding with its recorded missing-exit evidence, in the form phase clearance already uses: `releaseProof(r, r.missingExitException, r.predecessor)`. Make sure the bound ID and chain are those of the retained predecessor. A reservation without a predecessor (an initial start) has no prior run, and it keeps its current checks.

*Alternative considered:* call ordinary `resume`'s full path. Rejected because that path reserves a new attempt, and the existing reservation must be completed, not replaced.

### 2. Refusal leaves the reservation intact

Turn a proof failure into the existing `fail(...)` error, with the blocker and `heldClaims`. Do not write to the record and do not launch. A later resume after settlement passes the proof and reaches the single dispatch transaction, whose comparison still guarantees at most one launch.

## Risks / Trade-offs

- [The proof reads history and worker state, which adds latency to an owner resume] → It runs only on this recovery path, which is rare.

## Migration Plan

None. Rollback restores the previous gates.
