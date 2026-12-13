# Tasks

## 1. Extract the disposable BB setup

- [ ] 1.1 Run the existing `npm run test:stock -- --case fresh` with the pinned Node runtime as a baseline. Extract shared instance setup, scoped CLI calls, package selection and cleanup from `tests/stock-integration.py`. Run the same command and confirm all its lifecycle and archive assertions pass through the shared setup.
- [ ] 1.2 Exercise partial startup and a caller exception after readiness. Assert the original error is retained, owned services terminate, and their ports close. Document the shared setup location and existing stock command in `CONTRIBUTING.md`.

## 2. Add the repeatable scripted trial

- [ ] 2.1 Add a seedable greeting repo, baseline plain-text test and prepared JSON flag change. Check two fresh seeds have identical baseline content and that the JSON acceptance check fails before Apply.
- [ ] 2.2 Provide the contributor trial command with scripted execution by default, selectable Loop source, and external report destination. Use the existing ACP fixture conventions. Verify both CLI outputs, one native archive invocation, archived artifacts, updated canonical specs and checkout release.
- [ ] 2.3 Generate the local JSON report from observed events and external assertions. Exercise two distinguishable package copies on the same fixture, an assertion failure, and a setup failure. Verify fixture and package identities, retained partial evidence, cleanup and absence of raw transcripts or credentials. Document and exercise the scripted command as written.

## 3. Add the opt-in parent wake-up probe

- [ ] 3.1 Add two single-child stock workflows and a parent assignment authorizing both. Implement the bounded first-child barrier and read BB history to establish ordering. With controlled events, verify that a missing completion, premature second dispatch, wrong parent, reused child or driver nudge cannot pass.
- [ ] 3.2 Implement explicit live selection, catalog preflight, timeout and excess-dispatch handling. Verify that ordinary test commands invoke zero paid models, an unavailable selection cannot trigger a substitute, and missing usage is reported as unavailable. Document the live command, prerequisites, model choices, bounds and interpretation in `CONTRIBUTING.md`.
- [ ] 3.3 Exercise the documented live command in a disposable instance with the selected economical parent and children. Inspect actual BB events, model selections, fixture outputs, intervention counts and teardown. Record whether the parent continued. Distinguish an observed behavioral failure from a blocked or inconclusive trial, and claim autonomous continuation only with the complete evidence chain.

## 4. Verify integration

- [ ] 4.1 Run the existing scripted stock matrix, the greeting control and the repository's documented development checks on the final candidate. Confirm CLI case selection, the normal scripted path and teardown still work. Include the live probe observation and any missing evidence in the verification report.
