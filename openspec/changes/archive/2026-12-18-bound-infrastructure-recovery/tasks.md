# Tasks

Work on one task at a time, in order. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`. Use the harness's fake clock for every time-based test.

## 1. Guards

- [x] 1.1 Implement design.md Decision 1 in `classifyFailure`. Add table tests:
  - Other: "Authentication failed (401 Unauthorized): ENOTFOUND" without structured metadata; HTTP 403 with a transport code; an auth category with a transport token; a transport code with a conflicting non-transport HTTP status.
  - Infrastructure: the existing positive cases, and the synthetic real-outage shape, where the terminal turn has no error message, earlier provider errors are marked `willRetry`, and one terminal provider error carries the DNS signature in `detail`.
  - Other: a transport token only on a `willRetry` event, followed by a terminal authentication refusal.

  Verify: these tests pass.
- [x] 1.2 Implement `recoveryEligibility` from design.md Decision 2, evaluated fresh with no cached flag. Add tests:
  - Event reads fail, then succeed after a store reload: exactly one `eligible`.
  - Evidence changes or conflicts after a confirmed deferral (a different failed turn, signal or worker identity): `ineligible`, with a single deferral audit entry for the run.
  - A stop, a cancellation, a pending decision, an archive intent, a closed handoff and a handoff without the policy each give `ineligible`.

  Verify: these tests pass.

## 2. Budget and deadlines

- [x] 2.1 Implement design.md Decision 3 in `src/handoffs.ts` and `src/loop.ts`. Add fake-clock tests:
  - The first, second and third successors are `scheduled` until 1, 5 and 30 minutes after their failures, then `eligible`.
  - A structured provider delay longer than the minimum extends the due time.
  - After three dispatched slots, eligibility is `exhausted`.
  - An ambiguous dispatch (crash after the dispatch transaction) charges one slot and never a second.
  - A fake-clock advance well past ten minutes and the stock run deadline, then `advance`: recovery still requires fresh classification and settlement proof, the in-attempt clearance deadline is unchanged, and elapsed time alone never makes a non-infrastructure or unconfirmed failure eligible.
  - Crash after the `recovery` reserve and before dispatch: let the 60 s lease expire on the fake clock, then run plain `resume` and, separately, `resume --verify-only`. Assert at most one launch, the slot charged only when dispatched, eligibility rechecked before any recovery dispatch, a refused recheck restoring the predecessor and continuing ordinary routing, `--verify-only` completing only a Verify-entry reservation, and a named next action in status for the refused Apply-entry case. A repeated `advance` of the completed run changes nothing.
  - Input change between reserve and dispatch of an Apply-entry recovery, once through `advance` and once through an expired reservation completed by plain `resume`: refused with zero launches and no slot charged, predecessor restored.
  - A dispatched recovery whose stock resume is rejected (`rejectedResume` in `settle`) restores the predecessor binding and keeps its slot charged. Repeated `advance` plus rejection cycles stop at `exhausted` after three dispatched slots, with no fourth dispatch.
  - Store reload, a repeated `advance`, an explicit resume and an accepted phase result do not reset `used`.
  - Status and eligibility reads spend nothing.

  Verify: these tests pass.

## 3. Launch and checkpoints

- [x] 3.1 Implement design.md Decision 4 in `advance`. Add tests:
  - Run the eligible, replay and refusal cases below on a policy handoff with no prior `continuation`. Recovery leaves `continuation` absent and never sets `continuation.active`. The successor's live calls get clearance for every phase.
  - A handoff with an active automatic-revision continuation (an advance-reserved step run with `args.step` set) ends on a deferral. Recovery reserves one full-attempt successor with `args.step` cleared and `continuation.active` false, pushes the completed run onto `continuation.runs`, and the successor's live calls get clearance for every phase. A refusal before dispatch restores `args.step`, `continuation.active = true` and `continuation.runs`.
  - An eligible Apply deferral reserves and launches exactly one recovery successor with reason `recovery`.
  - A failed Apply with partial workspace edits (differing from the last accepted fingerprint) reserves and launches one recovery whose successor sees the interrupted-writer reassessment. Advance's accepted-fingerprint check does not refuse it.
  - An input change between reserve and dispatch refuses with zero launches and no slot charged.
  - Before the due time, status shows `recovery.kind: "scheduled"` with `dueAt` and the exact `advance` command, and nothing launches.
  - When exhausted, status shows owner action and the original failures.
  - Replaying the same completed run launches nothing more.
  - Eligibility re-evaluated at dispatch refuses after a mid-way evidence change, with zero launches. After the refusal the record is bound to the predecessor run, no successor names the completed run as its predecessor (and `continuation.runs`, where present, does not contain it), and `recoveryBudget` equals its value before the reservation. Status then names ordinary resume, an explicit owner resume proceeds without spending a slot or launching the refused recovery, and a later `advance` of the same run re-evaluates fresh eligibility.
  - A failed recovery successor ends its attempt, and the next one needs a fresh decision.

  Verify: these tests pass, together with the existing advance, journal and deferral tests.
- [x] 3.2 Implement design.md Decision 5. Add tests:
  - A Verify deferral with an unchanged accepted Apply launches a successor entering fresh independent Verify.
  - Its findings reach repair and re-verification.
  - Changed inputs, permissions, answers or identity each refuse direct entry at first clearance.

  Verify: these tests pass, together with the existing Verify-only tests.

## 4. Docs and check

- [x] 4.1 Update `docs/reference/status.md` (including the `deferral` row and owner guidance) and `docs/guides/review-repair-resume.md` per design.md Decision 6. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and the status-reference field test pass.
- [x] 4.2 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate bound-infrastructure-recovery --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
