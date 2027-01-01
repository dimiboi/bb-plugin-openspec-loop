# One fact list per launching action

## Context

The archived change "consolidate transition authority" moved the row facts behind Loop's three launching commits into `src/transition-policy.ts`. Each stage kept its own copied list, so the module holds 144 entries across 16 stages. A removal pass then found that 129 entries never change what is saved or dispatched. 29 sit at the reservation, dispatch and clearance commits, where the compare refuses the same state first. 100 sit at earlier stages, where a later stage refuses the same state. That design's inventory and its 16 numbered asymmetries are the starting point here. Its fact names are reused unchanged.

## Goals / Non-Goals

Goals: one ordered list for each launching action, shared by all its stages and its commit. Callers keep their refusal forms. Each stage limit is named with its reason, and every remaining entry is pinned by a test that fails when the entry is removed.

Non-goals: changing what is reserved, dispatched or cleared; adding a safeguard; collecting external evidence once per boundary; taking advance out of `resume`; archive closeout, decisions, result acceptance and Stop.

## The action lists

An entry marked D applies only to a delegated transition and P only to a parent transition. An entry marked "needs" is skipped at a stage that lacks that input. Facts are evaluated in the order listed, and the first one that refuses wins.

### Advance

The subject is the completed run being advanced (`run`). The current attempt and the run are the same once `moved` passes, so the attempt facts below describe that run.

| # | Fact | Applies | Notes |
| --- | --- | --- | --- |
| 1 | `moved` | both | |
| 2 | `closed` | both | |
| 3 | `unfinished` | both | |
| 4 | `quarantined` | both | |
| 5 | `intent` | both | The parent reconciles at `progress`, while a delegated transition reports |
| 6 | `archive` | D | The parent reaches Archive through `transition`, which only escalates |
| 7 | `not-completed` | D | A parent may advance a failed run with a saved acceptance |
| 8 | `no-grant` | D | |
| 9 | `revoked` | D | |
| 10 | `not-requested` | D | |
| 11 | `held` | D | Intended asymmetry 4 |
| 12 | `deleted` | D | Intended asymmetry 3 |
| 13 | `unobserved` | D | Intended asymmetry 5 |
| 14 | `predecessor-no-turn` | D | Intended asymmetry 5. For advance the predecessor is the run itself |
| 15 | `stopped` | both | |
| 16 | `cancelled` | both | |
| 17 | `not-settled` | both | A delegated transition always refuses earlier on `not-completed`, so this entry decides only for a parent. It stays on both paths, because no test can tell a parent-only marker from a shared one |
| 18 | `bound-elsewhere` | both | Placed after `stopped` and `not-settled`, so it decides nothing today. See asymmetry 11 |
| 19 | `decision` | both | `decisionBlockingAttempt` with no clearing hold |
| 20 | `denied` | both | `progress` skips it (see the stage limits) |
| 21 | `acceptance-changed` | both, needs the acceptance | |

### Dispatch

The subject is the reserved successor and its predecessor.

| # | Fact | Applies | Notes |
| --- | --- | --- | --- |
| 1 | `missing` | both | |
| 2 | `quarantined` | both | |
| 3 | `closed` | both | |
| 4 | `stopped` | both | |
| 5 | `intent` | both | |
| 6 | `bound` | both | |
| 7 | `not-reserved` | both | |
| 8 | `dispatched` | both | |
| 9 | `finished` | both | |
| 10 | `lease` | both | Refuses only a recovering dispatch, before the reserver's lease ends. Replaces `unexpired`, which was the same check made only during recovery |
| 11 | `predecessor-missing` | D | |
| 12 | `predecessor-unaccepted` | D | |
| 13 | `not-requested` | D | |
| 14 | `revoked` | D | |
| 15 | `predecessor-no-grant` | D | |
| 16 | `predecessor-held` | D | Intended asymmetry 4 |
| 17 | `predecessor-deleted` | D | Intended asymmetry 3 |
| 18 | `predecessor-cancelled` | D | A parent resume after Stop has a cancelled predecessor |
| 19 | `predecessor-not-completed` | D | |
| 20 | `predecessor-unobserved` | D | Intended asymmetry 5 |
| 21 | `predecessor-no-turn` | D | Intended asymmetry 5 |
| 22 | `predecessor-denied` | D | |

