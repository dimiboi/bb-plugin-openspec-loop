# Design

## Context

See [the proposal](proposal.md) and [the scenario](specs/openspec-change-loop/spec.md). Ordinary resume in `src/loop.ts` builds the successor arguments: `entry`, `prior` (the latest accepted result), answers, revision and `rechecks`. A plan that changed since review produces an automatic plan revision, which routes through Revise and Review. `src/workflow.ts` builds each call's prompt from `args` and `prior`. Its one automatic retry already tells a fresh worker to check for partial changes, but a resumed attempt gets no such context. Write grants are recorded in `r.writerEvidence.grants`. The accepted-result protocol (`resultTransport` and receipts) reuses a saved verdict only on an exact match.

## Goals / Non-Goals

**Goals:** a resumed attempt knows about an interrupted writer, Review reassesses live state against trusted inputs, and the next writer inspects before editing.

**Non-goals:** automatic recovery, policy, classification, budget, quarantine or card work. No change to how settlement is proven.

## Decisions

### 1. Record the interrupted writer on resume

When the settled predecessor's last call is a Review, Revise, Apply or Repair with no accepted result in Loop's record, add `interrupted: { phase, call, worker, grant }` to the successor arguments. Here `grant` is the last write grant for that worker, if any. Keep `prior`, outstanding findings, answers, revision count and checklist state as they are. Never mark a task complete or clear a finding because the interrupted writer reported or checked it.

### 2. Reassess through independent Review

With `interrupted` set, the resumed attempt enters at Review even when the plan is unchanged, unless the existing plan-revision gate already routes through Revise and Review. The Review prompt includes the interrupted writer's identity. It asks Review to compare the live plan, task checkboxes and implementation diff with the last trusted inputs and grant history, and to set `scope` and `scopeReason` on every result.

**Unverified checked tasks are not findings.** Revise edits only planning artifacts and cannot verify or redo implementation, so a finding about one would loop through Revise and Review until Loop blocks for insufficient progress. Review lists such tasks in its evidence instead. After a clean Review with `interrupted` set, Loop runs the interrupted writer's phase (Apply or Repair) before Verify, even when every task is checked, so that Decision 3's instruction makes that writer verify or redo them. Independent Verify then confirms the result. Loop clears `interrupted` when that writer's result is accepted.

**New owner-decision gate.** Today Loop acts on a Review's scope only after an automatic plan revision (the `revisedDecision` check in the Review result handling in `src/loop.ts`), and resume after an interrupted Apply or Repair with an unchanged plan has no pending revision. So the Review result handling in `src/loop.ts` gains a gate. With `interrupted` set, a non-blocked Review whose `scope` is `beyond-scope`, or absent (uncertain), becomes an owner decision that quotes Review's `scopeReason` (or says the scope was not classified) and asks whether to continue. The gate runs before findings are routed to Revise and before any Apply, so changes outside the change's authority are held with no further writes. A `within-scope` Review proceeds as above, and an uninterrupted resume is unchanged.

### 3. Tell the next writer to inspect first

With `interrupted` set, the Apply or Repair prompt in `src/workflow.ts` adds: "An earlier writer was interrupted. Before editing, inspect the existing diff and checked tasks against tasks.md and the findings. Verify or redo any partial work. Do not rely on a checkbox you did not verify." Reuse the wording of the existing automatic-retry hint.

### 4. Saved verdict with a lost return

If the interrupted call saved a verdict whose stock return was lost, reuse it only where the existing exact accepted-result protocol accepts it. Otherwise discard it for routing and let Review assess it fresh. Never promote an unaccepted result.

## Risks / Trade-offs

- [Review must now classify scope after an interrupted writer; a missing classification is held, not assumed safe] → This is deliberate, since an unclassified effect is uncertain.
- [An extra Review on every resume after an interrupted writer] → This is the price of independent reassessment. An uninterrupted resume keeps its current routing.

## Migration Plan

New optional argument only. Older handoffs resume as today unless their predecessor shows an interrupted writer.
