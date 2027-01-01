# Tasks

Acceptance criteria:

- **AC1.** What is reserved, dispatched and cleared is unchanged, and so are saved attempt outcomes, refusal classes, messages, saved diagnostics and status values. Existing tests pass, and only the two assertions named in the design's section "Existing test assertions that change" are edited. Any other edit to an existing test stops the work.
- **AC2.** One function, `collect`, holds the external reads of the reservation, dispatch and clearance boundaries in the design's inventory order. `checkDelegation`, the inline predecessor block of `phaseStep` and the evidence half of `checkDelegatedLaunch` are gone.
- **AC3.** `progress` evaluates the advance list, calls `collect` and commits through `reserveSuccessor`. `resume` has no `advancing` parameter and no advance branch.
- **AC4.** `launchHeld` is only ever `true`. `attachment.confirmed` is written only when the original launch's own read produced or matches the binding of an attempt with a grant. `launchUnconfirmed` derives the hold, `attach` never deletes a launch fact, and the ignore-list contract cases pass unchanged.
- **AC5.** Each boundary has a deterministic race test and an ordinary passing control that assert the saved state and the dispatch, reservation or grant count.
- **AC6.** Each read that `collect` keeps, the clearance's acceptance-input and native-permission checks, and each term of `launchUnconfirmed` fail a test when removed.
- **AC7.** `AGENTS.md` and `docs/design-principles.md` name the collector.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each numbered task is one commit: one call site or one concern. Every task runs locally, so the change is archived before the branch is first pushed. Hosted results go in the pull request description.

## 1. Base

- [ ] 1.1 Run F and `npm test` on the starting revision and record the counts for the pull request. Expected on Linux with the pinned Node: F passes 1156 of 1156, and `npm test` passes 1356 of 1376 with 20 failures in host, preflight, Git and process tests that the local sandbox limits. (AC1; F, `npm test`)

## 2. Pin the boundaries on the current code

These tests are additions. Each must pass on the starting revision before any code moves. The design's inventory names each read. The removal pass in a scratch prototype found the reads below pinned by no test in F, because a later boundary refuses the same condition and the existing tests assert only the dispatch count.

- [ ] 2.1 Reservation, in `tests/transition-policy.test.ts`. For a delegated completion, add one harness case per read, with the condition present when the completion arrives: BB version, a competing turn on the predecessor (sole dispatch), frozen worker preferences, frozen skills, launch gate, delegated workspace identity, planning root, skill content and parent permission mode. Each asserts that no successor is reserved (one execution), one dispatch, and the handoff unchanged. For the settled call window against the acceptance's call, add a case if the harness can settle a window for another call; otherwise record in the pull request why no ordering reaches it. Add the race: a competing turn appears after `progress`'s settlement and before the reservation's second settlement, on both paths, reserves nothing. Add the passing control: the same completion with every read passing reserves and dispatches one successor. (AC5, AC6; F)
- [ ] 2.2 Dispatch, in `tests/transition-policy.test.ts`. For a reserved delegated successor, add one case per read of the delegated check with the condition appearing after the executor's launch gate and permission-mode read: launch gate (saved diagnostic `Error: ` plus the gate text, and `launch` throws), delegated workspace identity, planning root, skill content, the call window and the predecessor's native permission. Add the race from the design's probe: the parent mode changes between the executor's read and the delegated check's read, which keeps the reservation with the diagnostic "Error: Parent permission mode changed after the previous launch.", sends the hold notice and dispatches nothing. Add the passing control: an unchanged mode dispatches once and records the predecessor's mode. Each asserts the submission state, the saved diagnostic, `holdNotice` and the dispatch count. (AC5, AC6; F)
- [ ] 2.3 Clearance, in `tests/transition-policy.test.ts`. For a dispatched delegated successor, add one case per read of the delegated check with the condition appearing after dispatch and before its first begin: launch gate (assert no host `snapshot` read during the refused begin), delegated workspace identity (message "The delegated workspace is missing or changed."), planning root, skill content and parent permission mode. Add the race: the parent mode changes during the clearance's predecessor settlement, and the begin is refused. Add the passing control: an unchanged begin is granted once. Each asserts `beginRefusal`, `clearance` and the grant count. (AC5, AC6; F)
- [ ] 2.4 Launch confirmation, in `tests/delegation.test.ts`. Add the design's probe: an inspection binds the worker during the original launch's read, the worker's first begin reads that row, and the original launch confirms the binding before the begin commits. The begin is refused with the compare's `EvidenceConflict` and grants nothing. The passing control is the repeated begin, granted once. Assert only the outcome and counts, not `launchHeld`, so the test passes before and after group 3. (AC4, AC5; F)

