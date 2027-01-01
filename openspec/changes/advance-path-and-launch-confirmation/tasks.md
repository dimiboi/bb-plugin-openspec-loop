# Tasks

Acceptance criteria:

- **AC1.** What is reserved, dispatched and cleared is unchanged, and so are saved attempt outcomes, refusal classes, messages, saved diagnostics and status values. Existing tests pass, and only the two assertions named in the design's section "Existing test assertions that change" are edited. Any other edit to an existing test stops the work.
- **AC2.** `progress` evaluates the advance list, calls `qualifyAdvance` and commits through `reserveSuccessor`. `qualifyAdvance` makes the reservation's rows 5 to 15 in the inventory order. `resume` has no `advancing` parameter and no advance branch. `checkDelegation`, `checkDelegatedLaunch` and the clearance's predecessor block in `phaseStep` are unchanged.
- **AC3.** `launchHeld` is only ever `true`. `attachment.confirmed` is written only when the original launch's own read produced or matches the binding of an attempt with a grant. `launchUnconfirmed` derives the hold, `attach` never deletes a launch fact, and the ignore-list contract cases pass unchanged.
- **AC4.** Each boundary has a deterministic race test and an ordinary passing control that assert the saved state and the reservation, dispatch or grant count.
- **AC5.** Each external read in the design's inventory that this change moves or that no existing test pinned, the clearance's rows 7, 10 and 13, and each term of `launchUnconfirmed` fail a test when removed.

Focused check (F), run after every task with the pinned Node first on `PATH`:
`node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/delegation.test.ts tests/phase-execution.test.ts tests/lifecycle.test.ts tests/workflow.test.ts tests/transition-policy.test.ts`

Each numbered task is one commit: one call site or one concern. Every task runs locally, so the change is archived before the branch is first pushed. Hosted results go in the pull request description.

## 1. Base

- [ ] 1.1 Run F and `npm test` on the starting revision and record the counts for the pull request. Expected on Linux with the pinned Node: F passes 1156 of 1156, and `npm test` passes 1356 of 1376 with 20 failures in host, preflight, Git and process tests that the local sandbox limits. (AC1; F, `npm test`)

## 2. Pin the boundaries on the current code

These tests are additions in `tests/transition-policy.test.ts`, unless stated otherwise. Each must pass on the starting revision before any code moves. The design's section "Which reads the tests pin" lists the reads no existing test pinned. Each case places the condition where only the read it targets can refuse it, and asserts the state that tells that read apart from the next boundary's refusal.

- [ ] 2.1 Reservation. For a delegated completion, add one case per read with the condition present when the completion arrives: BB version, a competing turn on the predecessor (sole dispatch), frozen worker preferences, frozen skills, launch gate, delegated workspace identity, planning root, skill content and parent permission mode. Each asserts one execution (no successor reserved), one dispatch and the handoff unchanged. For the settled call window against the acceptance's call, add a case if the harness can settle a window for another call; otherwise record in the pull request why no ordering reaches it. Add the race: a competing turn appears after `progress`'s settlement and before the reservation's second settlement, from the `openspec` host read as in the review's race probe. On the parent path the competing worker stays live: `advance` throws "Cannot resume handoff …", with one execution and one dispatch. On the delegated path nothing is reserved, with the worker live and with it retired. Add the passing control: the same completion with every read passing reserves and dispatches one successor. (AC4, AC5; F)
- [ ] 2.2 Dispatch. For a reserved delegated successor, add one case per read of the delegated check, with the condition appearing after the executor's launch gate and permission-mode read: launch gate (saved diagnostic `Error: ` plus the gate text, and `launch` throws), delegated workspace identity, planning root, skill content, the call window and the predecessor's native permission. Add the race from the design's probe: the parent mode changes between the executor's read and the delegated check's read, which keeps the reservation with the diagnostic "Error: Parent permission mode changed after the previous launch.", sends the hold notice and dispatches nothing. Add the passing control: an unchanged mode dispatches once and records the predecessor's mode. Each asserts the submission state, the saved diagnostic, the hold notice and the dispatch count. (AC4, AC5; F)
- [ ] 2.3 Clearance. For a dispatched delegated successor, add one case per read of the delegated check, with the condition appearing after `live`'s launch gate read and before the delegated check: change it from the first worker-metadata read of the begin, as the review's gate probe does. Cases: launch gate, delegated workspace identity (message "The delegated workspace is missing or changed."), planning root, skill content and parent permission mode. Each asserts the refusal, `beginRefusal`, no `clearance`, an unchanged grant count and no host `snapshot` read during the refused begin. On the starting revision the gate case reads no snapshot, and with the delegated gate read removed it reads one. The race is the gate case itself. Add the passing control: an unchanged begin is granted once. (AC4, AC5; F)
- [ ] 2.4 Launch confirmation, in `tests/delegation.test.ts`. Add the design's probe: an inspection binds the worker during the original launch's read, the worker's first begin reads that row, and the original launch confirms the binding before the begin commits. The begin is refused with the compare's `EvidenceConflict` and grants nothing. The passing control is the repeated begin, granted once. Assert only the outcome and counts, not `launchHeld`, so the test passes before and after group 3. (AC3, AC4; F)

