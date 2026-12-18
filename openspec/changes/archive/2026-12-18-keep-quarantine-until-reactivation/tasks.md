# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. No quarantined handoff is stale

- [x] 1.1 Regressions for design.md Decision 1:
  - `lostResume(t)`, `f.expireLease(held.id)`, then `await f.reload().status("parent", held.id)` records the quarantine. Then `expire(f.stock, [f.r.workflowId])`, `deleteOwner(f.hooks)` and `startOther(f.reload())`: the start is refused naming the quarantine, the handoff stays open, and no history-free proof runs (count `hooks.listed` and process reads).
  - `closeFixture(t)`, `expire(f.stock, [f.h.run.id])`, with a `hooks.listed` wrapper that writes a quarantine onto the blocker on its first call: `startOther(f.api)` does not release it.
  - Control: an ordinary non-quarantined blocker with a deleted owner is still released after the proof.

  Implement Decision 1. Verify: these tests and the existing stale-release tests pass (`--test-name-pattern "stale"`).

## 2. Quarantine lifecycle

- [x] 2.1 Regressions for design.md Decision 2. With the fake `Date` and `closeFixture(t)`, hold `f.stock.launch` on a gate inside `f.api.resume("parent", f.r.id)`. Move the clock past the reservation's `leaseUntil` without editing the row, and run `f.reload().status` so the quarantine is recorded. Then:
  - Release the gate to the original launch. The verified acknowledgement binds the run, the quarantine stays with `restored`, and nothing launches.
  - Repeat, releasing the gate to `{ rejectedResume: "stock rejected the resume" }`. The predecessor is restored, and the quarantine stays with `restored` naming the rejection.

  Verify: these tests and the existing quarantine and journal tests pass (`--test-name-pattern "quarantin|journal|acknowledg"`).
- [x] 2.2 Regression for design.md Decision 3: `lostResume(t)`, expire the lease, `status`, mark the run succeeded, then an exact `advance` binds it with `restored`. Make `f.stock.history` throw during an explicit `resume`. The resume fails and the quarantine is unchanged. After restoring `stock.history`, an eligible `resume` commits, removes the quarantine and dispatches once. Verify: these tests pass.

## 3. Docs

- [x] 3.1 Update the quarantine sections in `docs/reference/status.md` and `docs/guides/close-out.md`: no quarantined handoff is stale, restored proof on every exact restoration, and removal only on a committed eligible resume. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate keep-quarantine-until-reactivation --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