Entries 1 to 10 are the shared entries and 11 to 22 the delegated entries. `dispatch-recorded` stays as an entry specific to the dispatch commit, right after `dispatched`.

### Clear

The subject is the dispatched successor, the live call's input (attempt and phase) and its worker.

| # | Fact | Applies | Notes |
| --- | --- | --- | --- |
| 1 | `quarantined` | both | |
| 2 | `missing` | both | |
| 3 | `other-attempt` | both, needs the input | |
| 4 | `closed` | both | |
| 5 | `stopped` | both | |
| 6 | `outcome` | both | |
| 7 | `unbound` | both | |
| 8 | `other-phase` | both, needs the input | |
| 9 | `detached` | both, needs the worker | |
| 10 | `bound-elsewhere` | both | |
| 11 | `finished` | both | |
| 12 | `cancelled` | both | |
| 13 | `not-requested` | D, new clearance | |
| 14 | `revoked` | D, new clearance | |
| 15 | `predecessor-no-grant` | D, new clearance | |
| 16 | `predecessor-held` | D, new clearance | Intended asymmetry 4 |
| 17 | `predecessor-deleted` | D, new clearance | Intended asymmetry 3 |
| 18 | `predecessor-cancelled` | D, new clearance | |
| 19 | `predecessor-not-completed` | D, new clearance | |
| 20 | `predecessor-unobserved` | D, new clearance | Intended asymmetry 5 |
| 21 | `predecessor-no-turn` | D, new clearance | Intended asymmetry 5 |
| 22 | `intent` | D, new clearance | An Archive worker keeps calling after its own intent |
| 23 | `predecessor-denied` | D, new clearance | |

Entries 1 to 12 are the live-call entries. They apply to every phase call, as `live` and `attached` checked them before. Entries 13 to 23 are the clearance entries. They apply only to a new clearance: a `begin` while the row records no clearance. A repeated begin, `opened`, `result` and the Archive actions skip them, so predecessor cleanup or deletion never refuses a successor's later calls (asymmetry 15 stays).

### Completion trigger

The trigger keeps its own list unchanged (`no-grant`, `held`, `not-completed`, `archive`, `unobserved`, `deleted`, `archived`). It reads only the attempt and selects a candidate for `progress` (intended asymmetries 1 and 2).

## Which stage evaluates what

| Action | Stage | Row | Evaluates | Limit and reason |
| --- | --- | --- | --- | --- |
| Advance | `lookup` | The run's row before the parent's inspection | `moved`, `closed` | `lookup` comes before the parent's inspection, which records completion, attachment, dispatch evidence, denial and deletion. Refusing anything else here would skip that inspection and replace the settled report with a plain one. For a delegated transition `progress` follows with no external read between, so nothing is lost. |
| Advance | `progress` | Fresh, after the parent's inspection | All except `denied` and `acceptance-changed` | `successor` reads the acceptance after this stage. `denied` is left to `successor` and settlement, see below. |
| Advance | `resume` | Fresh, at the entry of `resume`, after settlement | All | Receives the acceptance `progress` read. It is the only advance stage between settlement and the reservation. |
| Advance | `reserve` (commit) | Fresh, in the transaction | All | Receives the acceptance. |
| Dispatch | `unbound` | Recovery row in `completeUnbound` | Shared entries, as recovering | Delegated entries excluded, see below. |
| Dispatch | `launch` | Fresh read in the coordinator | Shared entries | Delegated entries excluded, see below. |
| Dispatch | `submit` | The reservation row in the executor | Shared entries | Delegated entries excluded, see below. |
| Dispatch | `delegated-launch` | The same reservation row, after the launch gate, the permission-mode read and qualification | Delegated entries | `submit` evaluated the shared entries on the same row object, and nothing in between writes to it. A later clock can only let `lease` pass. |
| Dispatch | `dispatch` (commit) | Fresh, in the transaction | All, plus `dispatch-recorded` | |
| Clear | `live` | The row the phase call read | Live-call entries, plus clearance entries for a new clearance | |
| Clear | `clear` (commit) | Fresh, after `samePhase` | All | Receives the call's input and the proof's worker. |

