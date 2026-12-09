# Tasks

## 1. Evidence record

- [x] 1.1 Store the latest accepted result per phase on the handoff, with its attempt, call and the `meaning`/`full` fingerprints. Seed the record from `latest.result` for recorded handoffs, pass it as `args.evidence`, add it to every worker prompt, and mark each entry matching or not matching at begin clearance. Verify with a `tests/workflow.test.ts` regression: an Apply result accepted in one attempt reaches the Review, Revise and Apply prompts of the next attempt after a reload, with correct match flags. Add a within-attempt regression: a Verify retry after an Apply accepted in the same attempt receives that Apply entry from begin clearance.
- [x] 1.2 Tell Review and Revise that results kept only in the evidence record are not missing evidence. Verify with a prompt assertion in `tests/workflow.test.ts`.
- [x] 1.3 Describe the evidence record in `docs/reference/phases.md` and `docs/guides/review-repair-resume.md`. Verify with `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 2. Automatic retries

- [x] 2.1 Retry a failed Review, Revise, Apply, Repair or Verify call once per `call()` invocation (per step per round) with a fresh worker, by catching the failed `agent()` call in `call()`. Propose, Archive and reconcile Inspect calls are not retried. The retry's assignment text names the retried call for the worker, but Loop identifies a retry from stock history: the call just before it in the same run has the same phase and either failed or carries Loop's accepted `retryable` block. Any `retryOf` the worker presents is only checked against that and is never trusted. The settlement proof, window anchor and automatic-step record use that stock call. Begin clearance for a retry returns `pending` while the earlier worker is unsettled within 10 minutes of that call's terminal time (stock's end time for a failed call, the time Loop accepted the verdict for a blocked one), grants once settlement is proven, and denies after the window. Verify with harness regressions:
  - a single failure is followed by a successful retry;
  - a second failure stops the attempt and reports both stock errors;
  - an earlier worker that settles within the window gets the retry cleared after a `pending` answer;
  - an earlier worker unsettled past the window denies the retry's clearance and stops the attempt;
  - a failed Archive call is not retried;
  - Loop's run-history and settlement checks accept a run that holds a failed call followed by its successful retry, including after a reload;
  - after Apply, a Verify fails and its retry fails: status shows the `--verify-only` command and resume submits a direct Verify (`verifyRetryCheckpoint` treats the failed Verify and its retry as one failed disposition);
  - a direct Verify attempt whose Verify failed and was retried can itself be followed by another direct Verify.
- [x] 2.2 Mark a blocked Apply, Repair or Verify verdict as `retryable` only when the call is not a retry by stock history (see 2.1) and Loop's effective decision state is clear at acceptance: no pending decision, no drift and no requested `planRevision`. A block Loop forces from a pending or drift decision keeps the existing decision route. Record no decision for a retryable block, and have the script give that step one fresh worker with the blocked report. When the retry blocks, record the retry's requested decision, else the first block's requested decision, else none (the attempt stops as a transient block does today), with both reports as evidence. When the retry fails in stock instead, have owner status and resume record the first block's requested decision once, if any, with the first block's report and the retry's stock error as evidence, from the saved first-block report and before settlement proof. Verify with harness regressions:
  - a first block followed by a successful retry advances with no decision;
  - a pending Apply decision forces the block, so it is not `retryable` and no retry is dispatched;
  - only the first block requested a decision: the retry blocks without one and the first question reaches the owner with both reports;
  - neither block requested a decision: none is recorded and the attempt stops;
  - a second block records the decision with both reports as evidence;
  - a retry worker that omits or changes `retryOf` and then blocks still gets the owner decision recorded with both reports and no further retry;
  - a block in a later repair round after an earlier retry in the same attempt also gets its own retry;
  - the retry of a block that requested a decision fails in stock: status records the first block's decision with its report and the retry's stock error, a repeat status read records nothing new, and no further retry starts;
  - the retry of a block that requested no decision fails in stock: no decision is recorded and the attempt stops with both pieces of evidence;
  - a `planRevision` block takes the existing decision route with no retry.
- [x] 2.3 Record each automatic step as `{ kind, reason, run, call, worker, at }` on the handoff and show the list as `automaticSteps` in status. The kinds are `failed-call-retry`, `blocked-retry` and `verify-repair`. Verify with harness regressions covering all three kinds and a reload.
- [x] 2.4 Add the isolated-live-checks rule to the Apply, Repair and Verify assignment text. Verify with a prompt assertion in `tests/workflow.test.ts`.
- [x] 2.5 Document automatic steps in `docs/reference/status.md` and `docs/reference/phases.md`. In `skills/openspec-loop/SKILL.md`, have the parent report automatic steps as progress without asking the owner. Verify with the docs test.

## 3. Review rules and direct Verify repair

- [x] 3.1 Add the phase-rule checks to the Review direction, and the matching planning rules to the Propose and Revise directions: no task requiring Apply to edit planning artifacts beyond checkboxes, and no tracked task that needs the change archived first. Verify with prompt assertions in `tests/workflow.test.ts`.
- [x] 3.2 Send direct Verify findings into the existing Verify repair round instead of ending the attempt, and record the re-route as a `verify-repair` automatic step. In `src/loop.ts`, make a direct Verify entry resolve Apply skill and phase-model selections (resume selection), accept Verify, Apply, Verify … Archive and a Verify retry in `live()` and `checkSettlementHistory`, and limit checkpoint revalidation (`verifyRetryCheckpoint`, `verifyRetryInputs`) to the attempt's first Verify clearance. Verify with harness regressions:
  - direct Verify findings, then repair, then a clean Verify reaches Archive, and status lists the `verify-repair` step;
  - the repair Apply and the re-Verify are cleared, and a Verify retry in a direct Verify attempt is cleared;
  - a reload or resume-ancestry check accepts such a run;
  - repeated identical findings stop at the existing progress limit.
- [x] 3.3 Update `docs/guides/review-repair-resume.md` for direct Verify repair and the new Review checks. Verify with the docs test.

## 4. Settling status

- [x] 4.1 In `src/worker-settlement.ts`, report a started turn with no terminal outcome as settling, separately from conflicting evidence. In the status settlement check, treat an active worker with no background task within 10 minutes of the run's `finishedAt` as settling, and expose `settling: { run, call, worker, since }`. Verify with harness regressions:
  - a report saved before the turn completes shows settling, then advances once the turn completes;
  - after 10 minutes the existing blocker shows;
  - conflicting lifecycle evidence shows the blocker immediately.
- [x] 4.2 Document `settling` in `docs/reference/status.md`. In `skills/openspec-loop/SKILL.md`, have the parent report settling as progress without asking the owner. Verify with the docs test.

## 5. Integration

- [x] 5.1 On the final candidate with Node 24.22.1, run `npm run typecheck`, `npm test`, `bb plugin types --check`, `bb plugin build`, and `npm run test:stock -- --case fresh`, `--case verify-only` and `--case verify-settlement`. Verify that all pass and record the results in the phase result.

## Workflow follow-up

- Archive writes the new requirements into the main spec, and `tests/docs.test.ts` then fails with `Unlinked spec requirement` until the operator docs link them. In the same commit as the archive, link each new requirement (Automatic retry of a failed worker call, One fresh retry before a block reaches the owner, Isolated live checks, Accepted evidence across steps and attempts, Review checks the plan against phase rules, Settling reported as progress, Automatic recovery steps in status) from `docs/reference/status.md`, `docs/reference/phases.md`, `docs/guides/review-repair-resume.md` or `docs/guides/start.md`, as the phase-model preferences change did. Rerun the docs test.
- After archive and merge, update the installed plugin with `bb plugin update openspec-loop`.
