# Design

## Context

Loop raises a plan-revision decision in two places:
- `scopeChange` (`src/loop.ts`), when the planning `meaning` or `mainSpecs` fingerprint differs from `reviewed`. It is reached from `requireScopeAnswer` at clearance and resume, and at Apply result acceptance.
- An Apply result that carries `decision.planRevision`.

Revision decisions are tracked by ID through `revisedDecision` and `reviewedDecision`. Resume picks `entry: "revise"` while a revision is answered but not yet revised. The workflow script ends the attempt on any blocked verdict.

The `resolve-routine-loop-stops` change supplies the evidence record and the record of automatic steps (`automatic`) that this design reuses. See [proposal.md](proposal.md#why) for motivation.

## Goals / Non-Goals

**Goals:**
- Keep the existing revision-decision tracking, and change only who answers routine revisions and where the attempt goes next.
- Keep plan revisions inside the running attempt when possible.

**Non-Goals:**
- Telling apart who edited the plan: the owner decided that every change takes the same route.
- Changing how the owner answers decisions that still reach them.
- Letting Review approve changes to main specs outside the change.

## Decisions

### An automatic revision is a pre-answered revision decision

Where Loop would record an unanswered `planRevision` decision, it first checks the handoff's `autoRevisions` count, which is limited to 2. With revisions left, it records the same decision record with `automatic: true` and a fixed answer: route the change through Revise and independent Review within the approved scope. It then increments the count and appends an automatic step.

`pendingRevision`, `requireScopeAnswer`, `revisedDecision` and `reviewedDecision` then work unchanged. The revision is answered, so Revise and Review can proceed, and Apply is blocked until both have handled that revision ID.

Two gates do not work unchanged, because both compare against the attempt's own `args`, which an automatic decision recorded mid-attempt never matches:
- `pendingApplyDecision` (`src/loop.ts`) returns a decision whenever its ID is missing from the attempt's `args.answers`. It SHALL treat an automatic decision as resolved once its ID is reviewed, and the retryability check that uses it (`src/loop.ts` near the Apply block handling) SHALL do the same. Before the review it keeps denying Apply, through the pending revision.
- The clearance `revisionAllowed` predicate passed to `requireScopeAnswer` (`src/loop.ts` near the begin-clearance code) compares `args.revisionId` with the pending revision for Revise, and `revisedDecision` for Review. For Revise and Review it SHALL compare against the handoff's current automatic revision ID, as result recording does. Otherwise `pendingRevision` makes `requireScopeAnswer` deny the rerouted Revise and Review at begin and opened clearance.

Automatic decisions are not owner answers. `ownerAnswers` (`src/loop.ts`) SHALL skip decisions marked `automatic`, so workers do not receive them in `args.answers` as if the owner had answered, and the answer comparisons for direct Verify (`verifyRetryInputs`, `verifyRetryCheckpoint`) see the same answers before and after a rerouted attempt. Without this, a rerouted attempt whose final Verify fails live would fail the comparison with 'Owner decisions changed' and lose direct-Verify eligibility. With no revisions left, Loop records the decision unanswered, as today, with the earlier automatic revisions listed in its evidence.

Because `ownerAnswers` no longer carries the automatic decision, Loop delivers the revision's finding through a separate assignment field. The automatic decision record stores the finding: the question, the evidence (the proposed revision or the observed difference) and the consequence. While an automatic revision is revised but not reviewed, or answered but not revised, Loop passes it to workers as `args.revision` (`{ id, finding }`), distinct from `args.decision` and `args.answers`, and keeps `args.revisionId` for clearance. The workflow script then does the following:
- Revise's input is `{ decision: args.decision, revision: args.revision, prior }`, so Revise gets the finding as its finding on every route: an ordinary resume with `entry: "revise"`, including the direct-Verify recovery and resume drift, and the in-attempt reroute, where the script builds `revision` from the blocked verdict and Loop's recorded evidence.
- Apply's revisit-completed-tasks text appears when `args.decision` is set, when `args.revision` or `args.revisionId` is set, or when Revise ran earlier in this attempt. The attempt's start state therefore does not decide it.

Alternative considered: a separate automatic-revision state machine. It would duplicate the ID tracking that already guarantees Apply waits for a reviewed revision.

### The script reroutes inside the attempt

The verdict schema gains an optional `reroute: "revise"`. Loop sets it on an accepted blocked Apply or Repair verdict when it recorded an automatic revision for that verdict, or when the worker's clearance was denied for one. The script then does the following:
1. calls `Revise` with the verdict and the revision's evidence as the finding;
2. runs `assess("Review", "Revise", …)`;
3. calls Apply again, with the revisit-completed-tasks text, which the script shows because Revise ran in this attempt;
4. continues to Verify.

The `reroute` applies only where the attempt can run Revise and Review. A direct Verify attempt resolves skills and models only for Verify, Apply and Archive, so it keeps stopping on a Repair plan-revision block. Loop still records the automatic revision with no owner decision, and the attempt stops. Stopping is not progress the parent can just report, because only an ordinary resume carries the revision forward, and the owner instructs resume. Status SHALL therefore give an ordinary resume as the recovery action for that handoff, and the parent SHALL report the stop as needing only that resume, with no decision to answer. The next ordinary resume selects `entry: "revise"` through the existing path, and passes the recorded finding to Revise as `args.revision`. Extending direct Verify to Revise and Review is not worth the added resume-ancestry cases.

Revise and Review results resolve against the handoff's current automatic revision ID, not `args.revisionId`, so tracking works in-run as well as after resume. On resume, a drift observed by `requireScopeAnswer` records the automatic revision, with the observed difference as its finding, and selects `entry: "revise"` through the existing path. No owner decision is needed.

### Review's scope classification

The verdict schema gains optional `scope: "within-scope" | "beyond-scope"` and `scopeReason`. Review measures the revision against the proposal it approved (Why and What Changes, plus acceptance criteria named in the design or tasks) and the recorded owner answers. The brief can only narrow that scope: breaking an explicit constraint in it makes a revision beyond-scope, but nothing in the brief can make a revision within-scope. An explicit constraint is a stated limit on what may change or how, such as "don't touch the CLI". An instruction to implement, deliver or archive the plan is not a constraint, however it is worded.

The Review direction states these criteria and adds "when unsure, report beyond-scope". A revision is beyond-scope when:
- a named acceptance criterion changes;
- a requirement the approved proposal covers is added or dropped;
- the write scope widens;
- it contradicts a recorded owner answer or an explicit constraint in the brief.

The approved proposal is the measure, not the brief, because the owner does not write briefs. Every handoff since Dec 3 started with `--from-existing-plan` and a brief the parent agent wrote, such as "Implement … as written in its proposal, design, spec deltas and tasks". Measured against a brief like that, "when unsure, beyond" would send almost every revision to the owner. The brief still reaches every phase in the assignment, so a constraint the owner gave only in chat and the parent copied into the brief still binds Review. This design leaves the brief plumbing as it is.

Loop requires both fields on a clean Review whose call follows an automatic or owner-answered revision that has not yet been reviewed. Missing fields make the verdict invalid under the existing correction rules.

A clean `beyond-scope` verdict on an automatic revision is not recorded as `reviewed`. Instead, Loop records a new unanswered owner decision under a new ID, whose question quotes `scopeReason`, and the attempt stops. The automatic revision's ID stays recorded as revised but not reviewed. Because the new ID differs from `revisedDecision`, resume's entry selection picks `entry: "revise"` once the owner answers, so Revise receives the owner's answer. A clean `beyond-scope` verdict after an owner-answered revision is recorded as `reviewed`, because the recorded owner answer is the authority and part of the scope Review measured against; the reason stays in the evidence and no new decision is raised. The owner's answer on that new decision then follows the existing route: Revise, then an independent Review that judges the plan against the approved scope plus the recorded answers.

### Apply and Repair prompt

The Apply and Repair prompts in `src/workflow.ts` now say to request a plan revision through a blocked result before editing the plan, instead of seeking an owner decision. Loop routes the request to Revise and Review, or to the owner when beyond-scope or past the limit. The canonical requirement for the prompt is modified accordingly.

### Revise direction

Revise is told three things:
- When the finding offers alternatives, choose one that keeps the approved plan's named acceptance criteria.
- For an observed plan edit, keep, rewrite or undo it, and say which in the result.
- Never touch implementation files or main specs, as today.

## Risks / Trade-offs

- **[Review approves a change the owner would have rejected]** → Explicit criteria and the "when unsure, beyond-scope" default. Every automatic revision is listed in status and reported, and the limit is 2 per handoff.
- **[A vague proposal makes more changes count as within scope]** → Review already checks the proposal for scope on first entry, and "when unsure, beyond-scope" applies to the revision.
- **[An owner's deliberate mid-run edit is treated like a worker's]** → Review rules it beyond-scope if it changes what the approved plan authorized. Otherwise the owner's own edit going through Review needs no question.
- **[Main-spec drift from another archived change]** → It takes the same route. Revise reconciles the delta against the new main specs, and Review judges it.

## Migration Plan

- **New fields:** `autoRevisions`, `automatic`, `reroute`, `scope` and `scopeReason` are optional.
- **Recorded decisions:** unanswered decisions recorded before this change stay owner decisions.
- **The `apply-drift` stock case:** it changes from expecting an owner decision to expecting an automatic revision, plus a second case for the limit.
- **Rollback:** an older version reads an automatic decision as an answered revision and resumes through Revise, which is safe.
