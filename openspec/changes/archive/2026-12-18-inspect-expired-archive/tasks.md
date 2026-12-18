# Tasks

Work on one task at a time, in order. Start each task with its failing regression and confirm it fails on the current code. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version` and the harness's fake clock for every time-based test.

When you report a phase result, prepare concise evidence and checks once. Then return the accepted result object to the workflow verbatim, without rewording it or adding fields.

## 1. Owner inspection after history expiry

- [x] 1.1 Regression: `closeFixture(t, "Archive")`, reserve an intent, `expire(stock, [h.run.id])`, then owner `status`. Today it fails with `UnknownRun` and observes nothing. Implement design.md Decision 1, so that with an archive outcome on disk and all workers and processes settled, status confirms and releases both holds. Verify: this test and the existing native-closeout and intent tests pass (`tests/native-closeout.test.ts`, `--test-name-pattern "intent|archive"`).
- [x] 1.2 Tests for the fallback's limits:
  - A stable inspection closes only by exact `resolve`.
  - A changed observation is rejected.
  - A live worker (`hooks.listed`) or process (`hooks.processes`) keeps both holds, with the specific blocker.
  - A transport timeout gives no fallback.
  - Conflicting run identity is refused.
  - `advance` and `reconcile()` never take the fallback.
  - Zero dispatches and zero archive gate calls throughout.

  Verify: these tests pass.
- [x] 1.3 Test and implement design.md Decision 2: with a deleted owner the hold stays, and another parent's start is refused with the specific message required by "A blocker with an archive intent has a deleted owner", without an owner inspection route. Verify: this test and the existing stale-release tests pass (`--test-name-pattern "stale|intent"`).

## 2. Process start-time parsing

- [x] 2.1 Unit tests for `running`, using its injectable reader, then implement design.md Decision 3. A live PID with an unparseable or differently formatted start time stays running. Two parseable, different start times count as exited. The same start time is running. Verify: `tests/host-detached.test.ts` passes.

## 3. Docs

- [x] 3.1 Document the expired-history inspection route and its blockers in `docs/guides/close-out.md` and `docs/reference/status.md`. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes.

## 4. Check

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate inspect-expired-archive --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
