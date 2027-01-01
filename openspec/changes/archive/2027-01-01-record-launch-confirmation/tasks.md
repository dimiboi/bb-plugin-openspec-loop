# Tasks

Acceptance criteria:

- **AC1.** What is reserved, dispatched and cleared is unchanged, and so are saved attempt outcomes, refusal classes, messages, saved diagnostics and status values. Existing tests pass, and only the two assertions named in the design's section "Existing test assertions that change" are edited. Any other edit to an existing test stops the work.
- **AC2.** `launchHeld` is only ever `true`. `attachment.confirmed` is written only when the original launch's own read produced or matches the binding of an attempt with a grant. `launchUnconfirmed` derives the hold for `held` and `predecessor-held`, `attach` never deletes a launch fact, and the ignore-list contract cases pass unchanged.
- **AC3.** The race between the original launch's confirmation and the worker's first begin has a deterministic test and a passing control that assert the saved state and the grant count.
- **AC4.** Each term of `launchUnconfirmed` and each condition under which `confirmed` is written fails a test when removed, or the pull request records why its removal changes no decision or status value: the saved shape only, or another fact that refuses the same transition and sets the same status value first. The design's section "Which conditions the tests pin" lists the expected outcome.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test --test-timeout=120000 tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each numbered task is one commit. Every task runs locally, so the change is archived before the branch is first pushed. Hosted results go in the pull request description.

## 1. Base

- [x] 1.1 Run F and `npm test` on the starting revision and record the counts for the pull request. Expected on Linux with the pinned Node: F passes 1156 of 1156, and `npm test` passes 1356 of 1376 with 20 failures in host, preflight, Git and process tests that the local sandbox limits. (AC1; F, `npm test`)

## 2. Pin the race on the current code

- [x] 2.1 In `tests/delegation.test.ts`, add the race: an inspection binds the worker while the original launch reads its dispatch, the worker's first begin reads that row, and the original launch confirms the binding before the begin commits. The begin is refused with the compare's `EvidenceConflict` and grants nothing. The passing control is the repeated begin, granted once. Assert only the outcome, the saved clearance and the grant counts, not `launchHeld`, so the test passes before and after task 3.1. (AC3; F)
- [x] 2.2 In `tests/delegation.test.ts`, pin the four conditions under which the original launch confirms a binding that an inspection made while the launch was reading. No existing test fails when any of them is removed, on the starting revision or after task 3.1. An inspection reaches `attach` only while the row is unattached, so each case starts a read before another read binds the worker. Assert outcomes, not `launchHeld` or `confirmed`, so the tests pass before and after task 3.1.
  - **Original launch.** During the original launch's read of the worker's events, inspection A starts a status read of the still-unattached row. During A's read, inspection B binds the worker. Then the original read fails. On the starting revision the attempt stays held: `continuation` is `suspended`, and after the worker completes, the completion reserves nothing (one execution, one dispatch). With the original-acknowledgement condition removed from the starting revision, A confirms B's binding: `continuation` is `granted`, and the completion launches a successor (two executions, two dispatches).
  - **Matching read.** The original launch's read sees only the worker's queued message, not its dispatch. During that read, an inspection binds the worker from its observed dispatch, so the original read cannot attribute the worker. On the starting revision the attempt stays held: `continuation` is `suspended`, and the completion reserves nothing (one execution, one dispatch). With the matching condition removed, `continuation` is `granted`, and the completion launches a successor (two executions, two dispatches).
  - **Conflict observation.** During the original launch's read, an inspection binds the worker. The original read then sees the same request and turn with the turn's accepted-input event at a later position, so the request and turn match but the merged dispatch observation is `conflict`. A conflict observation is never removed, and it refuses the worker's begin and every delegated transition, so no completion exists and the case asserts status. On the starting revision the saved observation is `conflict` and `continuation` is `suspended` while the worker runs. With the conflict condition removed, the observation is the same and `continuation` is `granted`. On both, the worker's first begin is refused with "Missing or conflicting BB dispatch evidence …".
  - **Worker deletion.** During the original launch's read of the worker's events, an inspection binds the worker. Then the worker's purge is recorded through `observeWorkerPurge`, and later thread lookups fail with an error other than "not found", so no `deleted` completion is written. The original read then returns its matching evidence. On the starting revision the saved attempt has `workerDeleted` and no completion, and `continuation` is `suspended`. With the not-deleted condition removed, `continuation` is `granted`. The lookup must fail with another error, because a lookup that reports the thread deleted writes the `deleted` completion and both read `suspended`.
  - **Passing control.** The original launch's own read binds and matches: `continuation` is `granted`, and the completion launches one successor (two executions, two dispatches).
  (AC4; F)
- [x] 2.3 In `tests/delegation.test.ts`, read `status` from inside the spawn of a delivery started with the grant, before any worker is attached. The attempt is `dispatching` and `continuation` is `granted`. This passes on the starting revision. After task 3.1, with the `attachment` term removed from `launchUnconfirmed`, it reads `suspended`. (AC1, AC4; F)

## 3. Launch confirmation as a fact

- [x] 3.1 In `src/execution-record.ts`, make `launchHeld` `true` only and add `attachment.confirmed`. In `src/transition-policy.ts`, add `launchUnconfirmed` and use it in `held` and `predecessor-held`. In `attach` in `src/phase-execution.ts`, write `confirmed` with the original acknowledgement's attachment of an attempt with a grant, set it in the already-attached branch under the design's conditions, and stop writing `"inspection"`. Change the two assertions in "status racing original attachment" as the design states. Add a policy table case in `tests/transition-policy.test.ts`: an attached attempt with a grant and no `confirmed` refuses as `held` at advance and as `predecessor-held` at dispatch and clearance. Confirm with a search that no other file reads `launchHeld` as `"inspection"`. (AC1, AC2; F, "status racing original attachment", "a successor with late attachment has one exact parent handoff", tasks 2.1 to 2.3, the ignore-list contract cases)

## 4. Removal pass

- [x] 4.1 Remove each term of `launchUnconfirmed` and each condition under which `attach` writes `confirmed`, one at a time, and run F with its per-test timeout. Record the test that fails. Compare the outcome with the design's table: a removal the design expects to be pinned that fails no test gets a test in the same commit, and the others are listed in the pull request with the design's reason. (AC4; F)

## 5. Verification

- [x] 5.1 Run the type check, F, `npm test`, the docs test and `openspec validate record-launch-confirmation --strict`. Confirm that `npm test` fails only the 20 sandbox-limited tests of the base, and that the existing test files differ from the base only by additions and the two named assertions. Record the results for the pull request. (AC1; `npm run typecheck`, F, `npm test`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)

## Workflow follow-up

- Archive the change before the branch is first pushed.
- In the hosted matrix, run `bash .github/verify.sh checklist` and the packaged controls `sh tests/pinned-node.sh python3 tests/review-integration.py --case review` and `--case matching`, and record the results in the pull request.
