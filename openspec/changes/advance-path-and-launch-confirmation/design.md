# Advance path and launch confirmation

## Context

The archived changes "consolidate transition authority" and "one fact list per action" moved the durable row facts behind the reservation, dispatch and clearance commits into `src/transition-policy.ts`, with one ordered list per action. Their designs left three things for later: collecting external evidence once per boundary, taking advance out of `resume`, and the `launchHeld` inspection value.

The approved plan asked for one evidence collector per boundary, with the executor taking the parent permission mode from it. The inventory below shows that every boundary reads some evidence twice and that each duplicate refuses in an ordering no other read covers. Decision 3 shows that either single permission-mode read at dispatch changes an outcome. Without those, a collector would delete no read and no logic, and each boundary's reads would still span several functions: the executor, `live`, `phaseStep` and `completeUnbound` make reads that a collector could not hold without moving them. This change therefore keeps `checkDelegation`, the delegated block of `checkDelegatedLaunch` and the clearance's predecessor block in `phaseStep` where they are. It takes the advance out of `resume`, records launch confirmation as a fact, and pins each boundary's reads with tests.

Where the plan no longer matches `main`:

- The plan calls the advance form of `resume` "the `advancing` block". On `main` the advance's row checks already sit in `progress` and at the entry of `resume` (the policy's `resume` stage). What remains in `resume` is the advance's external reads and the reservation closure, spread across six branches keyed on the `advancing` parameter.
- The plan says `checkDelegation` holds row checks. On `main` it holds only the external half of a delegated launch: launch gate, identity, planning root, skill and parent permission mode. `checkDelegatedLaunch` evaluates the dispatch list's delegated entries and then calls it.
- The plan gives the permission-mode defect as "the same external fact is read twice; one read authorizes, the other acts". On `main` the executor's read, which acts, is also compared with the delegated predecessor's recorded mode, and a mismatch records a `rejected` completion. So the acting read already authorizes itself, and no spawn can use a mode other than the predecessor's. The second read, in `checkDelegation`, adds a refusal for a change that lands after the executor's read.
- The plan expects one read per boundary. See "Duplicate reads".

## Goals / Non-Goals

Goals: the advance runs from `progress` as one path with its own reads, and `resume` keeps only its own forms. Delegated launch authority is derived from recorded facts, and an attachment no path confirmed is held by default. Each boundary's reads are pinned by tests, and each fails a test when removed.

Non-goals: a collector or bundle type; removing or moving any external read; changing the dispatch or clearance code paths; changing a refusal's class, message, saved diagnostic or position; changing what is reserved, dispatched or cleared, a saved attempt outcome or a status value; settlement internals; the sole-dispatch check's position in `checkWorker`; the compare ignore list and its contract cases; archive closeout, decisions, result acceptance, Stop and the UI.

## Evidence inventory

The tables list each external read in the order it happens on `main`, with the function that makes it on `main`. This change moves only the reservation's rows 4 to 15 out of `resume`, into `progress` and `qualifyAdvance`, in the same order. The dispatch and clearance rows stay where they are. P is the parent path, D the delegated path. A row marked "row" reads no external state but sits between reads, so its position matters. "Throws" means the caller receives the error; for a delegated transition before reservation that is the log line in `continueFrom`.

### Reservation

Reached by the parent's `advance` (P) and by a fresh completion under the grant (D). Both enter `progress`. On `main` it then calls `resume` with `advancing`.

