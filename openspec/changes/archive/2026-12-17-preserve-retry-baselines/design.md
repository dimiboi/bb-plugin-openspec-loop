# Design

## Context

See [the proposal](proposal.md) and [the scenario](specs/openspec-change-loop/spec.md). Phase `begin` in `src/loop.ts` sets `v.clearance = { child, phase, call, before }` for each new writer call, overwriting the previous clearance. At resume, `own = r.clearance?.call === lastCall.id ? r.clearance.before : undefined` feeds `interrupted.trusted`. The Revise guard uses `r.interrupted.before ?? r.interrupted.trusted ?? c.before` under an open Revise interruption, and `c.before` otherwise. `automaticStep(r, calls, index, retry, ...)` identifies an authenticated same-run retry.

## Goals / Non-Goals

**Goals:** the pre-first-write baseline survives one same-run retry handoff, and resume and the Revise guard use it.

**Non-goals:** changes to settlement, the open-interruption precedence, or behavior for records without the new field.

## Decisions

### 1. Carry the original on retry clearance

Add `original?: Evidence` to the clearance record. In the `begin` transaction that grants a new writer clearance, when the call is an authenticated automatic retry of the same step (`retry` is set and the existing clearance belongs to the earlier call of the same phase in this run), set `original: prior.original ?? prior.before` on the new clearance, and keep `before` as the retry's fresh snapshot. Any other new clearance (a different step, a later repair after an accepted result, or a new attempt) gets no `original`.

### 2. Use the original at resume and in the Revise guard

At resume, read `own = r.clearance.original ?? r.clearance.before` for the interrupted call. Keep the existing precedence: an open interruption's `trusted` (and its Revise `before`) win over `own`. In the Revise guard, without an open Revise interruption, compare against `c.original ?? c.before`. The open-interruption branch is unchanged.

### 3. Legacy and accepted results

A clearance without `original` behaves exactly as today. An accepted writer result ends the step, so the next writer's clearance carries no `original`. The existing accepted-result protocol is unchanged.

## Risks / Trade-offs

- [A retry of a first writer that wrote nothing carries an unnecessary original] → It equals `before`, so this is harmless.

## Migration Plan

An optional field. Rollback ignores it.
