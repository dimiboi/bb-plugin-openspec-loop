# Tasks

## 1. Settle failed workers without another turn

- [ ] 1.1 Reproduce two archived Verify failures after an accepted Apply in the workflow harness. Give the first worker completed commands and the second no commands or clearance. Verify the current refusal and retain an idle-worker control.
- [ ] 1.2 Share the terminal failure proof across inventory, retry clearance and final recheck in `src/loop.ts` and `src/worker-settlement.ts`. Test matching and conflicting request, call, worker, turn and provider evidence. Require explicit legacy resume to reach fresh Verify without mutating either failed thread.
- [ ] 1.3 Account for earlier workers of replaced calls and record exact retry decisions. Test a queued retry, late restart, missing decline, live terminal, missing exit, changed history and detached process. Each must block clearance or release until its own evidence permits it.
- [ ] 1.4 Update the packaged Verify recovery cases to exercise real archived failures without synthetic IDLE turns and keep negative controls for uncertain work. Document the proof and its limits in `docs/concepts.md` and the resume guide. Run the focused cases including verify-only, verify-fallback, verify-settlement and missing-exit.

## 2. Preserve submission and retry evidence

- [ ] 2.1 Add transactional, versioned submission and recovery records in `src/handoffs.ts`. Test reopening prior databases and preserving legacy authority, original arguments, predecessor evidence, claims, decisions and pruning boundaries.
- [ ] 2.2 Route start, resume and advance through a shared reservation and dispatch transition. Persist a trusted acknowledgement before reading history. Inject crashes before dispatch, on either side of the remote call, after receipt and after binding. Assert at most one dispatch per reservation and no blind resend.
- [ ] 2.3 Reconcile late evidence using exact identity, predecessor and source checks in `src/stock.ts` and `src/loop.ts`. Test lost acknowledgements, mismatched hints, a moved parent, definitive rejection, delayed completion, initial abandonment and prohibited abandonment of a resume.
- [ ] 2.4 Reconstruct retry dispatches independently of clearance from call, replacement and request histories. Verify stable attribution after reload, duplicate events and pre-clearance failures. Update submission and automatic step descriptions in `docs/reference/status.md` and check against fixture output.

## 3. Enforce recovery policy and checkpoint selection

- [ ] 3.1 Pin automatic recovery authority only on new deliveries. Add transport classification and dispatch-time deferral in the coordinator and `src/workflow.ts`. Test structured errors, a matched DNS error without structured metadata, rate limits, ambiguous timeouts, authentication refusals, checker failures and misleading tool output.
- [ ] 3.2 Implement persistent deadlines and a three-successor budget. With a fake clock verify one, five and thirty minute minimum delays, longer provider waits, exhaustion, ambiguous dispatch charging, no reset on reload or explicit resume, and no budget charge for observation.
- [ ] 3.3 Reuse strict Verify checkpoint checks before dispatch and at first clearance. Verify unchanged Apply reaches fresh Verify, findings reach repair and re-verification, and changed inputs, permissions, answers or identity prevent stale reuse.
- [ ] 3.4 Preserve partial edits, previous findings and revision limits across interrupted Review, Revise, Apply and Repair. Update assignments and the resume guide. Test partial task completion, scope drift, saved verdict with lost return, fresh review and ordinary success without duplicate accepted work.

## 4. Reconcile independently of the parent

- [ ] 4.1 Register startup, worker event and scheduled checks in `server.ts` with bounded reads, batches and independent scheduling metadata. Test duplicate and missed signals, plugin reload, an offline host, a blocked read, clock changes and a sleep longer than the workflow deadline.
- [ ] 4.2 Connect eligible decisions to the shared submission path. Race the scheduler, manual resume, parent advance and delayed notifications in the harness. Verify one successor, stable evidence, no competing stock or provider retry and no clearance for stale workers.
- [ ] 4.3 Make stop durable before stock cancellation even during a peer archive hold. Test stop before dispatch, during launch, while offline and on late binding, plus external cancellation and archived or deleted owners. Require explicit eligible resume before new work.
- [ ] 4.4 Update the parent skill and progress guide with automatic limits, completion replay and owner actions. Verify launch receipts and completion handling against a missing parent wake-up and an already advanced run.

## 5. Recover archive holds and isolate uncertain work

- [ ] 5.1 Preserve native process and verification evidence across restart in the host contract, host checks and archive gate. Test PID reuse, older records, date rollover before authorization, interrupted release and a lost archive response. Assert zero repeat invocations after intent.
- [ ] 5.2 Apply the partial-history proof to targeted owner inspection of an expired archive run. Test proven success, stable discrepancy with exact resolution, changed observation, live worker, transport timeout and deleted owner. Verify claims remain protected whenever proof fails.
- [ ] 5.3 Persist quarantine and enforce it on launch, clearance, prepare, start and promotion. Test exact replay, symlink aliases, nested and shared paths, simultaneous admissions and unrelated work by the same parent. Test a start that meets a quarantined handoff whose predecessor run is unknown and whose owner was deleted: no stale release, the claim stays and the caller is pointed to inspection or resume. Verify only a disjoint workspace can proceed.
- [ ] 5.4 Update owner lookup and CLI reporting for multiple open records. Test targeted rechecks, ambiguous controls, explicit reactivation and competing active work. Document inspection, quarantine and rollback limits in the closeout guide and verify commands against the harness.

## 6. Explain what happens next

- [ ] 6.1 Expose recovery cause, checkpoint, remaining budget, deadline, protected resources and operator action alongside existing CLI status. Test legacy and unavailable evidence, stopped and exhausted states and repeated reads with zero dispatches. Update the status reference with examples.
- [ ] 6.2 Project saved recovery details through `src/closeout.ts` and `app.tsx`. Show recovery state only as detail under the unchanged single hold reason. Test owner filtering, unchanged hold precedence with quarantine, scheduled recovery and exhausted budget, invalidation, multiple rows, offline reads, redaction and disappearance on release. Update the progress guide and verify the card remains read-only.
- [ ] 6.3 Check the operator guides and parent skill against all modified requirements. Run the docs test on the working tree and on a disposable copy with this change archived, verifying that both sets of spec links resolve.

## 7. Verify end-to-end recovery

- [ ] 7.1 Exercise a disposable BB instance with scripted failures, suppressed parent completion handling and plugin restart. Verify original failure evidence, no worker-control workaround, one authorized successor, independent verification, one native archive and checkout release. Repeat with a competing stop and verify no later clearance.
- [ ] 7.2 On the final candidate use the pinned Node version and record `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test, `openspec validate recover-interrupted-delivery --strict` and the packaged stock matrix. Run stock cases individually in the foreground when needed. Keep all live checks isolated from the owner's BB installation.