## 3. Launch confirmation as a fact

- [ ] 3.1 In `src/execution-record.ts`, make `launchHeld` `true` only and add `attachment.confirmed`. In `src/transition-policy.ts`, add `launchUnconfirmed` and use it in `held` and `predecessor-held`. In `attach` in `src/phase-execution.ts`, write `confirmed` with the original acknowledgement's attachment of an attempt with a grant, set it in the already-attached branch under the design's conditions, and stop writing `"inspection"`. Change the two assertions in "status racing original attachment" as the design states. Add a policy table case: an attached attempt with a grant and no `confirmed` refuses as `held` at advance and as `predecessor-held` at dispatch and clearance. Confirm with a search that no other file reads `launchHeld` as `"inspection"`. (AC1, AC3; F, "status racing original attachment", "a successor with late attachment has one exact parent handoff", the ignore-list contract cases)

## 4. Advance out of `resume`

- [ ] 4.1 Extract the reservation closure of `resume` into `reserveSuccessor`, unchanged, with its `EvidenceConflict` catch. `resume` calls it for its advance and resume forms. (AC2; F)
- [ ] 4.2 Add `qualifyAdvance` with rows 5 to 15. `progress` reads the fresh row, evaluates the advance list at the `resume` stage with `advanceForms.resume`, calls `qualifyAdvance` and `reserveSuccessor`, and launches. Remove `advancing` from `resume` with the branches the design lists. (AC2; F, group 2.1, "advance first wins one launch across coordinators", "callback first wins one launch across coordinators", "deletion of the delegated predecessor during reservation invalidates live proof", "advance: an acceptance superseded during settlement returns a report and reserves nothing", "a native denial discovered at advance is retained on its exact attempt without result replay", "an advance rechecks input drift observed during successor qualification")

## 5. Removal pass

- [ ] 5.1 For each read of `qualifyAdvance`, the settlement and denial in `progress`, the reads of `checkDelegation` at each of its three call sites, the dispatch's settlement, call window, native permission and inputs in `checkDelegatedLaunch`, the clearance's settlement and rows 7, 10 and 13, and each term of `launchUnconfirmed`: remove it and run F. Record the test that fails. A removal that fails no test gets a test in the same commit. Put the read-to-test table in the pull request description. (AC5; F)

## 6. Verification

- [ ] 6.1 Confirm that no contributor map or operator document names `advancing`, `launchHeld` or its values, so the maps stay as they are: `AGENTS.md`, `CONTRIBUTING.md`, `docs/design-principles.md`, `docs/reference/status.md`. Run the docs test. (AC1; `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`)
- [ ] 6.2 Run the type check, F, `npm test`, the docs test and `openspec validate advance-path-and-launch-confirmation --strict`. Confirm that `npm test` fails only the 20 sandbox-limited tests of the base, and that the existing test files differ from the base only by additions and the two named assertions. Record the results for the pull request. (AC1; `npm run typecheck`, F, `npm test`)

## Workflow follow-up

- Archive the change before the branch is first pushed.
- In the hosted matrix, run `bash .github/verify.sh checklist` and the packaged controls `sh tests/pinned-node.sh python3 tests/review-integration.py --case review` and `--case matching`, and record the results in the pull request.