## 3. Launch confirmation as a fact

- [ ] 3.1 In `src/execution-record.ts`, make `launchHeld` `true` only and add `attachment.confirmed`. In `src/transition-policy.ts`, add `launchUnconfirmed` and use it in `held` and `predecessor-held`. In `attach` in `src/phase-execution.ts`, write `confirmed` with the original acknowledgement's attachment of an attempt with a grant, set it in the already-attached branch under the design's conditions, and stop writing `"inspection"`. Change the two assertions in "status racing original attachment" as the design states. Add a policy table case in `tests/transition-policy.test.ts`: an attached attempt with a grant and no `confirmed` refuses as `held` at advance and as `predecessor-held` at dispatch and clearance. Confirm with a search that no other file reads `launchHeld` as `"inspection"`. (AC1, AC4; F, "status racing original attachment", "a successor with late attachment has one exact parent handoff", the ignore-list contract cases)

## 4. The collector, one boundary at a time

- [ ] 4.1 Clearance: add `collect` with the clearance steps and its `delegation` step, and call it from the new-clearance branch of `phaseStep`. Delete the inline predecessor block. Rows 10 and 13 stay in `phaseStep` and read the bundle. (AC2; F, group 2.3, "a competing turn on a delegated predecessor is the successor's saved begin refusal", "a dispatched successor requires its exact settled BB predecessor before clearance", "ordinary Verify refuses implementation drift after its successor is dispatched", "a late Verify denial prevents Archive clearance")
- [ ] 4.2 Dispatch: `checkDelegatedLaunch` keeps the dispatch list's delegated entries and calls `collect(r, "dispatch", …)`. (AC2; F, group 2.2, "delegated transition rechecks" cases, "a late competing turn on a delegated predecessor is the successor's saved diagnostic", "deletion of the delegated predecessor during dispatch invalidates live proof")
- [ ] 4.3 Extract the reservation closure of `resume` into `reserveSuccessor`, unchanged, with its `EvidenceConflict` catch. `resume` calls it for both its forms. (AC3; F)
- [ ] 4.4 Reservation: add the reservation steps to `collect`. `progress` reads the fresh row, evaluates the advance list at the `resume` stage with `advanceForms.resume`, calls `collect` and `reserveSuccessor`, and launches. Remove `advancing` from `resume` with the branches the design lists. Delete `checkDelegation`, whose last caller is gone. (AC2, AC3; F, group 2.1, "advance first wins one launch across coordinators", "callback first wins one launch across coordinators", "deletion of the delegated predecessor during reservation invalidates live proof", "advance: an acceptance superseded during settlement returns a report and reserves nothing", "a native denial discovered at advance is retained on its exact attempt without result replay", "an advance rechecks input drift observed during successor qualification")

## 5. Removal pass

- [ ] 5.1 For each step of `collect` at each boundary, for rows 10 and 13 of the clearance, and for each term of `launchUnconfirmed`, remove it and run F. Record the test that fails. A removal that fails no test gets a test in `tests/transition-policy.test.ts` in the same commit. Put the read-to-test table in the pull request description. (AC6; F)

## 6. Maps and verification

- [ ] 6.1 Name `collect` next to the transition policy in the "Which row facts let a completed phase reserve, dispatch or clear its successor" row of `AGENTS.md` and in the "Give each state transition one owner" bullet of `docs/design-principles.md`, as the one place that reads a boundary's external evidence. (AC7; `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)
- [ ] 6.2 Run the type check, F, `npm test`, the docs test and `openspec validate one-evidence-read-per-boundary --strict`. Confirm that `npm test` fails only the 20 sandbox-limited tests of the base, and that the existing test files differ from the base only by additions and the two named assertions. Record the results for the pull request. (AC1; `npm run typecheck`, F, `npm test`)

## Workflow follow-up

- Archive the change before the branch is first pushed.
- In the hosted matrix, run `bash .github/verify.sh checklist` and the packaged controls `sh tests/pinned-node.sh python3 tests/review-integration.py --case review` and `--case matching`, and record the results in the pull request.
