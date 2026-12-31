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
| 17 | `not-settled` | P | A delegated transition always refuses earlier on `not-completed` |
| 18 | `bound-elsewhere` | both | Placed after `stopped` and `not-settled`, so it decides nothing today. See asymmetry 11 |
| 19 | `decision` | both | `decisionBlockingAttempt` with no clearing hold |
| 20 | `denied` | both | |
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
| Advance | `progress` | Fresh, after the parent's inspection | All except `acceptance-changed` | The acceptance is read by `successor` after this stage. |
| Advance | `settled` | Fresh, after settlement | All | Receives the acceptance `progress` read. |
| Advance | `resume` | Fresh, read right after `settled` with no await between | All | Kept as the entry guard of `resume`. |
| Advance | `reserve` (commit) | Fresh, in the transaction | All | Receives the acceptance. |
| Dispatch | `unbound` | Recovery row in `completeUnbound` | Shared entries, as recovering | Delegated entries excluded, see below. |
| Dispatch | `launch` | Fresh read in the coordinator | Shared entries | Delegated entries excluded, see below. |
| Dispatch | `submit` | The reservation row in the executor | Shared entries | Delegated entries excluded, see below. |
| Dispatch | `delegated-launch` | The same reservation row, after the launch gate, the permission-mode read and qualification | All | Only delegated entries can decide here, because `submit` checked the shared ones on the same row. |
| Dispatch | `dispatch` (commit) | Fresh, in the transaction | All, plus `dispatch-recorded` | |
| Clear | `live` | The row the phase call read | Live-call entries, plus clearance entries for a new clearance | |
| Clear | `clear` (commit) | Fresh, after `samePhase` | All | Receives the call's input and the proof's worker. |

Removed stages:

- `reserve-ready` evaluated the same row object as `resume`. Nothing in between writes to it.
- `attached` evaluated the same row as `live`, and only recording the worker's bound call happens between them. `live` keeps that ordering by reporting the entries that used to be `attached` only after it records the bound call (see Refusal forms).
- `clear-ready` evaluated the same row object as `live`.

Their external reads stay in place: settlement and `checkDelegation` in `resume`, the executor's BB reads in `live`, and the predecessor's settlement and `checkDelegation` in `phaseStep`.

The delegated dispatch entries are excluded from the stages before `delegated-launch`. That stage sits inside the delegated launch handler, which saves a refusal as the reserved attempt's diagnostic and sends the hold notice. It also follows the launch gate and the permission-mode read, which record their own outcomes. Evaluating the delegated entries earlier changes what a recovered delegated reservation records:

- At `unbound` the attempt keeps an older diagnostic, and no hold notice is sent.
- At `submit` a permission-mode change no longer records the terminal `rejected` completion, and a launch-gate refusal becomes a thrown error.

Both were shown in a scratch run, so these entries stay where they are evaluated today.

Facts no stage of an action can evaluate:

- `acceptance-changed` is not in the dispatch or clear lists. No dispatch or clearance stage has the acceptance `progress` read. Acceptance existence stays as `predecessor-unaccepted` for delegated dispatch and as the inline predecessor-acceptance check in `phaseStep`.
- `decision` is not in the dispatch or clear lists. Without the clearing hold, it would refuse the dispatch of a resume that adopts an interrupted baseline. The decision check in `phaseStep` stays as it is, with its baseline.

## Refusal forms

Each caller maps the refusing fact to the form it reports today. A fact a caller has not mapped gets the default in the last column. Only the commits can meet an unmapped fact today, and only if a field joins the compare's ignore list.

