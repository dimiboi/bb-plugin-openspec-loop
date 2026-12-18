# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. Stale release never frees uncertain work

- [x] 1.1 Regressions for design.md Decision 3, with a live owner and stock reporting a run in the resume chain as definitively unknown. A start by another parent that this claim refuses must not release the handoff: it stays open, the start is refused with the inspection or resume route, and no history-free proof runs (count the proof's worker and process reads).
  - **Must fail on current code first:** a quarantined handoff whose run was bound for inspection through restored proof (`workflowId` set, an unknown run in its chain). Current code releases it. Assert it stays open, no proof runs, and the refusal names the quarantine reason and the owner status or resume route.
  - **Regression guards that already pass on current code** (`workflowId` is cleared while unbound, so the unknown-run trigger is not evaluated): a resume submission that is `dispatching` with no acknowledgement (the lost-resume fixture used by the held-submission tests), and one that is `acknowledged` but not bound. Each stays open with no proof run, and the refusal is the ordinary claim conflict naming the owner status command. Run each with the lease expired and a read recorded, the lease expired and no read yet, and the lease not expired. Record in the task result that these passed before the change.
  - **Deleted owner, unchanged:** a quarantined or unbound-`dispatching` handoff whose owner was deleted is still released as `stale-released` after the existing history-free proof, so the existing deleted-owner test keeps passing.

  Implement Decision 3 (the live-owner guard in `releaseStale`) and the Decision 1 recording. Verify: these tests and the existing stale-release tests pass (`--test-name-pattern "stale"`).

## 2. Recording and enforcement

- [x] 2.1 Tests for design.md Decision 1:
  - An expired `dispatching` submission rechecked by `status`, by an exact-ID `advance` with no matching evidence, and by `reconcile()` is quarantined exactly once, with reason and missing evidence. The quarantine survives `f.reload()`.
  - An acknowledgement whose run is in another environment is quarantined as `conflicting-identity`.

  Verify: these tests pass with the existing journal and held-submission tests (`--test-name-pattern "journal|held|acknowledg"`).
- [x] 2.2 Tests for design.md Decision 2:
  - A quarantined handoff gets no phase clearance.
  - `advance`, a due infrastructure recovery and `reconcile()` launch nothing for it.
  - Status reports `quarantine` and keeps the archive hold, checkout and change claims.

  Verify: these tests pass.
- [x] 2.3 Tests for design.md Decision 4:
  - A later exact completion notice binds the run for inspection, records `quarantine.restored` and launches nothing.
  - Explicit `resume` refuses with the quarantine reason before restoration, and after restoration removes the quarantine and proceeds under its guards.

  Verify: these tests pass.

## 3. Docs

- [x] 3.1 Document `quarantine` in `docs/reference/status.md`, and the quarantine route, the stale-release exclusion and reactivation in `docs/guides/close-out.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate quarantine-uncertain-delivery --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
