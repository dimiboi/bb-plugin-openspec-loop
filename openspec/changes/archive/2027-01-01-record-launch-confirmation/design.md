# Record launch confirmation

## Context

A fresh completion under the `continuePhases` grant may reserve, dispatch and clear its successor only while its launch is proven. The policy's `held` fact refuses a completed attempt whose launch is unproven, and `predecessor-held` refuses a successor whose predecessor's launch is unproven. On `main` both read `launchHeld`, which takes two values:

- `true`: the launch's acknowledgement or verification failed. The failure branch of `attach` and a failed spawn write it.
- `"inspection"`: an inspection (status, settlement, close or Stop) bound the worker of an attempt with a grant before the original launch's own read did. The binding branch of `attach` writes it, and the already-attached branch deletes it when the original launch's read matches the binding.

The archived designs "consolidate transition authority" and "one fact list per action" left the `"inspection"` value for later.

## Goals / Non-Goals

Goals: delegated launch authority is derived from recorded facts that are only added, and an attachment that nothing confirmed is held by default. The hold is the same as on `main` in every reachable state.

Non-goals: any external read at a launching boundary; `resume` and `progress`; settlement; the compare ignore list and its contract cases; changing what is reserved, dispatched or cleared, a saved attempt outcome or a status value.

## Decision: launch confirmation as a fact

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

## The compare

`attachment.confirmed` is compared by `sameRow` and stays off the ignore list. On `main`, writing `"inspection"` rides on the attachment write, and deleting it is a compared change. After the change, `confirmed` rides on the same attachment write, and the later confirmation is one compared change in the same write. Every commit that raced either write on `main` sees the same refusal. A probe showed it for the worker's own first begin: the original launch confirms an inspection's binding after the begin read the row, and the clearance commit refuses with the compare's `EvidenceConflict` on both revisions, then a repeated begin is granted once. The ignore-list contract cases are unchanged. Adding the field to the ignore list would let a commit that read an unconfirmed row succeed after a confirmation, and that row refuses every delegated transition anyway.

## Saved rows

No migration is added. Rows saved by the old code carry no `confirmed`, so every attached attempt with a grant saved before the upgrade is held, including one the original launch bound. A granted delivery in flight across the upgrade is affected in one of two ways. With no successor in flight, the completed run's transition refuses as `held`: nothing is reserved, `continuation` is `suspended`, and a parent `advance` is needed. With a delegated successor already reserved or dispatched by the old code, the successor is refused as `predecessor-held` at its dispatch or at its worker's first begin with "No current delegation from …". Nothing is granted and `continuation` is `suspended`. The old code granted the same begin, so a worker that is already running is refused mid-phase. No run has completed, so a parent `advance` does not apply, and the parent has to recover the delivery. AGENTS.md treats old loops as abandoned, so this is accepted.

## Which conditions the tests pin

A removal pass on a scratch prototype removed each term of `launchUnconfirmed` and each condition under which `attach` writes `confirmed`, one at a time, and ran the focused check and the race probe of task 2.1. The cases of tasks 2.2 and 2.3 were then run on `main`, on the prototype and on copies with one condition removed.