| Caller | Forms | Default |
| --- | --- | --- |
| `progress` at `lookup` | Plain report of the row it read | Plain report |
| `progress` at `progress` | `reconcileIntent` for `intent` on the parent path. Report with settlement inspection for `stopped`, `cancelled`, `not-settled`, `decision` and `denied`. Plain report for the rest | Plain report |
| `progress` at `settled` | Plain report of the fresh row | Plain report |
| `resume` at entry | `status` for `intent`. A thrown `Error` "The Loop attempt is quarantined." with the held claims for `quarantined`. Plain report for the rest | Plain report |
| `reserveAdvance` (commit) | `Error` "Cannot advance handoff … it was stopped or already moved past run …" for `stopped`, `closed` and `moved`. `Error` "The Loop attempt is quarantined." for `quarantined`. `EvidenceConflict` "No current delegation from <run>" for delegated-only facts | The compare's `EvidenceConflict` ("Loop evidence changed concurrently …") |
| `completeUnbound` at `unbound` | Return nothing, so `resume` reports the fresh row | Return nothing |
| `launch` (coordinator) | Plain report of the fresh row | Plain report |
| executor `launch` at `submit` | Return without writing | Return without writing |
| `checkDelegatedLaunch` | `Error` "Missing delegated predecessor for <successor>" for `predecessor-missing` and `predecessor-unaccepted`. `EvidenceConflict` "No current delegation from <predecessor>" for `not-requested`, `revoked`, `predecessor-no-grant`, `-held`, `-deleted`, `-cancelled` and `-not-completed`. `Error` "Missing current delegation for <predecessor>" for the rest. The delegated launch handler saves the error as the reserved attempt's diagnostic, sends the hold notice and rethrows | `Error` "Missing current delegation for <predecessor>" |
| `dispatch` (commit) | A thrown `Error` "Handoff … is quarantined (…). Nothing is dispatched." for `quarantined`. `EvidenceConflict` "No current delegation from <predecessor>" for delegated entries, raised only after the compare passes, as today. Return nothing for the rest | Return nothing, which is the compare's form |
| `live` (coordinator) | Before recording the bound call: `Error` "Clearance refused. The Loop attempt is quarantined." for `quarantined`, `Error` "Wait read-only for a current, bound Loop submission." for `missing`, `other-attempt`, `closed`, `stopped`, `outcome` and `unbound`, and `Error` "Phase differs from the current Loop assignment." for `other-phase`. After recording it: `Error` "Wait read-only for a current, verified Loop attachment." for `detached`, `bound-elsewhere`, `finished` and `cancelled`, `EvidenceConflict` "No current delegation from <predecessor>" for the grant facts 13 to 19, and `Error` "Missing current delegation for <predecessor>" for the rest of the clearance entries. A begin refusal is saved when the bound call was recorded, as today | After recording the bound call: the clearance-entry `Error` for a delegated-only fact, otherwise the attachment `Error` |
| `grantClearance` (commit) | `EvidenceConflict` "No current delegation from <predecessor>" for clearance entries | The compare's `EvidenceConflict` |
| `inspect` (trigger) | Skip the trigger and notify | Skip |

## Commit checks

