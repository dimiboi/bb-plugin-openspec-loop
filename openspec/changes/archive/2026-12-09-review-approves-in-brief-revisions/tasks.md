# Tasks

## 1. Review scope classification

- [x] 1.1 Add optional `scope` and `scopeReason` to the verdict schema, and the scope criteria to the Review direction: the approved proposal and recorded answers as the measure, the brief's explicit constraints as a limit only, delivery instructions not counted as constraints, and "when unsure, beyond-scope". Require both fields on a clean Review that follows an unreviewed revision. Verify with `tests/workflow.test.ts` regressions:
  - a clean Review after a revision without `scope` is invalid and correctable;
  - a clean first Review without `scope` stays valid;
  - the prompt carries the criteria.
- [x] 1.2 Turn a clean `beyond-scope` Review of an automatic revision into an unanswered owner decision under a new ID quoting `scopeReason`, without recording `reviewed`, so resume selects `entry: "revise"` after the owner answers. Record a clean `beyond-scope` Review after an owner-answered revision as `reviewed` with no new decision. Verify with harness regressions: Apply stays blocked until the owner answers and a fresh Review clears the plan; after the owner answers, resume runs Revise (which receives the answer), Review, Apply and Verify; and the owner-answered case records `reviewed`.
- [x] 1.3 Document the classification in `docs/reference/phases.md` and `docs/guides/review-repair-resume.md`. Verify with `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 2. Automatic revision routing

- [x] 2.1 Record a plan-revision decision as a pre-answered automatic revision while `autoRevisions` is below 2, and append an automatic step. Do this both for Apply results with `planRevision` and for drift found by `scopeChange`. Verify with harness regressions covering an Apply-proposed revision, drift caused by Apply's own edit, an edit made between attempts, and main-spec drift.
- [x] 2.2 Set `reroute: "revise"` on the accepted blocked verdict, and have the workflow script run Revise, Review, Apply (revisiting completed tasks) and Verify in the same attempt. Resolve Revise and Review against the current automatic revision ID. Make `pendingApplyDecision`, and the retryability check that uses it, treat an automatic decision as resolved once its ID is reviewed. Change the clearance `revisionAllowed` predicate so that Revise and Review compare against the handoff's current automatic revision ID instead of `args.revisionId`. Make `ownerAnswers` skip automatic decisions, store the finding on the automatic decision record, pass the pending automatic revision to workers as `args.revision` apart from `args.decision`, build Revise's input from it in `src/workflow.ts`, and show Apply's revisit-completed-tasks text when `args.decision`, `args.revision` or `args.revisionId` is set or Revise ran earlier in the attempt. Verify with harness regressions: one attempt goes from an Apply revision to Archive with no owner decision; the rerouted Revise, Review and Apply each get begin and opened clearance in the same attempt; the rerouted Revise prompt contains the revision's evidence and the rerouted Apply prompt contains the revisit instruction in an attempt that began without an owner answer, with the automatic decision absent from the owner answers; and a rerouted attempt whose final Verify fails live still qualifies for direct Verify.
- [x] 2.2a Keep a direct Verify attempt stopping on a Repair plan-revision block with the automatic revision recorded and no owner decision, set no `reroute` there, and have resume select `entry: "revise"` with the recorded finding passed as `args.revision`. Have status give an ordinary resume as the recovery action for that stop. Verify with a harness regression for a direct Verify attempt followed by resume through Revise, Review, Apply and Verify, asserting that the resumed Revise prompt contains the revision's evidence, that the resumed Apply prompt contains the revisit instruction, that the automatic decision is not among the owner answers, and a status assertion on the recovery action.
- [x] 2.2b Change the Apply and Repair prompt text in `src/workflow.ts` to request a plan revision through a blocked result before editing, in place of seeking an owner decision. Verify with a prompt assertion for initial Apply, repair and resumed repair.
- [x] 2.3 On resume, route drift found by `requireScopeAnswer` through an automatic revision and `entry: "revise"` with no owner decision, recording the observed difference as the finding passed to Revise as `args.revision`. Verify with a harness regression asserting that the resumed Revise prompt contains the observed difference and the resumed Apply prompt contains the revisit instruction.
- [x] 2.4 When no automatic revisions are left, record the decision unanswered with the earlier automatic revisions in its evidence. Verify with a harness regression for a third revision.
- [x] 2.5 Add the Revise rules: prefer an alternative that keeps the approved plan's acceptance criteria, and keep, rewrite or undo an observed edit and say which. Verify with prompt assertions.
- [x] 2.6 Update the `apply-drift` stock case to expect an automatic revision, and add a limit case. Verify by running `npm run test:stock -- --case apply-drift`.
- [x] 2.7 In `skills/openspec-loop/SKILL.md` and `docs/reference/status.md`, describe automatic revisions as progress, decisions that quote Review's reason, and the direct-Verify stop as needing only an ordinary resume with no decision to answer. Verify with the docs test.

## 3. Integration

- [x] 3.1 On the final candidate with Node 24.22.1, run `npm run typecheck`, `npm test`, `bb plugin types --check`, `bb plugin build`, and `npm run test:stock -- --case fresh` and `--case apply-drift`. Verify that all pass and record the results in the phase result.

## Workflow follow-up

- After archive and merge, update the installed plugin with `bb plugin update openspec-loop`.
