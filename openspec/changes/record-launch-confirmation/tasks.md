# Tasks

Acceptance criteria:

- **AC1.** What is reserved, dispatched and cleared is unchanged, and so are saved attempt outcomes, refusal classes, messages, saved diagnostics and status values. Existing tests pass, and only the two assertions named in the design's section "Existing test assertions that change" are edited. Any other edit to an existing test stops the work.
- **AC2.** `launchHeld` is only ever `true`. `attachment.confirmed` is written only when the original launch's own read produced or matches the binding of an attempt with a grant. `launchUnconfirmed` derives the hold for `held` and `predecessor-held`, `attach` never deletes a launch fact, and the ignore-list contract cases pass unchanged.
- **AC3.** The race between the original launch's confirmation and the worker's first begin has a deterministic test and a passing control that assert the saved state and the grant count.
- **AC4.** Each term of `launchUnconfirmed` and each condition under which `confirmed` is written fails a test when removed, or the pull request records why its removal changes no decision: the saved shape only, or another fact that refuses the same transition first. The design's section "Which conditions the tests pin" lists the expected outcome.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test --test-timeout=120000 tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each numbered task is one commit. Every task runs locally, so the change is archived before the branch is first pushed. Hosted results go in the pull request description.

## 1. Base

- [ ] 1.1 Run F and `npm test` on the starting revision and record the counts for the pull request. Expected on Linux with the pinned Node: F passes 1156 of 1156, and `npm test` passes 1356 of 1376 with 20 failures in host, preflight, Git and process tests that the local sandbox limits. (AC1; F, `npm test`)

## 2. Pin the race on the current code

- [ ] 2.1 In `tests/delegation.test.ts`, add the race: an inspection binds the worker while the original launch reads its dispatch, the worker's first begin reads that row, and the original launch confirms the binding before the begin commits. The begin is refused with the compare's `EvidenceConflict` and grants nothing. The passing control is the repeated begin, granted once. Assert only the outcome, the saved clearance and the grant counts, not `launchHeld`, so the test passes before and after task 3.1. (AC3; F)
- [ ] 2.2 In `tests/delegation.test.ts`, pin the three conditions that decide whether an inspection's binding of an attempt with a grant is confirmed. No existing test fails when any of them is removed, on the starting revision or after task 3.1. For each, an inspection binds the worker first, and then: a later inspection (not the original launch) reads the same worker; the original launch's read does not match the binding; the original launch's read matches, but a conflicting dispatch observation is recorded. If the harness cannot reach one of these orderings, record why in the pull request. Each asserts that the completion's delegated transition is held: one execution, one dispatch and the handoff unchanged. The passing control is the original launch's matching read, after which the completion launches one successor. Assert the outcome, not `launchHeld`, so the tests pass before and after task 3.1. (AC4; F)

## 3. Launch confirmation as a fact

- [ ] 3.1 In `src/execution-record.ts`, make `launchHeld` `true` only and add `attachment.confirmed`. In `src/transition-policy.ts`, add `launchUnconfirmed` and use it in `held` and `predecessor-held`. In `attach` in `src/phase-execution.ts`, write `confirmed` with the original acknowledgement's attachment of an attempt with a grant, set it in the already-attached branch under the design's conditions, and stop writing `"inspection"`. Change the two assertions in "status racing original attachment" as the design states. Add a policy table case in `tests/transition-policy.test.ts`: an attached attempt with a grant and no `confirmed` refuses as `held` at advance and as `predecessor-held` at dispatch and clearance. Confirm with a search that no other file reads `launchHeld` as `"inspection"`. (AC1, AC2; F, "status racing original attachment", "a successor with late attachment has one exact parent handoff", task 2.1, the ignore-list contract cases)

## 4. Removal pass

- [ ] 4.1 Remove each term of `launchUnconfirmed` and each condition under which `attach` writes `confirmed`, one at a time, and run F with its per-test timeout. Record the test that fails. Compare the outcome with the design's table: a removal the design expects to be pinned that fails no test gets a test in the same commit, and the others are listed in the pull request with the design's reason. (AC4; F)

## 5. Verification

- [ ] 5.1 Run the type check, F, `npm test`, the docs test and `openspec validate record-launch-confirmation --strict`. Confirm that `npm test` fails only the 20 sandbox-limited tests of the base, and that the existing test files differ from the base only by additions and the two named assertions. Record the results for the pull request. (AC1; `npm run typecheck`, F, `npm test`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)

## Workflow follow-up

- Archive the change before the branch is first pushed.
- In the hosted matrix, run `bash .github/verify.sh checklist` and the packaged controls `sh tests/pinned-node.sh python3 tests/review-integration.py --case review` and `--case matching`, and record the results in the pull request.