Each commit evaluates its whole action list on the fresh row, after its compare and the peer archive check, as it does today. This keeps all 29 entries that the compare shadows. It adds the rest of the list, which the compare or `matchesPhaseDispatch` also shadows today. Together they refuse if a field joins the ignore list. The dispatch commit still reports delegated entries only after its compare. Each commit now receives every input its list needs: the reservation gets the acceptance `progress` read, and the clearance gets the call's attempt and phase and the proof's worker. A fact that only the compare refused before is refused in the compare's own form, so a field added to the ignore list keeps today's refusal.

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
- The `not-settled` position for delegated transitions. The entry becomes parent-only.
- The `unexpired` fact. `lease` evaluated as recovering is the same check.
- The `reserve-ready`, `attached` and `clear-ready` evaluation points.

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
| 6 | `progress` skips deletion and launch hold for D | Resolved: `progress` and `settled` evaluate them |
| 7 | Intent is not checked at the commits | Resolved: the commits evaluate it, shadowed by the compare |
| 8 | No pre-dispatch quarantine check for P | Resolved: `unbound`, `launch` and `submit` evaluate it. A reserved attempt cannot be quarantined, because quarantine requires a dispatch |
| 9 | Denial, decision and acceptance are never checked at commits | Resolved for advance: the reservation commit evaluates them, shadowed. Dispatch and clear cannot evaluate `decision` or `acceptance-changed` (see stage limits). Revision stays in `successor` and `phaseStep` |
| 10 | Predecessor cancellation is checked for P only in `progress` | Resolved within advance: `cancelled` applies on both paths at every stage. Dispatch and clear keep it delegated-only, because a parent resume after Stop has a cancelled predecessor |
| 11 | Binding is checked only for D | Resolved: `bound-elsewhere` applies on both paths. An attached but unbound current attempt implies an owner stop, which refuses first. A never-attached attempt cannot have a completed or failed completion, so `not-completed` or `not-settled` refuses first |
| 12, 13 | Redundant checks | Deleted |
| 14 | Intended | Unchanged |
| 15 | Repeated begin | Left alone |
| 16 | Projection-only predicates | The decision term comes from the advance list. The completion and diagnostic terms stay projection-only |

## Behaviour differences

What is reserved, dispatched and cleared is unchanged in every case below. The pull request description carries the full change list, with the ordering, old and new forms and the test for each.

1. **A delegated predecessor becomes ineligible during `progress`'s settlement** (asymmetry 6 and the removed `reserve-ready`). This covers worker deletion and a conflicting dispatch observation. Before: `resume` ran its host and settlement reads, then threw `EvidenceConflict` or a settlement error, which the delegated callback logs. After: `settled` returns a plain report.
2. **The acceptance is superseded during `progress`'s settlement.** Before: the parent's `advance` threw "Saved phase acceptance is not current for …" after `resume`'s reads. After: `settled` returns a plain report.
3. **A saved denial on a run with no current acceptance.** Before: the parent's `advance` returned the report with settlement inspection and `submissionDiagnostic` "No saved phase outcome for Loop run …". After: `progress` refuses on `denied` with the same report form, without `submissionDiagnostic`.
4. **A delegated successor's first begin while the predecessor already fails a clearance entry.** Before: `live` and the executor read BB, `phaseStep` read the inventory and the predecessor's settlement, then `clear-ready` threw. After: `live` throws the same class and message before those reads, and the same begin refusal is saved. The saved message differs only when one of the skipped reads would have refused first. The successor's dispatch observation is then saved by the next inspection rather than by this begin.
5. **A recoverer whose fresh read at `launch` already shows another recoverer's dispatch.** Before: it read the launch gate, permission mode, frozen selection and qualification evidence. Then the dispatch commit returned nothing, or a qualification error was thrown. After: `launch` returns a plain report of the fresh row. The losing recoverer's writes were already fenced by `records.submission`.

Orderings examined with no difference: intent with quarantine (unreachable, because a quarantine needs an unattached dispatched attempt and intent needs a live Archive clearance), owner stop with binding for D (a stop revokes a requested grant, so `revoked` refuses first), the reordered shared entries at every stage, every entry newly evaluated at a commit (shadowed by the compare) and the merged `attached` entries (same row, same position relative to the bound call).

## Size

Before: 144 entries in 16 stages. After: 21 advance, 22 dispatch plus `dispatch-recorded`, 23 clear and 7 trigger entries, 74 in total, evaluated at 12 stages and the trigger.

## Risks / Trade-offs

- **Form drift.** A caller that maps a new fact to the wrong form changes a report or a thrown class. The defaults are the compare's forms at the commits and the plain forms elsewhere, and the per-action tables pin each mapping.
- **Over-sharing.** A fact added to a list applies at every stage of the action. The limits above, and the reason for each, are part of the policy table and its test.
- **Hidden reads.** Refusing earlier skips external reads that also write bookkeeping, such as a recorded dispatch observation. Every such case is listed above, and none of them carries authority.