| # | Read | Path | Function | Proves | Done with the result |
| --- | --- | --- | --- | --- | --- |
| 1 | Worker thread and events (`execution.inspect`, which can attach) | P | `progress` | The completed run's completion, dispatch, denial and deletion evidence | Recorded on the attempt. D reached `progress` from the same inspection |
| 2 | Settlement of the attempt chain (`releaseProof(r)`) | both | `progress` | Every attempt settled | Failure returns a report with `settlement` or `settling`. `settled[0]` feeds row 3 |
| 3 | row: settled native denial (`reportSettledDenial`) | both | `progress` | No denial in the settled call | A denial returns a report and saves `latePermission` |
| 4 | row: fresh row, advance list at the `resume` stage | both | `resume` entry | | `status`, thrown quarantine or plain report |
| 5 | Host `openspec` | both | `resume` | The OpenSpec CLI is installed | Throws |
| 6 | BB server version (`qualifySubmission`) | both | `resume` | Supported BB | Throws "Loop submission refused. …" |
| 7 | Settlement of the attempt chain (`releaseProof(r, run, D ? "delegated")`) | both | `resume` | Every attempt settled. D: sole dispatch | Failure throws "Cannot resume handoff …". `chain[0].permissionWindow` feeds rows 13 and 15 |
| 8 | row: settled native denial | both | `resume` | As row 3 | Report, saves `latePermission` |
| 9 | Host `identity` | both | `resume` | Nothing for an advance. The value is unused | A host failure throws |
| 9a | row: restart guard, interrupted-baseline hold (which can save a decision and throw), `matchDecisionResume` | both | `resume` | | Not reachable by an advance; see decision 1. No external read |
| 10 | Parent thread, parent execution options, selection catalog, parent thread (`resolveWorkerPreferences`, frozen) | both | `resume` | The frozen selections still resolve in the pinned environment under the parent's mode | `phaseModels` is reserved |
| 11 | Installed skills for phases whose provider changed (`selections`) | both | `resume` | The frozen skills | `skills` is reserved |
| 12 | Launch gate (parent thread, environment), host `identity`, host `preflight`, skill content, parent execution options (`checkDelegation`) | D | `resume` | The delivery still belongs to the admitted parent, workspace, planning root, skill and permission mode | Throws |
| 13 | row: settled call window against the acceptance's call | both | `resume` | The settled call is the accepted call | Throws "Saved phase acceptance conflicts with the completed Loop attempt." |
| 14 | Host `snapshot` (`continuationInputs`) | both | `resume` | Inputs equal the acceptance's fingerprint | Throws "Inputs changed after the accepted phase. …". Observed drift can open a decision |
| 15 | Worker events (`nativePermission` on the call window) | both | `resume` | No native permission prompt in the accepted call | Report, saves `latePermission` |
| 16 | Commit `reserveAdvance` | both | store | | |

### Dispatch

A parent advance's successor is dispatched by `launch` with no qualification, so P reads only the executor's rows. A delegated successor (D) runs the delegated launch handler in `launch`. A recovering resume of an expired reservation (`completeUnbound`) adds the rows marked R.

| # | Read | Path | Function | Proves | Done with the result |
| --- | --- | --- | --- | --- | --- |
| 1 | row: fresh row, dispatch list at `launch` | both | `launch` (coordinator) | | Plain report |
| R1 | BB server version, host `openspec` | both | `completeUnbound` | As reservation rows 5 and 6 | Throws |
| 2 | row: dispatch list at `submit`, prompt digest | both | `launch` (executor) | | Returns without writing, or throws |
| 3 | Launch gate | both | executor | As reservation row 12 | Saves the gate text as the diagnostic and returns |
| 4 | Parent execution options, compared with the delegated predecessor's recorded mode (D), then the selection catalog under that mode | both | executor | The frozen selection resolves under the mode the worker will inherit. D: the mode equals the predecessor's | A mismatch or failure saves a `rejected` completion and sends the completion notice. Otherwise the mode is passed to the commit and to spawn |
| R2 | Host `identity`, settlement of the predecessor's chain, host `snapshot` against `latest.fingerprint` | both | `completeUnbound` (`beforeDispatch`) | The recovered reservation's inputs | Throws `Cannot complete the reserved submission …`. For D the delegated launch handler saves it as the diagnostic with a hold notice, like rows 5 to 9 |
| 5 | row: dispatch list's delegated entries | D | `checkDelegatedLaunch` | | Throws one of three forms |
| 6 | Launch gate, host `identity`, host `preflight`, skill content, parent execution options | D | `checkDelegation` | As reservation row 12 | Throws |
| 7 | Settlement of the predecessor's chain (`"delegated"`) | D | `checkDelegatedLaunch` | Settled, sole dispatch | Throws |
| 8 | Worker events (`nativePermission`) after comparing the call window with the acceptance's call | D | `checkDelegatedLaunch` | As reservation rows 13 and 15 | Throws "Delegated predecessor permission is not clear." |
| 9 | Host `snapshot` | D | `checkDelegatedLaunch` | Inputs equal the acceptance's fingerprint | Throws "Delegated inputs changed before dispatch." |
| 10 | Launch gate | both | executor | | Saves the gate text as the diagnostic and returns |
| 11 | Commit `dispatch` with the mode from row 4, then spawn with it | both | store, executor | | |

