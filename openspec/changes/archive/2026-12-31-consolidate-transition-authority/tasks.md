# Tasks

Acceptance criteria:

- **AC1.** Behaviour is unchanged. Existing tests pass without edits, and saved records, status fields and error classes stay the same.
- **AC2.** Each launching boundary evaluates exactly the facts in the design inventory, in the current order, from `src/transition-policy.ts`.
- **AC3.** The reservation, dispatch and clearance commits evaluate the policy on the fresh row inside their transaction, and no caller repeats those checks.
- **AC4.** Each policy fact is pinned by a test that fails when the fact is removed.
- **AC5.** The compare-and-swap ignore list is pinned by a contract test.
- **AC6.** The sole-dispatch predicate lives in the policy, and settlement evaluates it at the same point as before, with the same error and wrapping. A test pins the saved diagnostic and begin refusal.
- **AC7.** The contributor maps name the policy module.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each task is one commit and one call-site move. If an existing test must change, stop and report a behaviour difference.

## 1. Guard rails first

- [x] 1.1 Record the base: run the full suite and F on the starting revision and keep the pass counts for the pull request. (AC1; `npm test`, F)
- [x] 1.2 Add `tests/transition-policy.test.ts` with the ignore-list contract from the design, driven through the store against the current code: each field against the reservation, dispatch and clearance commits, for parent and delegated transitions. Assert the saved row and the dispatch or grant count. The test must pass before any code moves. (AC5; F)

## 2. Policy module

- [x] 2.1 Create `src/transition-policy.ts` with the fact predicates and the boundary table from the inventory. Move `matchesPhaseDispatch` into it unchanged and re-export it from `src/handoffs.ts`. No call site changes yet. (AC2; type check, F)
- [x] 2.2 Move `requireDelegation` into the policy as the delegated fact group, and re-export it from `src/handoffs.ts`. No call site changes yet. (AC2; F)
- [x] 2.3 Move `destination`, `verdict`, `transition`, `checkVerdict` and `currentAcceptance` into the policy, and re-export the first four from `src/loop.ts` so `tests/workflow.test.ts` keeps its imports. (AC1, AC2; type check, F)

## 3. One call-site move per task

- [x] 3.1 `progress`: replace its acceptance and destination checks with `successor`. Keep the report forms: plain report, report with settlement inspection, missing-acceptance diagnostic and `reconcileIntent`. (AC2; F, `tests/workflow.test.ts` advance cases)
- [x] 3.2 `progress`: replace its row checks before and after settlement with `mayAdvance(…, "progress")` and `mayAdvance(…, "settled")`. (AC2; F)
- [x] 3.3 `resume` with `advancing`: replace the entry, quarantine, decision and acceptance guards with `mayAdvance(…, "reserve-ready")`. (AC2; F)
- [x] 3.4 Reservation commit: add the store method `reserveAdvance` that evaluates `mayAdvance(fresh, …, "reserve")` inside the transaction. Move the `advancing` guard out of the `resume` callback, and remove `requireDelegation` from `reserveAttempt`. Keep the `Error` and `EvidenceConflict` forms that `resume` catches. (AC3; F, "deletion of the delegated predecessor during reservation", "advance first wins one launch across coordinators", "callback first wins one launch across coordinators")
- [x] 3.5 `launch` and `checkDelegatedLaunch`: evaluate `mayDispatch(…, "launch")` and `mayDispatch(…, "delegated-launch")` on the rows each reads today. (AC2; F, "Stop during qualification", "Stop during reserved")
- [x] 3.6 Dispatch commit: replace the inline checks in `dispatch` with `mayDispatch(fresh, "dispatch", …)`. Keep the compare, the permission-mode argument and the peer check in the store. (AC3; F, "deletion of the delegated predecessor during dispatch", "Delegated dispatch checks the shared archive root at commit", "Explicit dispatch checks the shared archive root at commit")
- [x] 3.7 `live` and `phaseStep`: evaluate `mayClear(…, "live")` for every phase call and `mayClear(…, "clear-ready")` for a new clearance. (AC2; F, "owner stop blocks clearance and starts no successor", "quarantine refuses clearance and retains its checkout claim after reload")
- [x] 3.8 Clearance commit: add the store method `grantClearance` that evaluates `mayClear(fresh, proof, "clear")` inside the transaction, and remove `requireDelegation` from the `phaseStep` callback. Leave `opened`, result acceptance, archive `reserve` and `retainDrift` on `updatePhase`. (AC3; F, "deletion of the delegated predecessor during clearance", "queued clearance tolerates only concurrent matching dispatch evidence")
- [x] 3.9 `checkDelegation`: remove its row half, which the pre-reservation, pre-dispatch and clearance moves now evaluate at the same points, and keep the launch gate, identity, planning root, skill and permission-mode reads. (AC2, AC3; F, "delegated transition rechecks" cases)
- [x] 3.10 Trigger filter in `inspect`: evaluate the `trigger` boundary list. (AC2; F, "status racing original attachment", "retirement with only the exact original turn preserves delegated dispatch")
- [x] 3.11 Status projection: move `continuation` into the policy unchanged and build its terms from the shared predicates where they are identical. Leave its projection-only terms as they are. (AC1, AC2; F, "status racing original attachment", "a successor with late attachment has one exact parent handoff")
- [x] 3.12 Settlement: `checkWorker` evaluates `soleDispatch` at the point where it refused before, for the first attempt of a delegated chain. `releaseProof` and its callers keep the `"delegated"` purpose. Pin the saved diagnostic and the begin refusal. (AC6; F, "delegated transition rechecks second turn", "late competing turn", "retired competing turn")
- [x] 3.13 Remove the now unused `requireDelegation` re-export and its import in `src/loop.ts`. Confirm with a search that no file outside the policy lists a launching fact a second time. (AC3; type check, F)

## 4. Pin every fact

- [x] 4.1 For each fact in each boundary list, remove it from the policy and run F. Record the test that fails. For a fact that no test pins, add a test in `tests/transition-policy.test.ts`: as a policy table case where the row alone decides, and as a store or harness case where a commit decides. Put the fact-to-test table in the pull request description. (AC4; F)
- [x] 4.2 Add policy table cases for each asymmetry the design marks unexplained, so that the current choice is visible and an accidental change fails. (AC1, AC4; `tests/transition-policy.test.ts`)

## 5. Maps and verification

- [x] 5.1 Add the policy module and its test to the task table in `AGENTS.md`, the source map in `CONTRIBUTING.md` and the "Safety and concurrency code" section of `docs/design-principles.md`. (AC7; `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)
- [x] 5.2 Run, in the hosted verification matrix, `bash .github/verify.sh checklist` and the packaged controls `sh tests/pinned-node.sh python3 tests/review-integration.py --case review` and `--case matching`. Confirm that the existing test files are unchanged against the base and record the results in the pull request. (AC1; checklist, packaged controls)
