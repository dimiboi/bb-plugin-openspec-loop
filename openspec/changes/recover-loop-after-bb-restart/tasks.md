# Tasks

## 1. Recover missed completions on plugin load

- [x] 1.1 Reproduce a lost callback in the execution and delegation tests. Save a terminal BB turn and acceptance with no Loop completion, load the plugin without parent activity and demonstrate the missing record and notice on the baseline.
- [x] 1.2 Register the listener first, then run one bounded pass over open handoffs using exact execution inspection. Verify the original attempt, end time, one owner notice, one existing preview and zero launches, archive reconciliations or releases. Test a running worker, an unavailable history alongside a recoverable delivery, a replaced attempt and disposal.
- [x] 1.3 Exercise both commit orders with barriers in the shared harness. Verify that inspection winning requires exact parent advance and a live callback winning can delegate once without a routine notice. Count sends and spawns across duplicate callbacks, reload, uncertain sends and competing Stop or closure.
- [x] 1.4 Update the progress guide and parent skill with the action after a recovered success and the limits of passive inspection. Link the “Recover missed completions on plugin load” requirement from the guide and check its examples against the notice and saved run in 1.2.

## 2. Prove interruption and settlement independently

- [x] 2.1 Reproduce the refused resume with the original interrupted turn and BB worker state `error/error` in lifecycle tests. Capture the retained claims and zero new attempts. Pair it with an ordinary settled worker and an unresolved restart continuation.
- [x] 2.2 Extend the structured read in `src/execution-evidence.ts` and retain the cause with the original completion. Test server and host-daemon restart attribution against the exact dispatch, accepted request and terminal turn. Reject manual stops, connection loss alone, intervening requests, incomplete history and conflicting or unrelated reasons.
- [x] 2.3 Share eligibility across cleanup, inventory, direct lookup and final recheck in `src/loop.ts`. Verify that only a proven interrupted error joins the existing eligible cases, cleanup can retire an inactive worker once, and changed evidence or ongoing work prevents unsafe cleanup.
- [x] 2.4 Exercise the full predecessor proof in `src/worker-settlement.ts` and the coordinator before resume and release. Verify one eligible replacement after proven retirement and retry closure. Inject a missing retry decision, a late dispatch, a changing queue or tail and live work. Assert a precise blocker, retained claims and no new decision, reservation, launch or release in each blocked case.
- [x] 2.5 Document the settlement checks in `docs/concepts.md` and the recovery guide. Check that the blocked examples from 2.4 identify the worker and missing evidence and that cleanup alone never authorizes progress.

## 3. Preserve the original grant through safe recovery

- [x] 3.1 Add failing delegation tests for a proven restart, then update completion handling in `src/phase-execution.ts`. Assert the preserved interruption, one notice, suspended grant and zero automatic retries. Verify that manual Stop, cancellation, closure and ambiguous interruption revoke the grant even if restart evidence arrives later.
- [x] 3.2 Carry only the existing grant through exact owning-parent resume. Recheck authority, settlement, inputs and decisions at the applicable transition gates. Prove one replacement Review and one delegated successor on fresh success, independent Review after interrupted edits, retained findings and no delegation for an ungranted delivery or a revoked grant.
- [x] 3.3 Race recovery against Stop and conflicting evidence before reservation, dispatch and clearance. Assert saved restrictions, no stale launch before dispatch commitment and no stale clearance after it. Confirm a compatible notice update still permits one eligible launch.
- [x] 3.4 Update `docs/reference/status.md`, the recovery guide and parent skill to distinguish suspension, revocation and explicit recovery. Link “Delegation after a worker interruption” from the status reference and verify that the same progress view reports the tested state and next action.

## 4. Prove both restart boundaries in disposable BB

- [x] 4.1 Extend the scripted fixtures and packaged runner with bounded pauses during Review and after BB success before Loop records it. Verify the passive parent, exact event sequence, journal gap, notice and launch counts before any reconciling command. Fail a missed pause, an intervening command or unavailable evidence. Verify teardown on success and failure.
- [x] 4.2 Restart the host daemon and server during cleared Review and compare with owner Stop and normal release. Check one interruption notice, held checkout and no successor before resume. Record actual retirement and retry evidence. Require one replacement Review and subsequent delegation only in the safely recovered granted case. Verify Stop remains parent-driven and fail with the missing proof if recovery is blocked.
- [x] 4.3 Restart only the server by orderly shutdown and forced termination in separate runs with the completion gap intact. Require passive recovery and one notice before exact advance, then one Apply, delegated Verify and Archive. Check four distinct launches. For both uninterrupted controls require four launches, three delegated transitions and only the Archive notice.
- [x] 4.4 For each completed delivery verify one native archive, separate parent confirmation, claim release and no surviving fixture processes. Document reproduction and passive evidence in `docs/contributor-trials.md`, link “Packaged recovery across BB restarts” and run `tests/docs.test.ts` to check all three new requirement links.

## 5. Verify the integrated candidate

- [x] 5.1 Run the hosted verification checklist in `CONTRIBUTING.md` on the final candidate and `openspec validate recover-loop-after-bb-restart --strict`. Record the BB versions and results, distinguishing the hosted baseline from the version used to reproduce the failures.

### Verification results

The original failures were reproduced with BB 0.52.1. All 25 workflow jobs passed in Linux containers using the hosted pins of BB 0.52.0, Node 26.15.1 and OpenSpec 2.3.0.

- On x86_64, the checklist and harness passed, including 1,429 unit tests and 196 harness tests. Strict change validation and all seven packaged restart cases also passed. The delayed parent exposed a race in the trial driver. Waiting for the parent to record the notice fixed the deterministic reproduction. The original intermittent failure lacked enough evidence to identify its cause.
- On ARM64, all 15 stock jobs and eight trial jobs passed. The three browser jobs used Chromium with a matching driver. The full matrix on hosted x86_64 runners remains unverified.