For D, an error from rows R2 and 5 to 9 is saved as the reserved attempt's diagnostic (`String(error)`) and rethrown, and the hold notice follows.

### Clearance

A worker's first `begin` while the row records no clearance, for a successor with a predecessor. D is a delegated successor. "Advance" marks a successor reserved by an advance, parent or delegated.

| # | Read | Path | Function | Proves | Done with the result |
| --- | --- | --- | --- | --- | --- |
| 1 | row: clear list at `live` | both | `live` | | One of six forms |
| 2 | Worker thread, environment, metadata, worker execution options, worker events, launch gate (`execution.live`) | both | executor | The exact live dispatch of the successor | Throws. The dispatch observation is recorded |
| 3 | row: skill selection, pending decision, accepted escalation | both | `phaseStep` | | Throws |
| 4 | Worker inventory (`directInventory`) | both | `phaseStep` | | Throws |
| 5 | Settlement of the predecessor's chain (D: `"delegated"`) | both | `phaseStep` | Settled. D: sole dispatch | Throws. The chain is kept for a decision successor |
| 6 | Launch gate, host `identity`, host `preflight`, skill content, parent execution options | D | `checkDelegation` | As reservation row 12 | Throws |
| 7 | row: predecessor acceptance and settled call window | advance | `phaseStep` | The accepted call settled | Throws "Missing exact predecessor acceptance for … clearance." |
| 8 | Host `snapshot` (`before`) | both | `phaseStep` | The inputs every begin check compares | Shared by every begin check below |
| 9 | Decision, Verify-only, Review, revision, Verify and Apply checks, host `identity` | both | `phaseStep` | | Throws |
| 10 | row: acceptance fingerprint against `before` | advance | `phaseStep` | Inputs unchanged since the accepted phase | Throws "Inputs changed after the accepted phase. …" |
| 11 | Host `writable`, host `preflight` when a skill is selected, host `review`, host `approvedPlan` | both | `phaseStep` | | Throws |
| 12 | Row 2 again (`recheckDispatch`), worker inventory again, host `snapshot` again | both | `phaseStep` | The live dispatch and inputs did not change during the begin | Throws |
| 13 | Worker events (`nativePermission`) on the predecessor's call window | advance | `phaseStep` | No native permission prompt in the accepted call | Throws the permission evidence |
| 14 | Commit `grantClearance` | both | store | | |

A refused begin with a recorded bound call is saved as `beginRefusal`.

### Duplicate reads

