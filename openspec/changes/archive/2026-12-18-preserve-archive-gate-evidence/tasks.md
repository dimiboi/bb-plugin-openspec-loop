# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

When you report a phase result, prepare concise evidence and checks once. Then return the accepted result object to the workflow verbatim, without rewording it or adding fields.

## 1. Date refresh before intent

- [x] 1.1 Regression: a Verify-cleared Archive whose `authorize` runs 36 hours later on the fake clock. Today it fails with "Archive gates changed before invocation". Implement design.md Decision 1: it refreshes, reserves exactly one intent with the new destination, and the helper is invoked once. Add the host-level `prepareIntent` comparison test. Verify: these tests pass, together with the existing Archive clearance and native-closeout tests (`tests/native-closeout.test.ts`, `--test-name-pattern "Archive|archive"` on `tests/workflow.test.ts`).
- [x] 1.2 Tests:
  - A refresh refuses with zero intents and zero invocations when any assessed input differs. Cover the verified snapshot, the plan digest, the main-spec digest and the planning root.
  - After an intent is recorded, moving the clock forward a day keeps status, observe and `archive-info` on the original destination, with zero gate and prepare calls.

  Verify: these tests pass.

## 2. Native process identity

- [x] 2.1 Host tests first, then implement design.md Decision 2 in the host contract and host. A live PID with a different start time is exited, a different boot identity is exited, the same identity is running, and an unreadable identity is running. Verify: the host tests pass (`tests/host-detached.test.ts` or a new focused host test).
- [x] 2.2 Loop tests: `authorize` records `nativeProcess` before the intent reservation commits. A recorded identity whose PID now belongs to another process lets settlement and release proceed. The same identity keeps both holds. Verify: these tests and the existing close and process tests pass (`--test-name-pattern "process|close"`).

## 3. Docs

- [x] 3.1 Document the date refresh rule and the recorded native process identity in `docs/reference/status.md` and the archive section of `docs/guides/close-out.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate preserve-archive-gate-evidence --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
