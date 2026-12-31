# One transition policy for launching commits

## Context

A launching action is anything that lets a completed phase start its successor: reserving the successor, dispatching it to BB and granting its worker the first clearance. Each action reads facts about the handoff before an external call and commits a write in an immediate transaction. The commit compares the fresh row with the row the caller read (`sameRow` in `src/handoffs.ts`). Some fields are left out of that compare so that concurrent bookkeeping does not refuse a valid action. A fact that is left out has to be checked explicitly on the fresh row.

The facts are listed today in `progress`, the `advancing` branches of `resume`, `requireDelegation`, `checkDelegation`, `checkDelegatedLaunch`, the `dispatch` transaction, the begin block of `phaseStep`, `matchesPhaseDispatch`, the trigger filter at the end of `inspect` and the status projection `continuation`. The inventory below records which of them checks which fact.

## Goals / Non-Goals

Goals: one pure module that holds the row predicates for each launching boundary. The three launching commits evaluate it on the fresh row. A test pins each fact, and a contract test pins the compare ignore list. Settlement stops carrying authority.

Non-goals: changing any outcome, saved field, status value or error class; closing any gap the inventory reveals; collecting external evidence once per boundary; taking advance out of `resume`; replacing the `launchHeld` inspection value; archive closeout, decisions, result acceptance and Stop cancellation.

## Fact inventory

### Boundaries

| Boundary | Code | Subject |
| --- | --- | --- |
| Completion trigger | Fresh-completion filter at the end of `inspect` in `src/phase-execution.ts`. It runs only when a settlement callback or the original acknowledgement passes `freshTrigger`. | The completed attempt |
| Progress | `progress` in `src/loop.ts`. `{ owner }` is the parent's `advance` (P). `{ early }` is the delegated trigger (D). | The completed attempt, still current |
| Pre-reservation | `resume` with `advancing`, up to `records.update`. Includes `checkDelegation` (D) and `releaseProof`. | The completed attempt, still current |
| Reservation commit | The `records.update` callback in `resume`, `writeChecked`, and `reserveAttempt` → `requireDelegation` (D). | The completed attempt, then the new successor |
| Pre-dispatch | `launch` in `src/loop.ts`, `launch` in `src/phase-execution.ts`, `checkDelegatedLaunch` (D). `completeUnbound` for recovery of an expired reservation. | The reserved successor and its predecessor |
| Dispatch commit | The `dispatch` transaction. | The reserved successor and its predecessor |
| Clearance | The begin block of `phaseStep` for a new clearance, with `live` in `src/loop.ts` and `live` in `src/phase-execution.ts`. | The dispatched successor and its predecessor |
| Clearance commit | `updatePhase` → `currentPhase` → `samePhase` → `matchesPhaseDispatch` on the read and fresh rows, `writeChecked`, and the callback's `requireDelegation` (D). | The dispatched successor and its predecessor |
| Status projection | `continuation` in `src/execution-record.ts`. | The current attempt |

### How to read the table

A cell names the function that explicitly checks the fact at that boundary. P or D limits the check to parent or delegated transitions. A cell without a prefix applies to both. An empty cell means that boundary does not check the fact. "Predecessor" means the completed run.

Every commit also refuses if a field other than the ignored ones changed since its caller's read. Such a fact is checked once, before the commit, and the compare then keeps it at that value. The table does not repeat this. Facts marked † are removed from the compare, so only an explicit check on the fresh row covers them. The ignore-list contract below covers both cases.

### Durable facts

