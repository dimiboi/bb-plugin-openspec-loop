## 1. Targeted inspection only

- [x] 1.1 Add failing regressions in `tests/workflow.test.ts` on an expired archive run with a live owner and settled work: untargeted `api.status(owner)` with a single open row, an exact `api.start` replay, `api.resume(owner, id)`, a reconcile pass on an owner-stopped handoff, and `advance` after a mid-pass expiry each make zero observations, keep both holds and report a blocker naming the expired run. Confirm they fail on the current code.
- [x] 1.2 Add the `inspect` flag to `status` (design Decision 1), pass it from the CLI status command only when an ID is named, and make 1.1 pass. Keep a positive control: targeted status confirms a proven success and releases both holds, and full-history status, `advance` and background confirmation still release.

## 2. Resolve recheck before commit

- [x] 2.1 Add failing regressions: a `resolve` whose owner becomes deleted, or whose native process or worker becomes live, between inspection re-observation and commit keeps both holds and records no resolution. Confirm they fail on the current code.
- [x] 2.2 Recheck settlement and the live owner after re-observation in `resolve` (design Decision 2) and make 2.1 pass, with exact resolve of a stable discrepancy still closing.

## 3. Docs and verification

- [x] 3.1 Update `docs/guides/close-out.md` and `docs/reference/status.md` so expired-history inspection names the targeted status command and states that other paths keep the holds.
- [x] 3.2 Run `npm test`, `npm run typecheck`, the docs test and `openspec validate scope-expired-archive-inspection --strict`, with zero dispatches and zero archive gate calls in the new regressions. Prepare concise evidence and checks once and forward the accepted verdict object verbatim.