Removed stages:

- `settled` evaluated the fresh row after settlement. `progress` then called `resume`, whose entry read the same row again with no await between. Of the two, the `resume` entry stays, because it keeps the forms that `main` gives there: `status` for `intent` and a thrown error for `quarantined`. With the acceptance it now receives, it refuses every fact `settled` refused, in the same plain report.
- `reserve-ready` evaluated the same row object as `resume`. Nothing in between writes to it.
- `attached` evaluated the same row as `live`, and only recording the worker's bound call happens between them. `live` keeps that ordering by reporting the entries that used to be `attached` only after it records the bound call (see Refusal forms).
- `clear-ready` evaluated the same row object as `live`.

Their external reads stay in place: settlement and `checkDelegation` in `resume`, the executor's BB reads in `live`, and the predecessor's settlement and `checkDelegation` in `phaseStep`.

The delegated dispatch entries are excluded from the stages before `delegated-launch`. That stage sits inside the delegated launch handler, which saves a refusal as the reserved attempt's diagnostic and sends the hold notice. It also follows the launch gate and the permission-mode read, which record their own outcomes. Evaluating the delegated entries earlier changes what a recovered delegated reservation records:

- At `unbound` the attempt keeps an older diagnostic, and no hold notice is sent.
- At `submit` a permission-mode change no longer records the terminal `rejected` completion, and a launch-gate refusal becomes a thrown error.

Both were shown in a scratch run, so these entries stay where they are evaluated today.

`progress` does not evaluate `denied`. On the parent path, `successor` runs after `progress` and refuses a run with no current acceptance. Its report adds `submissionDiagnostic` "No saved phase outcome for Loop run …", which `docs/reference/status.md` documents. For a run with an acceptance, settlement reports a saved denial in its own form (`reportSettledDenial`). Refusing `denied` at `progress` would drop that diagnostic for a denied run with no acceptance. A scratch run with this limit gave the same report as `main`. `resume` and the reservation commit still evaluate `denied`.

Facts that are not in a list:

- `acceptance-changed` is not in the dispatch or clear lists. No dispatch or clearance stage has the acceptance `progress` read. Acceptance existence stays as `predecessor-unaccepted` for delegated dispatch and as the inline predecessor-acceptance check in `phaseStep`.
- `decision` is not added to the dispatch or clear lists, for two reasons. The decision check in `phaseStep` is narrower: it exempts a begin whose submission carries a resume fingerprint, and it stays as it is. And adding `decision` to dispatch, even with the clearing hold, has not been shown safe. For example, `observeScope` can open drift decisions while a reserved attempt waits to launch. Without the clearing hold, it would also refuse the dispatch of a resume that adopts an interrupted baseline.
- `no-grant` for the successor is not in the dispatch or clear lists. The reservation transaction derives the successor's grant from the request grant and revocation, which it checks, so the dispatch and clearance of a delegated successor never meet a successor without a grant.
- `denied` for the current attempt is not in the dispatch or clear lists. A denial is saved only on an attempt that already has a completion (`recordDenial`), or on an acceptance that a later call of the same attempt saved, and neither exists before dispatch or the first clearance. Both actions refuse a finished attempt first (`finished`, and `outcome` for clear), and on `main` no later live call is refused by `denied` either.

## Refusal forms

Each caller maps the refusing fact to the form it reports today. A fact a caller has not mapped gets the default in the last column. Only the commits can meet an unmapped fact today, and only if a field joins the compare's ignore list.

