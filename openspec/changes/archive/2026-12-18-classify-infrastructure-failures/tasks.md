# Tasks

Work on one task at a time, in order. Use several short foreground commands. For example, run `tests/workflow.test.ts` with `--test-name-pattern`. Mark a task `[x]` only after its own verification passes. Leave unrelated uncommitted work untouched. Use the Node version in `.node-version`.

## 1. Policy

- [x] 1.1 Implement design.md Decision 1. Add tests:
  - A new start records `recovery: { version: 1 }`, and resume and advance successors copy it.
  - A legacy record without it gains nothing on status, resume, advance, close or store reopen.

  Verify: these tests pass, together with the existing start, resume and journal tests.

## 2. Classifier

- [x] 2.1 Implement `classifyFailure` from design.md Decision 2 in `src/worker-settlement.ts`. Add table tests:
  - Infrastructure: a structured `providerCode` `ECONNRESET`, a structured `httpStatusCode` 429, and `ENOTFOUND` in the matched terminal provider error without structured metadata.
  - Other: structured HTTP 500, a structured authentication category with HTTP 401, `ETIMEDOUT` or an unexplained timeout, an authentication refusal, owner cancellation, a structured-output or checker failure, `ENOTFOUND` appearing only in tool output or model text, and two candidate failed turns.

  Verify: the table tests pass.

## 3. Deferral

- [x] 3.1 Implement design.md Decisions 3 and 4 in `src/workflow.ts` and `src/loop.ts`. Add workflow harness tests:
  - With the policy, an Apply call failing with `ENOTFOUND` ends the attempt with no immediate retry worker, the reconfirmed `deferral` step appears in status with `kind`, `reason`, `call`, `worker`, `signal`, `confirmed` and `at`, and the revision and finding counters are unchanged.
  - Without the policy, the same failure gets the existing single retry.
  - With the policy, a non-transport failure gets the existing retry.
  - With the policy, a stock error containing `ENOTFOUND` that coordinator reconfirmation cannot attribute, such as a system error carrying tool output, ends the attempt with an unconfirmed `deferral` step (`confirmed: false` and an `unconfirmed` field naming why, with `reason` still describing the deferral), unchanged disposition and ordinary owner resume. A `Structured output failed` error containing the token gets the existing retry.

  Verify: these tests pass, together with the existing automatic retry tests.
- [x] 3.2 In `docs/reference/status.md`, document the `deferral` step kind with its `signal`, `confirmed` and `unconfirmed` fields, and rewrite the "Each call gets one retry…" paragraph. In `docs/reference/phases.md`, rewrite the "Failed call" bullet. State that under a pinned recovery policy a classified transport failure is deferred: no fresh worker starts, the attempt stops, and the owner resumes ordinarily. Report a deferral step as progress, with the stop and the resume as today. Verify: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts` passes, and so does the status-reference field test. No status key is added.

## 4. Check the increment

- [x] 4.1 On the final working tree, run and record `npm test`, `npm run typecheck`, the docs test and `openspec validate classify-infrastructure-failures --strict`. All must pass. The packaged stock matrix and the disposable BB trial are deferred to the final recover-interrupted-delivery integration change.
