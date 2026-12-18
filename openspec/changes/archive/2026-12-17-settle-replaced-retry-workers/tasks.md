# Tasks

Work on one task at a time, in order, starting with the failing regression in 1.1. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`, not one long command. Mark a task `[x]` only after its own verification passes. Leave the uncommitted changes from the archived settle-interrupted-workers increment and the uncommitted planning edits under `openspec/changes/recover-interrupted-delivery/` untouched. Use the Node version in `.node-version`.

## 1. Reproduce

- [x] 1.1 In `tests/workflow.test.ts`, next to "retry clearance is pending while the earlier worker settles and then granted", add a regression. After `run.fail(first.call, ...)`, register an earlier worker of the same call that a restart replaced: `f.workers.set("earlier", { callId: first.call.id, runId: run.history.run.id, archived: true })`. Give it a queued retry with `f.hooks.queue = id => id === "earlier" ? [{ kind: "retry" }] : []`. Spawn the Apply retry and request `begin`. Assert pending with the store unchanged. Then clear the queue and assert clearance is granted. With the failure time more than 10 minutes in the past, assert the queued case is denied with a diagnostic naming the `earlier` worker and the call. Add a queue-empty success control that grants clearance. Verify: run alone against the current code, the queued case fails because clearance is granted, and the control passes. Record that output in your report before changing `src/`.

## 2. Fix

- [x] 2.1 Apply design.md Decisions 1 and 2 in `retryGate` in `src/loop.ts`: check every worker stock attributes to the earlier call, including archived replacements and calls with zero `providerRetryAttempts`, and name the unsettled worker in the reason. Verify: the 1.1 tests pass, and so do the existing "retry clearance" tests and the blocked-verdict retry tests.

## 3. Check the increment

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and `openspec validate settle-replaced-retry-workers --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