| Removed | Outcome | Reason when no test fails |
| --- | --- | --- |
| `launchHeld` term | The policy cases for the term fail | |
| Unconfirmed-attachment term | "status racing original attachment: conflicting request" and "failed launch check" fail, among other tests | |
| `continuePhases` in that term | No test fails | No decision changes: every list that reads `held` or `predecessor-held` refuses an attempt without a grant first (`no-grant`, `predecessor-no-grant`) |
| `attachment` in that term | No test fails | None: the status `continuation` of an unattached attempt with a grant, while it is reserved or dispatching, changes from `granted` to `suspended`. Task 2.3 adds the test |
| Binding branch writes `confirmed` | Many tests fail | |
| `originalAcknowledgement` in the binding branch | The race probe and the timings of "status racing original attachment" fail | |
| `continuePhases` in the binding branch | No test fails | Saved shape only: `confirmed` is not read for an attempt without a grant |
| Already-attached branch sets `confirmed` | The race probe and the timings of "status racing original attachment" fail | |
| `continuePhases`, no `launchHeld` or no `confirmed` in the already-attached branch | No test fails | Saved shape only: without a grant `confirmed` is not read, with `launchHeld` the attempt stays held, and a confirmed attachment stays confirmed |
| `originalAcknowledgement` or the matching read in the already-attached branch | No test fails | None: each lets an unproven launch confirm, and a completion then launches a successor. Task 2.2 adds the tests |
| The conflict observation in the already-attached branch | No test fails | None: it changes the status `continuation` from `suspended` to `granted`. A conflict observation already refuses the worker's begin and every delegated transition (`unobserved`, `predecessor-unobserved`). Task 2.2 adds the test |
| Open, not stopped, not quarantined, not cancelled, current, in the already-attached branch | No test fails | No decision or status value changes. Other facts refuse the same delegated transitions while each condition holds (`closed`, `stopped`, `quarantined`, `cancelled` and `predecessor-cancelled`, `moved`), and the status projection reports `ended`, `revoked` or `suspended` from them. No later state reopens a delegated transition from the confirmed attempt: `closed` and `cancellation` are never cleared; `ownerStopped` and `quarantine` are cleared only by `resume`'s reservation, which makes a new attempt with the `resume` trigger current, and the parent path skips the delegated `predecessor-*` entries; a non-current attempt never becomes current again, and its successor was reserved while it was held, so only by a parent path. The projection reads only the current attempt |
| Not deleted, in the already-attached branch | No test fails | None: it changes the status `continuation` from `suspended` to `granted` while the deletion has no completion. `workerDeleted` is never cleared, and `deleted` and `predecessor-deleted` refuse the same transitions, so no decision changes. The status projection does not read `deleted`. The original launch's read can still match after the deletion is recorded, because it was taken before the purge. Task 2.2 adds the test |

The conditions of the already-attached branch are the ones that clear `"inspection"` on `main`. Removing each of them from `main` also fails no test, so the gap predates this change.

## Considered and not done

- **An evidence collector per launching boundary.** Every boundary reads some evidence twice, and each duplicate refuses in an ordering no other read covers, so a collector could delete no read. Each boundary's reads would still span the executor, `live`, `phaseStep` or `completeUnbound`, and a prototype grew `src/loop.ts` by 62 lines without deleting any logic.
- **The executor taking the parent permission mode from the collector.** At a delegated dispatch, either single read changes an outcome. With only the executor's read, a mode change between the reads dispatches a successor that `main` withholds. With only a later read, a mode that already differs no longer records a `rejected` completion first. Prototypes showed both.
- **Taking the advance out of `resume`.** A separate advance path would repeat the first part of `resume`'s read sequence, leaving two copies to keep in step. It adds lines, rests four skipped checks on a written argument, and no demonstrated failure asks for it.

## Existing test assertions that change

Only these two, both in `tests/delegation.test.ts`, test "status racing original attachment". A scratch prototype of this design failed exactly these two in the focused check and passed the other 1154. With the new assertions, all 1156 passed.

- Timing "conflicting request": `assert.ok(saved.launchHeld)` becomes `assert.ok(launchUnconfirmed(saved))` and `assert.equal(saved.launchHeld, undefined)`. The inspection's binding is never confirmed, and that is now recorded as the absence of `confirmed`, not as `"inspection"`.
- The closing check for every timing: `assert.equal(!!attempts[0].launchHeld, held)` becomes `assert.equal(launchUnconfirmed(attempts[0]), held)`. It failed for "failed launch check", where an inspection bound the worker and the original read failed. The other timings pass either way.

## Risks / Trade-offs

- [A new read of `attachment` misses `confirmed`] → `launchUnconfirmed` is the only reader, and the two policy facts call it.
- [A new writer forgets `confirmed`] → The attempt is held, so the mistake refuses a delegated transition instead of allowing one.
- [A granted delivery in flight across the upgrade suspends] → With no successor in flight, it needs one explicit parent `advance`. With a delegated successor already reserved or dispatched, the successor is refused at dispatch or first begin and the parent has to recover the delivery. Old loops are abandoned.
- [Saved shape] → `confirmed` appears only on attachments of attempts that carry a grant. The status output does not expose `attachment` or `launchHeld`.