| Fact | Trigger | Progress | Pre-reservation | Reservation commit | Pre-dispatch | Dispatch commit | Clearance | Clearance commit | Status |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Grant at admission (`request.continuePhases`) | | | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (explicit) |
| Predecessor carries the grant (`continuePhases`) | `inspect` | D `progress` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (suspended, current attempt) |
| Successor carries the grant | | | | | D `checkDelegatedLaunch` | | | | |
| Delegation revoked | | D `progress` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (revoked) |
| Handoff closed | | `progress`, twice | `resume`; D `checkDelegation` | `resume` callback | `launch` (loop), `completeUnbound`; D `checkDelegation` | `dispatch` | `live` (both) | `matchesPhaseDispatch` | `continuation` (ended) |
| Owner stop | | `progress`, twice | `resume`; D `checkDelegation` | `resume` callback | `launch` (loop), `completeUnbound`; D `checkDelegation` | `dispatch` | `live` (both) | `matchesPhaseDispatch` | `continuation` (revoked) |
| Quarantine † | | `progress` | `resume`, `releaseProof`; D `checkDelegation` | `resume` callback | D `checkDelegation`, D `releaseProof`; `completeUnbound` via `releaseProof` | `dispatch` (throws) | `live` (loop), `releaseProof` | `matchesPhaseDispatch` | `continuation` (suspended) |
| Archive intent | | D `progress` refuses; P `progress` routes to `reconcileIntent` | `resume` routes to `status`; D `checkDelegation` | | D `checkDelegation`; `completeUnbound` | | D `checkDelegation` | | `continuation` (ended) |
| Handoff outcome | | | | | | | `live` (loop) | `matchesPhaseDispatch` | |
| Exact current attempt | | `progress`, twice | `resume` | `resume` callback | `launch` (both) | `dispatch` | `live` (both) | `matchesPhaseDispatch` | |
| Predecessor is not Archive | `inspect` | D `progress`; P through `transition` | | | | | | | `continuation` (ended) |
| Predecessor completion kind | `inspect` (new, completed) | `progress` (P completed or failed, D completed) | `resume`; D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (any completion suspends) |
| Predecessor worker deleted † | `inspect` | | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | |
| Successor worker deleted † | | | | | | | `live` (executor) via `matchesDispatchTarget` | `matchesPhaseDispatch` | |
| Predecessor worker archived | `inspect` (fresh thread read) | | | | | | | | |
| Successor worker archived | | | | | | | `live` (executor), `matchesDispatchTarget` | `matchesPhaseDispatch` | |
| Predecessor launch held | `inspect` | | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (suspended, current attempt) |
| Current attempt diagnostic | | | | | | | | | `continuation` (suspended) |
| Predecessor cancellation | | `progress` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | D `requireDelegation` | `continuation` (revoked, current attempt) |
| Successor cancellation | | | | | | | `live` (executor) | `matchesPhaseDispatch` | |
| Bound run | | D `progress` (predecessor bound) | | callback clears it | | `dispatch` (unbound) | `live` (both, bound to successor) | `matchesPhaseDispatch` | |
| Saved denial | | `progress` | `resume`; D `checkDelegation` | | D `checkDelegation` | | D `checkDelegation` | | `continuation` (suspended) |
| Pending decision | | `progress`, twice (`decisionBlockingAttempt`) | `resume` (`decisionBlockingAttempt`) | | | | `phaseStep` (`decisionBlockingAttempt`) | | `continuation` (any decision without `reserved`) |
| Acceptance: exact, stop, blocker, destination | | `progress` (`currentAcceptance`, `checkVerdict`, `transition`, stop, denial, escalate, blocker) | `resume` (equals the acceptance `progress` read; refuses a checker-progress restart) | | D `checkDelegatedLaunch` (present) | | `phaseStep` for an advance (present, same attempt) | | |
| Pending revision | | `progress` | | | | | `phaseStep` | | |
| Predecessor dispatch observation | `inspect` (observed) | | D `checkDelegation` (observed, turn ID); D `checkWorker` (no conflict) | | D `checkDelegation`; D `checkWorker` | | D `checkDelegation`; D `checkWorker` | | |
| Successor dispatch observation | | | | | | | `live` (executor) via `matchesDispatchTarget` | `matchesPhaseDispatch`, then `samePhase` keeps the fresh merge | |
| Submission state and lease | | | | `reserveAttempt` writes a new journal | `launch` (executor, reserved); D `checkDelegatedLaunch` (advance, delegated); `completeUnbound` (expired, same form) | `dispatch` (reserved, lease when recovering, not dispatched, no completion) | | | |
| Peer archive hold (not on the row) | | | | `writeChecked` → `peer` (throws) | | `dispatch` → `peer` (records a diagnostic, keeps the reservation) | | `writeChecked` → `peer` (throws) | |

### External evidence

These facts come from BB or the host, not from the row. They stay with their boundaries in this change.