| Boundary | Read | Reads | Which authorizes, which acts | Why neither can go |
| --- | --- | --- | --- | --- |
| Reservation | Settlement | Rows 2 and 7 | Row 2 authorizes the report forms, including the documented `settling` progress on `advance`. Row 7 authorizes the reservation and its call window acts in rows 13 and 15 | Without row 2, a settling worker makes `advance` throw instead of reporting `settling` ("Settling" in `docs/reference/status.md`). Without row 7, a settlement change during rows 4 to 6 reserves a successor that `main` refuses |
| Reservation | Identity | Row 9, and row 12 for D | On P, row 9 is the reservation's only identity read. It authorizes nothing and its value is unused, but a failed host call refuses. On D, row 12 authorizes | Without row 9, a host failure refuses nowhere on P and, on D, reserves where `main` refused if it clears by row 12. Removing it fails an existing test (see "Which reads the tests pin"). Without row 12, a change during rows 10 and 11 reserves where `main` refused |
| Reservation | Parent mode | Rows 10 and 12 (D) | Row 10 acts: the selections are resolved under it. Row 12 authorizes against the predecessor's mode | Each refuses a different condition |
| Dispatch | Parent mode | Rows 4 and 6 (D) | Row 4 authorizes and acts: it is compared with the predecessor's mode, recorded by the commit and used for spawn. Row 6 authorizes | See decision 3 |
| Dispatch | Launch gate | Rows 3, 6 (D) and 10 | All authorize. None acts | Without row 3 or 6, the later row refuses in another form: a diagnostic without the `Error: ` prefix, or no throw. Without row 10, a change during rows 4 to 9 dispatches where `main` refused |
| Dispatch | Identity, settlement, inputs | Rows R2 and 6 to 9 (D recovery) | Row R2 authorizes the recovered reservation against `latest.fingerprint` with plain settlement. Rows 6 to 9 authorize the delegation against the acceptance with sole dispatch | Different refusal forms and a different settlement purpose |
| Clearance | Live dispatch, inventory, inputs | Rows 2, 4, 8 and row 12 | The first reads authorize the begin's checks. Row 12 confirms nothing changed during them, and its proof acts at the commit | Intended: the errors "BB dispatch evidence changed during …" and "Inputs changed during … clearance." |
| Clearance | Launch gate | Rows 2, 6 (D) and 12 | All authorize | Removing row 6 lets other begin checks run first in an ordering where the gate changes, and those can open a drift decision (row 8) |
| Clearance | Identity, planning root | Row 6 (D) and rows 9, 11 | All authorize | Same as the launch gate |

### Differences between the boundaries

"Intended" cites a spec scenario, a code comment or a test. "Unexplained" means no such source exists. This change keeps every difference: making any of them uniform changes which refusal wins when two conditions hold at once, and for most it also changes a saved diagnostic, a saved `latePermission` or a drift decision.

| # | Difference | Verdict |
| --- | --- | --- |
| 1 | The delegation reads (reservation row 12) apply only to D. | Intended. The comment on `checkDelegation` calls it "the external half of a delegated launch". The spec scenario "A fresh completion qualifies for one transition" lists identity, claims, permissions, skills and snapshots. Tests: "delegated transition rechecks identity", "host", "skill", "moved owner" |
| 2 | Sole-dispatch attribution (`"delegated"` settlement) applies only to D. | Intended. Comment in `checkWorker`; tests "delegated transition rechecks late competing turn" and "retired competing turn". Asymmetry 5 of the first archived design |
| 3 | The CLI and BB version are checked at reservation, and at dispatch only for a decision launch or a recovery. | Unexplained. Adding them elsewhere would be a new safeguard |
| 4 | The delegation reads follow settlement at reservation and clearance, and precede it at dispatch. | Unexplained |
| 5 | Reservation checks inputs before native permission. Dispatch checks native permission before inputs. | Unexplained |
| 6 | Clearance compares the acceptance's inputs (row 10) and native permission (row 13) late in the begin, after reads every begin makes. | Intended for the inputs: the comment "Only a new clearance for an advance inherits the predecessor's exact input fingerprint" and the shared `before` read. Unexplained for the position of native permission |
| 7 | A native permission prompt is reported at reservation and saves `latePermission`. Dispatch and clearance throw. | Unexplained. The report form is pinned by "a native denial discovered at advance is retained on its exact attempt without result replay" |
| 8 | Each boundary has its own message for a call mismatch, changed inputs and native permission. | Unexplained. The dispatch messages are saved as diagnostics |
| 9 | The reservation reads frozen selections and skills between settlement and the delegation reads. | Intended: the reservation resolves what it reserves. The position relative to the delegation reads is unexplained |
| 10 | The reservation reads identity (row 9) and ignores the value. | Unexplained. Kept, because its failure refuses |