| Caller | Forms | Default |
| --- | --- | --- |
| `progress` at `lookup` | Plain report of the row it read | Plain report |
| `progress` at `progress` | `reconcileIntent` for `intent` on the parent path. Report with settlement inspection for `stopped`, `cancelled`, `not-settled` and `decision`. Plain report for the rest | Plain report |
| `resume` at entry | `status` for `intent`. A thrown `Error` "The Loop attempt is quarantined." with the held claims for `quarantined`. Plain report for the rest | Plain report |
| `reserveAdvance` (commit) | `Error` "Cannot advance handoff … it was stopped or already moved past run …" for `stopped`, `closed` and `moved`. `Error` "The Loop attempt is quarantined." for `quarantined`. On the delegated path, `EvidenceConflict` "No current delegation from <run>" for `not-requested`, `revoked`, `no-grant`, `held`, `deleted`, `cancelled` and `not-completed`, the facts the commit reported that way on `main`. The compare's form for every other fact, including `cancelled` on the parent path | The compare's `EvidenceConflict` ("Loop evidence changed concurrently …") |
| `completeUnbound` at `unbound` | Return nothing, so `resume` reports the fresh row | Return nothing |
| `launch` (coordinator) | Plain report of the fresh row | Plain report |
| executor `launch` at `submit` | Return without writing | Return without writing |
| `checkDelegatedLaunch` | `Error` "Missing delegated predecessor for <successor>" for `predecessor-missing` and `predecessor-unaccepted`. `EvidenceConflict` "No current delegation from <predecessor>" for `not-requested`, `revoked`, `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled` and `-not-completed`. `Error` "Missing current delegation for <predecessor>" for the rest. The delegated launch handler saves the error as the reserved attempt's diagnostic, sends the hold notice and rethrows | `Error` "Missing current delegation for <predecessor>" |
| `dispatch` (commit) | A thrown `Error` "Handoff … is quarantined (…). Nothing is dispatched." for `quarantined`. `EvidenceConflict` "No current delegation from <predecessor>" for `not-requested`, `revoked`, `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled` and `-not-completed`, raised only after the compare passes, as today. Return nothing for the rest, including the other delegated entries | Return nothing, which is the compare's form |
| `live` (coordinator) | Before recording the bound call: `Error` "Clearance refused. The Loop attempt is quarantined." for `quarantined`, `Error` "Wait read-only for a current, bound Loop submission." for `missing`, `other-attempt`, `closed`, `stopped`, `outcome` and `unbound`, and `Error` "Phase differs from the current Loop assignment." for `other-phase`. After recording it: `Error` "Wait read-only for a current, verified Loop attachment." for `detached`, `bound-elsewhere`, `finished` and `cancelled`, `EvidenceConflict` "No current delegation from <predecessor>" for the grant facts 13 to 19, and `Error` "Missing current delegation for <predecessor>" for the rest of the clearance entries. A begin refusal is saved when the bound call was recorded, as today | After recording the bound call: the clearance-entry `Error` for a delegated-only fact, otherwise the attachment `Error` |
| `grantClearance` (commit) | `EvidenceConflict` "No current delegation from <predecessor>" for `not-requested`, `revoked`, `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled` and `-not-completed`, the facts the commit checked on `main`. The compare's form for every other fact | The compare's `EvidenceConflict` |
| `inspect` (trigger) | Skip the trigger and notify | Skip |

## Commit checks

Each commit evaluates its whole action list on the fresh row, at the point where it evaluates its list today. The reservation and clearance commits evaluate it after their compare and the peer archive check. The dispatch commit evaluates it before its compare: it throws for `quarantined`, returns nothing for most facts, and raises the delegation conflict only after the compare passes. This keeps all 29 entries that the compare shadows. It adds the rest of the list, which the compare or `matchesPhaseDispatch` also shadows today. Together they refuse if a field joins the ignore list. Each commit now receives every input its list needs: the reservation gets the acceptance `progress` read, and the clearance gets the call's attempt and phase and the proof's worker.