| Evidence | Progress | Pre-reservation | Pre-dispatch | Clearance |
| --- | --- | --- | --- | --- |
| BB version and OpenSpec CLI | | `resume` (`qualifySubmission`, host `openspec`) | `completeUnbound`; decision launches | decision clearance |
| Settlement of the attempt chain | `releaseProof` | `releaseProof` | D `releaseProof`; `completeUnbound` | `releaseProof` |
| Native permission of the predecessor call | `reportSettledDenial` | `reportSettledDenial`, `nativePermission` | D `nativePermission` | `nativePermission` for an advance |
| Inputs against the accepted fingerprint | | `resume` | D `checkDelegatedLaunch`; `completeUnbound` | `phaseStep` for an advance |
| Parent thread and environment (`launchGate`) | | D `checkDelegation` | `launch` (executor), twice; D `checkDelegation` | `live` (executor); D `checkDelegation` |
| Workspace identity and planning root | | `resume` (identity); D `checkDelegation` | D `checkDelegation`; `completeUnbound` | `phaseStep`; D `checkDelegation` |
| Parent permission mode | | D `checkDelegation` | `launch` (executor), D compared with the predecessor; D `checkDelegation` | |
| Installed skill | | D `checkDelegation` | D `checkDelegation` | D `checkDelegation` |

## Asymmetries

Each asymmetry gets a verdict. A verdict of intended cites a code comment, spec scenario or test. A verdict of unexplained means no such source exists. This change keeps every asymmetry as it is.

1. **The trigger reads only the attempt.** It does not check closure, stop, quarantine, intent, revocation, cancellation, binding, denial, decisions or acceptance. Intended. The trigger only selects a candidate, and `progress` checks the handoff facts next. Sources: the comment on `continueFrom`, "Only the writer of a new completion gets a trigger"; the spec scenario "A fresh completion qualifies for one transition", which requires "the same acceptance, transition, input and settlement rules as parent advance"; and the archived design of the delegated-continuation change, "A callback identifies a candidate, while actual BB request, turn and completion evidence determines eligibility".
2. **Worker archival is checked only at the trigger.** Intended. The archived delegated-continuation design says "Do not let a callback for another turn, worker archival alone or a later attachment repair supply that trigger". Later boundaries accept a retired predecessor: see the spec scenario "A settled Review worker retires during overlapping advances" and the tests "retirement with only the exact original turn preserves delegated dispatch" and "overlapping advances dispatch one Apply when the settled Review worker retires during discovery". Competing activity after retirement is refused by the sole-dispatch check (comment in `checkWorker`; test case "retired competing turn").
3. **Predecessor deletion is decisive only for delegated transitions.** Intended. The parent's settlement accepts a deleted worker with independent teardown proof: see the comment on `PhaseExecution.workerDeleted`, "Deletion rules out a live target. Settlement requires independent teardown proof", and the test "advance and stale release after worker deletion require covering terminal evidence in both passes". The delegated check sits on the committing row because the compare ignores deletion: see the comment on `requireDelegation` and the tests "deletion of the delegated predecessor during reservation, dispatch and clearance invalidates live proof".
4. **Predecessor launch hold is decisive only for delegated transitions.** Intended. The comment in `attach` says "Recovery can bind the original worker, but cannot renew permission for that worker's completion to launch a successor". The comment on `PhaseExecution.launchHeld` says "Only the original acknowledgement can confirm a concurrent inspection's binding". The test "a successor with late attachment has one exact parent handoff" has the parent advance a late-attached run.
5. **Predecessor dispatch observation and turn ID are required only for delegated transitions.** Intended. The spec scenario "No fresh eligible completion is available" says that when "settlement, identity or inputs remain unproved … delegated dispatch is withheld and the parent retains existing qualified recovery". Tests: "delegated transition rechecks session, second turn, orphan acceptance, late competing turn, retired competing turn".
6. **`progress` with `early` does not check predecessor deletion or launch hold.** `checkDelegation` in pre-reservation checks both before any reservation. Unexplained. The only effect is that the settlement reads in `progress` run before the refusal.
7. **Archive intent is checked before the commits but not in them.** `checkDelegation` checks intent and `requireDelegation` does not. Unexplained as an explicit check. In effect, the three commits compare `intent`, which is not ignored, and only the archive `reserve` writes it, under a live dispatch of the current Archive attempt.
8. **Quarantine has no explicit pre-dispatch check for a parent transition.** The dispatch commit throws on the fresh row. Unexplained, and covered at the commit.
9. **Saved denial, pending decision, pending revision and acceptance exactness are checked before the commits, never in them.** The compare covers them (`latePermission`, `acceptances`, `latest`, `decisions`, `interrupted` and `decision` are not ignored). The depth differs between boundaries: pre-dispatch checks only that an acceptance exists, and clearance checks that it exists and belongs to the same attempt. Unexplained.
10. **Predecessor cancellation is checked at every boundary for D, but only in `progress` for P.** For P the reservation compare covers it. Unexplained as an explicit check.
11. **The predecessor must be bound only for D, in `progress`.** For P, binding is implied because an acceptance requires a bound live call. Unexplained.
12. **The successor's grant is checked only in `checkDelegatedLaunch`.** The reservation commit derives it from the request grant and revocation, which `requireDelegation` checks in the same transaction. Redundant and unexplained.
13. **The submission reason (advance, delegated) is checked only in `checkDelegatedLaunch`.** The dispatch commit relies on `trigger === "delegated"`, which `reserveAttempt` writes with the journal. Redundant and unexplained.
14. **A peer archive hold throws at reservation and clearance, but only records a diagnostic at dispatch.** Intended. The comment in `dispatch` says "A peer can acquire the root between reservation and dispatch without changing this handoff. Preserve the unsent reservation for the owner". Tests: "Delegated dispatch checks the shared archive root at commit" and "Explicit dispatch checks the shared archive root at commit", each with and without a hold.
15. **A repeated begin for an already recorded clearance skips the predecessor checks.** It returns the saved clearance through `currentPhase` and writes nothing, so it is not a launching commit. The comment "Only a new clearance for an advance inherits the predecessor's exact input fingerprint" covers the fingerprint only. Unexplained for the delegation facts.
16. **The status projection uses its own predicates.** `continuation` reports suspended for any completion, launch hold or diagnostic on the current attempt. It counts any decision without `reserved` as pending, while the launching boundaries use `decisionBlockingAttempt`, which also covers an interrupted hold and an unanswered owner decision. It ignores worker deletion, binding and archival. Unexplained. Tests pin some values: "status racing original attachment" expects granted or suspended depending on the launch hold, and "a successor with late attachment has one exact parent handoff" expects suspended.