## Decisions

### 1. Advance out of `resume`

`progress` keeps its lookup, the parent's inspection, the advance list at `lookup` and `progress`, `successor`, settlement (row 2) and the settled denial (row 3). It then:

1. Reads the fresh row with `records.owner` and evaluates the advance list at the `resume` stage with the acceptance, in the forms `advanceForms.resume` gives today: `status` for `intent`, the thrown quarantine error with the held claims, and a plain report. The stage keeps its name because `tests/transition-policy.test.ts` names it.
2. Calls `qualifyAdvance(fresh, runId, target, delegated, acceptance)`, which makes rows 5 to 15 in order and returns the frozen selections and skills it resolved, or the report of a settled or native denial.
3. Calls `reserveSuccessor` with an advance plan: the entry from the target, the selections and skills, and the fresh row's `interrupted`, owner answers, pending revision ID and outstanding rechecks. The reservation is `{ reason: "advance", delegated }`, committed through `records.reserveAdvance` with `by` and the acceptance.
4. Launches the reserved row with the delegated callback, or reports the latest row when another trigger reserved first.

```ts
async function qualifyAdvance(r: Handoff, run: string, phase: Phase, delegated: boolean, accepted: Acceptance,
): Promise<{ report: Report } | { phaseModels: PhasePreferences; skills: Selections }>;
```

`qualifyAdvance` is not a general collector and takes no boundary argument. It holds the reservation reads the advance makes today, with today's refusals: the CLI and BB version, settlement with the `"delegated"` purpose for D and the "Cannot resume handoff …" wrapping, the settled denial as a report, the unused identity read, the frozen selections and skills, `checkDelegation` for D, the call window match, the inputs, and native permission as a report with `latePermission` saved.

`reserveSuccessor(r, owner, plan)` is the former reservation closure of `resume`, unchanged, with the `EvidenceConflict` catch that reports a successor another trigger reserved. `resume` calls it with its resume plan and `records.update`.

`resume(owner, id, verifyOnly, scoped)` loses `advancing` and these branches: the entry evaluation of the advance list, the `"delegated"` settlement purpose, the settled-denial report, the `!advancing` escalation guard, the `advancing` restart refusal, the `nextPhase` guards on the Verify checkpoint and resume inputs, and the advance block before the reservation. Its only caller that changes is `progress`. The CLI's two calls never pass `advancing`.

The advance skips four checks of `resume` that it cannot reach (row 9a and the entry checks):

- The general entry checks (`scoped`, a `loop_` ID, `closed`, `intent`, an unfinished run, quarantine) repeat advance facts that the `resume` stage already refused on the same row object.
- The restart refusal needs a `checker-progress` blocker, and `successor` refuses every blocker except a native Review blocker routed to Revise. `acceptance-changed` keeps the acceptance the same.
- `matchDecisionResume` without a request throws only when governing decisions exist. An unreserved one refuses as `decision`. A reserved one is delivered by the first clearance of the run it was reserved for, and an advance needs that run's acceptance, which requires that clearance.
- The interrupted-baseline hold needs a fresh interruption, which an advance never has because its last call is the accepted one, or a saved hold, which `decision` refuses.

A scratch prototype of this decision adds 36 lines to `src/loop.ts` (2426 to 2462 with the launch-confirmation change, which does not touch that file) and passes the focused check unchanged apart from the two assertions below.

### 2. Launch confirmation as a fact