One rule sets the commit forms. A fact the commit reported on `main` keeps that form. A fact that only the compare refused before is refused in the compare's own form, so a field added to the ignore list keeps today's refusal. The refusal table applies this rule to each commit.

The ignore-list contract cases are not changed.

## Status projection

`continuation` keeps its precedence of `explicit`, `ended`, `revoked`, `suspended`, then `granted`. Each category is a named part of the advance list, evaluated on the current attempt for a delegated transition:

| Value | Facts |
| --- | --- |
| `explicit` | `not-requested` |
| `ended` | `closed`, `intent`, `archive` |
| `revoked` | `revoked`, `stopped`, `cancelled` |
| `suspended` | `no-grant`, `quarantined`, `held`, `denied`, `decision`, plus two projection-only terms: any completion and any diagnostic on the current attempt |

The term "any decision without `reserved`" is replaced by the `decision` fact. Like `phaseStep`, the projection passes the hold that the current attempt's reservation carries (`args.interrupted.hold`) as the clearing hold. The other advance facts stay out of the projection:

- `moved` and `acceptance-changed` need a run and an acceptance.
- `unfinished`, `not-completed` and `not-settled` describe the completion the projection waits for, and any completion already suspends.
- `bound-elsewhere`, `unobserved` and `predecessor-no-turn` are unset while an attempt launches.
- `deleted` is followed by a recorded deleted completion, which suspends.

Every reachable row reports the same value as before:

- An unanswered owner decision is always opened together with an unreserved decision record (`openDecision`), and `answer` sets both answers. That record already suspends.
- An interrupted hold is written only while the current attempt has a completion, which already suspends. It stays on the row only for the attempt reserved to clear it, which the clearing hold exempts. A scratch run showed this window reports `granted` before and after the change.

Two rows of the pure projection table change from `granted` to `suspended`: "decision awaiting the owner", which sets an unanswered decision with no record, and "decision hold", which sets a hold that the current attempt was not reserved to clear. Without the clearing hold, the window after a resume that adopts a baseline would report `suspended` while no parent action is pending. A scratch run showed that too, so the design rejects it.

`docs/reference/status.md` and the canonical spec stay as written.

## What is deleted

- The successor-grant check (`no-grant`) and the submission-reason check (`not-delegated`) in `checkDelegatedLaunch`. The reservation transaction derives the successor's grant from the request grant and revocation, which it checks, and writes the `delegated` trigger together with the submission reason. The fact `not-delegated` is removed from the policy.
- The `unexpired` fact. `lease` evaluated as recovering is the same check.
- The `settled`, `reserve-ready`, `attached` and `clear-ready` evaluation points.

## What is left alone

- A repeated begin on an already recorded clearance skips the clearance entries, because it grants nothing new.
- The sole-dispatch check stays at its place in settlement (`checkWorker`), with its error and wrapping.
- The compare ignore list and its contract cases.
- Archive closeout, the decision checks in `phaseStep`, `successor`, result acceptance and Stop.
- The completion trigger's list and the peer archive hold (intended asymmetries 1, 2 and 14).

## Asymmetries after this change

