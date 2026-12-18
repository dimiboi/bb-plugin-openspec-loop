# Design

## Context

See [the proposal](proposal.md) and [the scenario](specs/openspec-change-loop/spec.md). `Interrupted` in `src/handoffs.ts` holds `phase`, `call`, `worker` and `grant`. Resume in `src/loop.ts` builds it from the last call. It keeps an open Revise or Apply interruption when a Review is interrupted, and deletes `v.clearance`. Phase clearance sets `v.clearance = { child, phase, call, before }`, where `before` is the input snapshot when clearance was granted. A retry's clearance overwrites it. `writerEvidence.grants` records IDs, phase and processes, but no inputs. An accepted Apply, or a non-blocked Review of an interrupted Review, ends the interruption.

## Goals / Non-Goals

**Goals:** the trusted inputs and findings from before the first untrusted write survive any number of interruptions and reloads until the interruption is properly cleared.

**Non-goals:** changes to settlement, recovery policy or automatic recovery.

## Decisions

### 1. Record trusted inputs on the interruption

Add `trusted?: Evidence` and `before?: Evidence` to `Interrupted`. `trusted` is the chain's baseline for Review. `before` is only the Revise write-scope baseline: the interrupted Revise call's own clearance `before`, set when that Revise is the interrupted writer. When resume records an interruption and none is open, set `trusted` from that writer's clearance `before`, but only if `v.clearance` belongs to that same call. Resume deletes clearance after this point, so read it first. If the writer failed before begin clearance, or `v.clearance` belongs to an earlier call, use the last accepted snapshot: `applied ?? reviewed`, the full `Evidence` snapshots the handoff already stores. If neither exists, hold the interruption as an owner decision and never use live inputs. `before` is read from the same matching clearance and left unset if there is none. (`latest.fingerprint` is a hash with no fields, so it cannot fill `trusted`.)

Whenever an interruption is already open, any new interruption replaces it with the existing `trusted` carried forward unchanged, whatever the new interrupted phase: a retry of the same phase, a Revise or a later-attempt Apply interrupted over an open Apply interruption, or an interrupted Review over an open writer interruption. A new `trusted` is taken only when none is open. `before` is carried unchanged when the new interruption is a Revise over an open Revise interruption, is taken from that Revise's matching clearance when it is a Revise over an open Apply interruption or none, and is unset for other phases.

### 1a. Consumers read `trusted` while an interruption is open

- The Review assignment carries `interrupted.trusted`, and `interruptedReview` in `src/workflow.ts` names it as the last trusted inputs instead of Prior evidence.
- The Revise write-scope guard in `src/loop.ts` compares against `interrupted.before` while the open interruption is a Revise (`interrupted.phase === "Revise"`), not against the retry's overwritten `c.before`, which already contains the interrupted Revise's edits, and not against `trusted`, which excludes an earlier Apply's untrusted edits and would reject every retry on an Apply, Revise, Revise route. That baseline already holds the Apply's edits, so only the Revise's own edits are flagged. Under an open Apply interruption the guard keeps comparing against the Revise's own `clearance.before`. If a Revise interruption has no `before` (no matching clearance) and no Apply interruption preceded it in the chain, `trusted` is its baseline; with an Apply interruption before it, hold as an owner decision.
- The owner-decision hold runs at resume, through the existing decision record, not at begin clearance or result. When resume records a Revise interruption, it compares live implementation and main specs with `before`. If they differ, the interrupted Revise left edits outside planning artifacts, and resume holds the interruption as an owner decision instead of letting every retry throw at the guard. The result-time guard still throws for a Revise that changes them during its own run.
- Answering a resume-time hold is the owner accepting the inputs as they stand. Each hold (a Revise interruption with out-of-scope edits, no baseline for an interruption, or no `before` after an Apply interruption) is recorded with a `consequence` that says so: once answered, the next resume records the live snapshot at that point as the accepted baseline. It sets `before` to that snapshot for a Revise interruption, and sets `trusted` to it when `trusted` is missing. It is taken once, at the first resume after the answer, from the snapshot resume already takes, and is stored on the interruption so reloads and further interruptions carry it unchanged. After that the Review assignment names it as the last trusted inputs, the retried Revise's guard compares against it and records its result without throwing, and no second hold is raised for the same interruption. An unanswered hold still blocks resume through `requireScopeAnswer` and `resumeIdentity`. `applied` and `reviewed` stay unchanged; an answer is not accepted progress and Verify stays mandatory.
- `scopeChange` is not a consumer. Its completed-task set (`applied`, `clearance.before` and live `current`) only fills the list of completed work that Apply must revisit, so a box the interrupted writer checked stays listed for revisit. It is never recorded as accepted progress: `applied` and `reviewed` are unchanged.

With no interruption open, the guard and Review assignment keep using `clearance.before` as today.

### 2. Keep findings and prompts with the interruption

Outstanding findings and rechecks stay as resume computes them today. Add a test proving they are unchanged across the second interruption and the reload. The inspect-first prompt depends only on `interrupted` being set, so it persists as long as the interruption does.

### 3. Clear only on accepted work

Keep the current rule: an Apply that returns an accepted result, or a non-blocked Review of an interrupted Review, clears the interruption. An accepted Revise, or a within-scope Review over an interrupted Apply or Revise, leaves it open and carries `trusted` unchanged; that Review read the untrusted edits, so its inputs are not trusted. A retry's clearance never clears it and never overwrites `trusted`.

## Risks / Trade-offs

- [A writer with no matching clearance has no `before`] → Use `applied ?? reviewed`; with neither, hold as an owner decision. Both are conservative.
- [An owner answer accepts the live inputs as the baseline] → The hold's `consequence` text states this, so the owner knows that a "continue" answer takes the edits already made as the new baseline. Declining means reverting them before answering.