New field: `PhaseExecution.attachment.confirmed?: true`. `launchHeld` becomes `launchHeld?: true`, the fact that the launch is unproven.

The reason is the default. On `main` an attachment of an attempt with a grant is unheld unless the writer remembers to add `launchHeld: "inspection"`, so a future path that writes an attachment would let a delegated transition through. Under the derived rule such an attachment lacks `confirmed` and is held, so a new writer fails closed. Only the original launch's own read can confirm.

Writers, all in `attach` in `src/phase-execution.ts`:

- **Original launch attaches.** When the original acknowledgement's own read produces the binding (`originalAcknowledgement`) of an attempt that carries a grant (`continuePhases`), the attachment is written with `confirmed: true` in the same write.
- **Original launch confirms an earlier binding.** In the already-attached branch, under the conditions that cleared `"inspection"` on `main` (the original acknowledgement's read matches the binding, no conflicting observation, the row is open, not stopped or quarantined, the attempt is current, not cancelled or deleted), plus `continuePhases`, no `launchHeld` and no `confirmed` yet, the write sets `attachment.confirmed = true`. On `main` those extra conditions are what `launchHeld === "inspection"` stood for.
- An inspection that binds the worker writes the attachment without `confirmed`, and no longer writes `launchHeld`.

The failure branch of `attach` and the failed spawn still set `launchHeld = true`. Nothing deletes either fact. `attach` still deletes the attempt's `diagnostic` when it binds, as today. That field is not launch authority.

The derived hold, in `src/transition-policy.ts`:

```ts
export function launchUnconfirmed(e: PhaseExecution) {
  return !!e.launchHeld || (e.continuePhases && !!e.attachment && !e.attachment.confirmed);
}
```

`held` and `predecessor-held` call it. The trigger list and the status projection reach it through `held`.

Every place that reads or writes `launchHeld` today:

| Place | Today | After |
| --- | --- | --- |
| `attach`, failure branch | Sets `true` when unattached | Unchanged |
| `attach`, binding branch | Sets `"inspection"` for a grant without the original acknowledgement, unless already set | Writes `confirmed` for the original acknowledgement of a grant. Writes nothing for an inspection |
| `attach`, already-attached branch | Deletes `"inspection"` when the original read confirms | Sets `confirmed` under the same conditions |
| `launch` (executor), spawn failure | Sets `true` | Unchanged |
| `waitForAttachment` | Stops waiting when truthy | Unchanged. `"inspection"` always came with an attachment, which already stops the wait |
| `neverDispatched` | Requires it unset | Unchanged. `"inspection"` always came with an attachment, which this also excludes |
| `executionView` | Reports `held` only without a worker | Unchanged, for the same reason |
| Policy `held`, `predecessor-held` | Truthy refuses | `launchUnconfirmed` |
| `tests/bb_test_instance.py` | Reads the saved row's field to report `held` for an unattached attempt | Unchanged: only `true` applies there |
| `tests/bb_scripted_delivery.py` | Asserts the field on an unattached held attempt | Unchanged: only `true` applies there |

Each reachable state maps to one state with the same authority. For an attempt without a grant `"inspection"` was never written and `confirmed` never is, so the hold is `!!launchHeld` before and after.

| State on `main` (attempt with a grant) | After | Held before | Held after |
| --- | --- | --- | --- |
| Unattached, no `launchHeld` | Same | no | no |
| Unattached, `launchHeld: true` | Same | yes | yes |
| Attached by the original launch | Attachment with `confirmed` | no | no |
| Attached by the original launch after an inspection failed first (`true`) | `confirmed` and `launchHeld: true` | yes | yes |
| Attached by an inspection (`"inspection"`) | Attachment without `confirmed` | yes | yes |
| Attached by an inspection after a failure (`true`) | Attachment without `confirmed`, `launchHeld: true` | yes | yes |
| `"inspection"` cleared by the original launch | `confirmed` | no | no |
| `"inspection"` kept because a clearing condition failed | No `confirmed` | yes | yes |

**The compare.** `attachment.confirmed` is compared by `sameRow` and stays off the ignore list. On `main`, writing `"inspection"` rides on the attachment write, and deleting it is a compared change. After the change, `confirmed` rides on the same attachment write, and the later confirmation is one compared change in the same write. Every commit that raced either write on `main` sees the same refusal. A probe showed it for the worker's own first begin: the original launch confirms an inspection's binding after the begin read the row, and the clearance commit refuses with the compare's `EvidenceConflict` on both revisions, then a repeated begin is granted once. The ignore-list contract cases are unchanged. Adding the field to the ignore list would let a commit that read an unconfirmed row succeed after a confirmation, and that row refuses every delegated transition anyway.

**Saved rows.** No migration is added. Rows saved by the old code carry no `confirmed`, so every attached attempt with a grant saved before the upgrade is held, including one the original launch bound. A granted delivery in flight across the upgrade suspends at its next completion and needs an explicit parent `advance`. AGENTS.md treats old loops as abandoned, so this is accepted.

### 3. Permission mode at dispatch

Today:

- Reservation: `resolveWorkerPreferences` reads the parent's execution options to resolve the frozen selections under the parent's mode (acts). For D, `checkDelegation` reads them again and compares the mode with the completed run's recorded `permissionMode` (authorizes).
- Dispatch: the executor reads the parent's mode before the delegated checks. For D it compares it with the predecessor's recorded mode, then resolves the selection under it (authorizes). The dispatch commit records it and spawn uses it (acts). For D, `checkDelegation` reads the mode again and compares it with the predecessor's (authorizes).
- Clearance: for D, `checkDelegation` reads the parent's mode and compares it with the predecessor's (authorizes). The executor's `live` compares the worker's own execution options with the successor's recorded mode.

The plan asked the executor to take the mode from the delegated check and stop reading it. Both read positions change an outcome, so both reads stay:

- **Only the executor's read.** A change that lands after the executor's read and before the delegated check's read is withheld on `main`: the attempt stays reserved with the diagnostic "Error: Parent permission mode changed after the previous launch." and a hold notice. With one read it is dispatched with the predecessor's mode. A scratch mutant showed two dispatches where `main` has one, and no existing test failed.
- **Only a read after the delegated checks.** A mode that already differs from the predecessor's records a `rejected` completion on `main`, before the delegated checks. With one later read the delegated checks run first, so a deleted predecessor saves "No current delegation from …" instead of the `rejected` completion. A scratch mutant failed "dispatch: recovery of a delegated reservation with a deleted predecessor and a changed permission mode saves a rejected completion", four more existing tests and the probe.

A change between the delegated check's read and spawn behaves as today: the dispatch commit records the executor's mode, which equals the predecessor's, and spawn uses it. The worker's own `live` check later compares the worker's mode with that recorded mode. This change adds the probe for the first ordering as a test, because no existing test pins the delegated check's mode read at dispatch.

### 4. No collector

Rejected: one `collect(r, boundary, …)` function returning a typed bundle. A scratch prototype of it passed every test, deleted no read and no logic, and grew `src/loop.ts` by 62 lines. Its three boundary branches shared only the delegated step, which `checkDelegation` already shares. Several bundle fields had no reader. Each boundary's reads still spanned the executor, `live`, `phaseStep` or `completeUnbound`, so a reader would still compare several places. The inventory in this design records what each boundary reads instead.

Rejected: deduplicating reads or making the unexplained differences uniform. See "Duplicate reads" and "Differences between the boundaries".

## Which reads the tests pin

A removal pass on a scratch prototype of this change deleted each read listed in task 5.1, one at a time, and ran the focused check. An earlier pass over the same reads, on a prototype that held them in a collector, also ran the other test files against each removal the focused check missed; none of those files failed beyond the six sandbox-limited tests of `main`.

| Boundary | Pinned by an existing test | Pinned by no existing test |
| --- | --- | --- |
| Reservation | CLI, both settlements, settled denial, identity (row 9), inputs, native permission | BB version, sole-dispatch attribution, frozen selections, frozen skills, the call window match, and every D delegation read (gate, identity, planning root, skill, permission mode) |
| Dispatch | Settlement, sole-dispatch attribution, inputs | Every D delegation read (gate, identity, planning root, skill, permission mode), the call window match, native permission |
| Clearance | Settlement, sole-dispatch attribution, rows 7, 10 and 13 | Every D delegation read (gate, identity, planning root, skill, permission mode) |
| Launch confirmation | Both `confirmed` writers and both terms of `launchUnconfirmed` | |

Most unpinned reads are shadowed: the next boundary refuses the same condition, and the existing tests assert only that nothing was dispatched. A removal at the reservation then reserves a successor that the dispatch refuses. The tests in group 2 assert the state that tells the boundaries apart: the number of executions for the reservation, the saved diagnostic and hold notice for the dispatch, and `beginRefusal`, the grant count and the snapshot count for the clearance. The CLI and identity reads at the reservation are pinned only through tests that count host calls, not through a test aimed at them. Task 5.1 repeats the pass on the real change.

## What is deleted

- The `advancing` parameter of `resume` and its six branches, listed under decision 1.
- The reservation closure inside `resume`, which becomes `reserveSuccessor`.
- The `"inspection"` value, and the deletion of a launch fact in `attach`.

No external read is deleted or moved to another boundary.

## What is added

- `qualifyAdvance`, holding the reservation reads the advance made inside `resume`.
- `reserveSuccessor`, the former closure.
- `attachment.confirmed` and `launchUnconfirmed`.
- The tests of group 2 and a policy table case for an unconfirmed attachment.

## What is left alone

- `checkDelegation`, the delegated block of `checkDelegatedLaunch` and the clearance's predecessor block in `phaseStep`.
- Settlement internals: `releaseProof`, `checkWorker` and the sole-dispatch check's place in `checkWorker`, with its error and wrapping.
- The compare, its ignore list and its contract cases in `tests/transition-policy.test.ts`.
- The policy's action lists, stages, forms and the status projection's precedence.
- The executor's launch gate, permission-mode and selection reads, the parent dispatch path and `completeUnbound`.
- The contributor maps and operator documents, which name none of the changed code.
- Archive closeout, decisions, result acceptance, Stop and the UI.

## Existing test assertions that change

Only these two, both in `tests/delegation.test.ts`, test "status racing original attachment". A scratch prototype of this design failed exactly these two in the focused check and passed the other 1154. With the new assertions, all 1156 passed.

- Timing "conflicting request": `assert.ok(saved.launchHeld)` becomes `assert.ok(launchUnconfirmed(saved))` and `assert.equal(saved.launchHeld, undefined)`. The inspection's binding is never confirmed, and that is now recorded as the absence of `confirmed`, not as `"inspection"`.
- The closing check for every timing: `assert.equal(!!attempts[0].launchHeld, held)` becomes `assert.equal(launchUnconfirmed(attempts[0]), held)`. It failed for "failed launch check", where an inspection bound the worker and the original read failed. The other timings pass either way.

## Risks / Trade-offs

- [`qualifyAdvance` reorders a read] → It is written in the inventory order, the removal pass in the tasks makes each of its reads fail a test when removed, and the group 2 reservation tests pass before and after it.
- [A new read of `attachment` misses `confirmed`] → `launchUnconfirmed` is the only reader, and the two policy facts call it.
- [A granted delivery in flight across the upgrade suspends] → It needs one explicit parent `advance`. Old loops are abandoned.
- [Each boundary's reads still span several functions] → The inventory in this design is the record of what each boundary reads and why no read can go.