| # | Before | After |
| --- | --- | --- |
| 1, 2 | Intended | Unchanged: the trigger keeps its own list |
| 3, 4, 5 | Intended | Unchanged: delegated-only entries in all three lists |
| 6 | `progress` skips deletion and launch hold for D | Resolved: `progress` and `resume` evaluate them |
| 7 | Intent is not checked at the commits | Resolved: the commits evaluate it, shadowed by the compare |
| 8 | No pre-dispatch quarantine check for P | Resolved: `unbound`, `launch` and `submit` evaluate it. The reservation row that `submit` reads cannot be quarantined, because quarantine requires a dispatch. The fresh read at `launch` can show a quarantined dispatch made by another recoverer (difference 4) |
| 9 | Denial, decision and acceptance are never checked at commits | Resolved for advance: the reservation commit evaluates them, shadowed. Dispatch and clear do not evaluate `decision`, `acceptance-changed` or the current attempt's `denied`, for the reasons under "Facts that are not in a list". Revision stays in `successor` and `phaseStep` |
| 10 | Predecessor cancellation is checked for P only in `progress` | Resolved within advance: `cancelled` applies on both paths at every stage. Dispatch and clear keep it delegated-only, because a parent resume after Stop has a cancelled predecessor |
| 11 | Binding is checked only for D | Resolved: `bound-elsewhere` applies on both paths. An attached but unbound current attempt implies an owner stop, which refuses first. A never-attached attempt cannot have a completed or failed completion, so `not-completed` or `not-settled` refuses first |
| 12, 13 | Redundant checks | Deleted |
| 14 | Intended | Unchanged |
| 15 | Repeated begin | Left alone |
| 16 | Projection-only predicates | The decision term comes from the advance list. The completion and diagnostic terms stay projection-only |

## Behaviour differences

What is reserved, dispatched and cleared is unchanged in every case below. The pull request description carries the full change list, with the ordering, old and new forms and the test for each.

