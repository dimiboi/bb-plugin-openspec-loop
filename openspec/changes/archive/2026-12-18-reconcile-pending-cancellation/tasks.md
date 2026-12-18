# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

## 1. Pending cancellation survives a crash

- [x] 1.1 Regression: enable the fake `Date` clock, `startedRun(t, true)`, and replace `f.stock.stop` with a function that counts calls, opens a gate and returns a never-resolving promise. Fire `f.api.stop("parent", id)` without awaiting it and await the gate. Restore a counting working `stock.stop` and leave the run `running`. Advance the clock 24 hours, `f.reload()`, and call `status` twice. Assert exactly one new stop request for the same run ID and `cancellation.state` `"acknowledged"`. Implement design.md Decision 1 and Decision 2. Verify: the new test passes, together with the existing stop and cancellation tests (`--test-name-pattern "stop|cancel"`).
- [x] 1.2 Controls, each a separate test:
  - Two concurrent `status` calls while an unexpired pending claim is held send nothing.
  - A run that became terminal while the request was pending clears the record with no request.
  - An acknowledged request for a still-running run is not resent by `status`, `stop` or `advance`.
  - A late response from a superseded request (hold the first `stock.stop` on a gate, let its claim expire, let a second request be acknowledged, then release the first) leaves the newer record unchanged.
  - A thrown stock error records `error` and leaves the request outstanding, and the next `status` re-sends it once.
  - Worker clearance stays refused throughout, and no other run is cancelled.

  Verify: these tests pass.

## 2. Status and docs

- [x] 2.1 Report `cancellation.state` in status and show `retry` only while the request is pending without an active claim. Update the `cancellation` paragraph in `docs/reference/status.md` per design.md Decision 3. Start with a failing regression using the harness fake `Date` clock. While an unexpired pending claim is held, assert `cancellation.state` is `pending` and `retry` is absent. After the claim expires, and separately after a thrown stock error, assert `retry` equals `bb openspec-loop stop <handoff> --json`. After acknowledgement, assert `state` is `acknowledged` and `retry` is absent. Verify: this regression, the docs test (`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`) and the status field test pass.

## 3. Check

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate reconcile-pending-cancellation --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