## Target module

`src/transition-policy.ts` is pure. It performs no I/O and reads no clock unless the caller passes `now`. It imports only types from `src/handoffs.ts` and pure helpers from `src/execution-projection.ts` and `src/execution-record.ts`.

The inventory becomes data. One table maps each boundary to an ordered list of named facts, and each fact is one predicate over the row and the boundary's subject. A boundary function evaluates its list in the order the current code checks the facts, and returns the first refusal or none. The list for each boundary is exactly the inventory column above, asymmetries included. Each pre-commit boundary evaluates its list on the row its current code reads. Where today's code interleaves row checks with external reads, the boundary is split into named stages at the same points, so no refusal moves across an external read. For example, `progress` and `settled` sit on either side of settlement, and the delegated part of `reserve-ready` runs where `checkDelegation` runs today. Likewise, `launch` checks closure and stop on a fresh read, while `checkDelegatedLaunch` checks the row the reservation returned. Each refusal names its fact, so a test can remove one fact at a time and see which test fails.

| Export | Absorbs | Used at |
| --- | --- | --- |
| `successor(row, runId)` | From `progress`: `currentAcceptance`, `verdict.parse`, `checkVerdict`, `transition`, stop, saved denial, escalate, the native Review exception for blockers and the pending-revision rule. `verdict`, `transition`, `checkVerdict` and `currentAcceptance` move here, and `src/loop.ts` re-exports the ones existing imports name. | `progress` |
| `mayAdvance(row, run, by, boundary, acceptance?)` | `requireDelegation`; the row checks in `progress`; the row half of `checkDelegation` (closed, stop, intent, quarantine, saved denial, observed dispatch with turn ID); the `advancing` guards in `resume` and its reservation callback. `boundary` is `lookup` (before the parent's inspection), `progress`, `settled` (the recheck after settlement), `resume` (entry), `reserve-ready` (after settlement, where the delegated launch checks ran) or `reserve` (the commit). `by` is `parent` or `delegated`. `acceptance` is the one the advance was authorized for, compared at `reserve-ready`. | `progress`, `resume`, the reservation commit |
| `mayDispatch(row, boundary, { attempt?, expired?, now? })` | The inline checks of the `dispatch` transaction and its `requireDelegation` call (`dispatch`). The fresh-read check in `launch` (`launch`), the executor's reservation check (`submit`), the recovery of an expired reservation in `completeUnbound` (`unbound`) and the row checks in `checkDelegatedLaunch` (`delegated-launch`). `attempt` defaults to the current attempt. | `launch`, `checkDelegatedLaunch`, `completeUnbound`, the executor, the dispatch commit |
| `mayClear(row, boundary, { attempt?, input?, worker? })` | `matchesPhaseDispatch` and the clearance callback's `requireDelegation` (`clear`). The row checks in `live` (`live`), the executor's attachment check (`attached`) and the row half of `checkDelegation` before clearance (`clear-ready`). `matchesPhaseDispatch` moves here unchanged and keeps its other callers (`samePhase`, result acceptance). | `live`, `phaseStep`, the executor, the clearance commit |
| `mayTrigger(row, attempt, archivedAt)` | The fresh-completion filter at the end of `inspect` (`trigger`). Returns whether the attempt is a candidate. | `inspect` |
| `soleDispatch(settled)` | The predicate of the `"delegated"` branch of `checkWorker`. | `checkWorker`, for the first attempt of a delegated chain |
| `continuation(row)` | `continuation` from `src/execution-record.ts`. | `executionView` |

Each commit maps a refusal to the form it uses today. The reservation callback keeps its `Error` for a stopped or moved run, its "quarantined" `Error` and the `EvidenceConflict` from `requireDelegation`. These classes matter because `resume` catches only `EvidenceConflict`. The dispatch commit keeps its thrown quarantine `Error`, its `undefined` for closed, stopped, bound, unreserved, unexpired or already dispatched rows, the `EvidenceConflict` for delegation, and the peer diagnostic. The clearance commit keeps `EvidenceConflict`.

### Store commits

Three transactions in `src/handoffs.ts` evaluate the policy on the fresh row inside their transaction:

- **Reservation.** A new store method, `reserveAdvance(expected, runId, by, change)`, wraps `update` for the advance form of `resume`. It evaluates `mayAdvance(fresh, runId, by, "reserve")` before running the caller's change and `reserveAttempt`. `reserveAttempt` stops calling `requireDelegation`. The `create` transaction for a start and the ordinary, Verify-only and decision forms of `resume` keep their current path.
- **Dispatch.** `dispatch` replaces its inline checks with `mayDispatch(fresh, "dispatch", …)`. The compare, the `permissionMode` argument and the peer check stay in the store.
- **Clearance.** A new store method, `grantClearance(expected, proof, change)`, wraps `updatePhase`. It evaluates `mayClear(fresh, proof, "clear")` before the caller's change. `phaseStep` calls it for a new clearance and drops `requireDelegation` from its callback. `opened`, result acceptance, archive `reserve` and `retainDrift` keep `updatePhase` unchanged.

After these moves `requireDelegation` has no callers outside the policy, and `src/loop.ts` stops importing it.

### Status projection

`continuation` moves into the policy unchanged. Each term calls the same named fact predicate the launching boundaries use where the two predicates are identical: request grant, revocation, closure, intent, stop, quarantine, cancellation and saved denial. Where the projection uses a different predicate (any completion, launch hold or diagnostic on the current attempt, and any decision without `reserved`), the term stays as it is and is listed as a projection-only fact in the table. Deriving the projection from `mayAdvance` itself would change reported values that tests pin (asymmetry 16), so this change does not do that.

`src/execution-record.ts` imports `continuation` from the policy, which imports `matchesDispatchTarget` from `src/execution-record.ts`. Both sides of this cycle are function declarations, and neither runs at module evaluation. The type check, the full suite and `bb plugin build` confirm this.

## Compare-and-swap ignore-list contract

`sameRow` removes these fields before comparing: `quarantine` always; `ownerStopped` only with `allowStop`; `deletionProof` only with `allowTeardownWitness`; and on every execution, `notice`, `holdNotice`, `cleanup` and `workerDeleted`. `samePhase` also replaces the current attempt's `dispatch` and `dispatchObservation` with the fresh values once `matchesPhaseDispatch` holds for both rows. No launching commit passes `allowStop` or `allowTeardownWitness`.

A write between the caller's read and the commit has this effect:

| Field written concurrently | Reservation P | Reservation D | Dispatch P | Dispatch D | Clearance P | Clearance D | Role |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `quarantine` | refuses (`resume` callback) | refuses | refuses (`dispatch` throws) | refuses | refuses (`matchesPhaseDispatch`) | refuses | Decisive, explicit |
| `ownerStopped` | refuses | refuses | refuses | refuses | refuses | refuses | Decisive, explicit and compared |
| Predecessor `workerDeleted` | succeeds | refuses (`requireDelegation`) | succeeds | refuses | succeeds | refuses | Decisive for D only |
| Successor `workerDeleted` | — | — | — | — | refuses (`matchesDispatchTarget`) | refuses | Decisive, explicit |
| `deletionProof` | refuses | refuses | refuses | refuses | refuses | refuses | Compared. Ignored only by `staleRelease` |
| `notice` (either attempt) | succeeds | succeeds | succeeds | succeeds | succeeds | succeeds | Bookkeeping. Attachment writes the predecessor's delegated notice before clearance |
| `holdNotice` | succeeds | succeeds | succeeds | succeeds | succeeds | succeeds | Bookkeeping |
| `cleanup` | succeeds | succeeds | succeeds | succeeds | succeeds | succeeds | Bookkeeping. Predecessor cleanup runs alongside reservation and dispatch |
| Compatible successor `dispatchObservation` | — | — | — | — | succeeds | succeeds | Merged by `samePhase` |
| Conflicting successor `dispatchObservation` | — | — | — | — | refuses | refuses | Decisive (`matchesDispatchTarget`) |

The contract test drives each row against each commit through the store and asserts the saved state and the side-effect count. A field added to the ignore list then needs a row in this table and a role. A decisive ignored field also needs a fact in the policy for each commit it governs.

## Settlement and authority

`releaseProof(r, runId, "delegated")` passes `delegated = true` to `checkWorker` for the first attempt of the chain. `checkWorker` refuses when merging the saved observation with the fresh read gives a conflict. Settlement is historical: it accounts for all work that ran, including later turns. Sole-dispatch attribution is a live authority question, so its predicate belongs to the policy.

After this change:

- `soleDispatch(settled)` in the policy refuses when `settled.observation` is a conflict.
- `checkWorker` keeps its `delegated` parameter and `releaseProof` keeps its `"delegated"` purpose. At the point where the refusal sits today, right after the dispatch read and before the original-dispatch and terminal-outcome checks, `checkWorker` calls `soleDispatch({ observation })` on the merge of the saved observation with that read, and throws the same "Competing activity on delegated predecessor" error. `releaseProof` wraps it in the same "Cannot verify Loop run … call … worker …" prefix.
- `resume`, `checkDelegatedLaunch` and `phaseStep` pass `"delegated"` as before, so the refusal order, the saved diagnostic and `beginRefusal.error` are unchanged. Tests pin the saved diagnostic and the begin refusal.

## Risks / Trade-offs

- **Hidden reordering.** A boundary function that evaluates facts in a different order can turn one refusal into another with a different error class or saved diagnostic. Each list keeps the current order, and the reservation and dispatch commits keep their refusal forms.
- **Coverage drift.** Moving a check into the policy could silently add a check at a boundary that never had it. The inventory is the specification of each list, and the fact-pinning pass checks each removal against a failing test.
- **Settlement ordering.** The sole-dispatch refusal stays where it is in `checkWorker`, so no read moves before or after it. A test pins the saved diagnostic where a later settlement check would also fail.
- **Module cycle.** The cycle described under "Status projection" is safe only while neither module calls the other at evaluation time.