1. **A delegated predecessor becomes ineligible during `progress`'s settlement** (asymmetry 6 and the removed `reserve-ready`). This covers worker deletion and a conflicting dispatch observation. A launch hold cannot land here, because it is written only on an attempt without a completion. Before: `resume` ran its host and settlement reads, then threw `EvidenceConflict` or a settlement error, which the delegated callback logs. After: the entry of `resume` returns a plain report, which the delegated callback discards. The same facts can also land between the trigger and `progress` when a delegated successor's completion during spawn is drained by `continueFrom` after `notify`. The outcome is the same. `predecessor-no-turn` is not in the trigger list, and it does not need to be. A `completed` completion is saved only from the identified original turn's `turn/completed` event, in the same write that confirms the original dispatch with its turn ID (`dispatchEvidence`, `recordDispatch`). A saved turn ID is never replaced by a dispatch without one (`confirmsOriginal`). So a completed run always has `dispatch.turnId`.
2. **The acceptance is superseded during `progress`'s settlement.** Before: the parent's `advance` threw "Saved phase acceptance is not current for …" after `resume`'s reads. After: the entry of `resume`, which now receives the acceptance, returns a plain report.
3. **A delegated successor's first begin while the predecessor already fails a clearance entry.** This case is deterministic, not a race. The facts are on the row the call read, and `clear-ready` evaluated that same row object. Before: `live` and the executor read BB, `phaseStep` read the inventory and settled the predecessor, then `clear-ready` threw. After: `live` throws the same class and message before those steps, and saves the same begin refusal. Two things differ. The successor's dispatch observation, which the executor's read recorded during this begin, is saved by the next inspection instead. And the message differs when a skipped step would have refused first: the executor's worker and execution-option reads, the inventory read, the predecessor's settlement, or `phaseStep`'s pending-decision and accepted-escalation row checks.
4. **A recoverer whose fresh read at `launch` already shows another recoverer's dispatch.** Before: it read the launch gate, permission mode, frozen selection and qualification evidence, and then one of these happened:
   - The dispatch commit returned nothing.
   - A qualification error was thrown.
   - If an inspection had quarantined that dispatch (`quarantineLaunch` needs only `dispatchedAt`, no attachment and an expired lease, and a recovered reservation's lease has expired), the dispatch commit threw `Error` "Handoff … is quarantined (ambiguous-dispatch). Nothing is dispatched."

   The same held when the other dispatch had already finished, for example with a `rejected` completion. For a delegated reservation, the losing recoverer also ran the delegated launch handler, whose `finally` calls `notifyHold` and can send a "no verified worker" hold notice. After: `launch` returns a plain report of the fresh row, which reports the quarantined case as `held`. The losing recoverer sends no hold notice. There is one dispatch in both. The losing recoverer's writes were already fenced by `records.submission`.

Orderings examined with no difference:

- Intent with quarantine. This is unreachable: a quarantine needs an unattached dispatched attempt, and intent needs a live Archive clearance.
- Owner stop with binding for D. A stop revokes a requested grant, so `revoked` refuses first.
- The reordered shared entries at every stage.
- Every entry newly evaluated at a commit, which the compare shadows.
- The merged `attached` entries: same row, same position relative to the bound call.
- The shared entries no longer evaluated at `delegated-launch`, because `submit` refused them on the same row object.
- The merged `settled` and `resume` evaluations, which read the same state with no await between.
- A parent run's `cancelled` newly evaluated at `resume`. A Stop records a cancellation only while the attempt has no completion (`matchesDispatchTarget`), so it cannot land during an advance.

## Existing test assertions that change

These are the only edits to existing assertions in `tests/transition-policy.test.ts`. No assertion in another test file changes. A scratch prototype of this design fails exactly these tests in F, and passes every other test there:

- **The per-stage cases** ("policy parent …" and "policy delegated …"). The whole family is replaced by one table per action and a stage-limit table (tasks 2.4, 3.4 and 4.4). The prototype run against the old cases fails these 31, which shows where a stage's entries change:
  - Parent, now refused: `progress` `bound-elsewhere`; `reserve` `predecessor-cancelled`.
  - Parent, removed stages: `reserve-ready` `closed`, `stopped`, `intent`, `quarantined`, `predecessor-cancelled` and `predecessor-denied`; `clear-ready` `closed`, `stopped` and `quarantined`.
  - Both paths: `unbound` `unexpired`, which is replaced by `lease`.
  - Delegated, removed stage: `reserve-ready` `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled`, `-not-completed`, `-unobserved` and `-denied`.
  - Delegated, reserve: `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled` and `-not-completed`. The advance list names these facts as `no-grant`, `held`, `deleted`, `cancelled` and `not-completed` on the run itself.
  - Delegated, `delegated-launch`: `no-grant` and `not-delegated` (deleted); `closed`, `stopped`, `intent` and `quarantined` (now refused at `submit`).
- **"a parent transition tolerates the facts its boundaries leave unchecked"** and **"a delegated transition tolerates the facts its boundaries leave unchecked"** are deleted. Each pair that is now evaluated moves to its action's table. Each pair that is still not evaluated moves to a named case in the stage-limit table:
  - `progress` `predecessor-held` and `predecessor-deleted`: the advance table (`held` and `deleted` at `progress`).
  - `reserve`, `dispatch` and `clear` `intent`; `launch`, `submit` and `unbound` `quarantined`; `reserve` `denied` and `decision`: the action tables.
  - `dispatch` and `clear` `decision`: the stage-limit case for `decision`.
  - `delegated-launch` and `dispatch` `acceptance-replaced`: the stage-limit case for `acceptance-changed`.
  - `dispatch` and `clear` `no-grant`: the stage-limit case for the successor's grant.
  - `dispatch` and `clear` `denied`: the stage-limit case for the current attempt's denial.
  - `dispatch` `not-delegated`: deleted with the fact.
- **"the status projection reports the grant from its own terms"**: the rows "decision awaiting the owner" and "decision hold" change from `granted` to `suspended`, and a row "hold the current attempt clears" expecting `granted` is added (task 5.1).

## Size

Before: 144 entries in 16 stages. After: 21 advance, 22 dispatch plus `dispatch-recorded`, 23 clear and 7 trigger entries, 74 in total, evaluated at 11 stages and the trigger.

## Risks / Trade-offs

- **Form drift.** A caller that maps a new fact to the wrong form changes a report or a thrown class. The defaults are the compare's forms at the commits and the plain forms elsewhere, and the per-action tables pin each mapping.
- **Over-sharing.** A fact added to a list applies at every stage of the action. The limits above, and the reason for each, are part of the policy table and its test.
- **Hidden reads.** Refusing earlier skips external reads that also write bookkeeping, such as a recorded dispatch observation. Every such case is listed above, and none of them carries authority.
