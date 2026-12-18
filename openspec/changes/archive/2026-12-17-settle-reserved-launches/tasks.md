# Tasks

Work on one task at a time, in order, starting with the failing regression. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`.

## 1. Reproduce

- [x] 1.1 In `tests/workflow.test.ts`, add a regression next to the existing journal crash tests. Using `closeFixture(t)`: `const crash = f.injectCrash("before dispatch")`, fire `f.api.resume(f.r.owner, f.r.id).catch(() => {})`, `await crash.reached`, `crash.restore()`, `f.expireLease(f.r.id)`, set `f.hooks.queue = id => id === "child" ? [{ kind: "retry" }] : []`, then `await f.reload().resume(f.r.owner, f.r.id)`. Assert a refusal naming the unsettled worker, zero new stock launches and a stored record deep-equal to before. Then clear the queue, resume again and assert exactly one launch, then a further resume launches nothing. Add equivalent tests for a `--verify-only` reservation and an advance reservation. Verify: run against the current code, the refusal assertions fail because one run is launched. Record that output before changing `src/`.

## 2. Fix

- [x] 2.1 Apply design.md Decisions 1 and 2 in `completeUnbound` in `src/loop.ts`. Verify: the 1.1 tests pass. Existing tests for changed inputs after advance, the Verify checkpoint gate, a mismatched resume form, a changed workflow source, a moved parent, and the `dispatching` and `acknowledged` journal cases still pass unchanged.

## 3. Check the increment

- [x] 3.1 On the final working tree, run and record `npm test`, `npm run typecheck`, `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` and `openspec validate settle-reserved-launches --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
