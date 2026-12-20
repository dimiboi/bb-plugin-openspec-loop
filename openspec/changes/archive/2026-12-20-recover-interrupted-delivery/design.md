# Design

## Context

See proposal.md for why. Status already exposes the separate inputs: `automaticSteps`, `recovery` (`verify-only`, `missing-exit`, `blocked`, `advance`, `scheduled`, `resume`), `rejectedResume`, `reconciliation`, `quarantine`, `settling` or `settlement`, the stop and cancellation records, and the recovery budget slots. The closeout card (`src/closeout.ts`) maps saved fields to one reason in a fixed precedence and shows an optional `detail`. It reads only saved records, while status also computes `recovery` live.

## Goals / Non-Goals

- Goal: one read-only recovery summary derived from saved records and shared by status and the card, with status adding the live recovery action.
- Non-goal: any change to proof requirements, release authority, dispatch policy, the retry budget, quarantine, hold reasons or their precedence. Preserve the existing settlement, submission and archive behavior.

## Decisions

1. **One saved-record projection, one live action.** A function `recoverySummary(record, now)` derives the summary from saved handoff fields only and calls nothing. Each field names its saved source:
   - `state`: one of `running`, `waiting`, `scheduled`, `owner-action`, `quarantined`, `stopped` or `none`, from `ownerStopped`, `cancellation`, `decision`, `quarantine`, the open `automatic` deferral step and the recovery budget slots;
   - `cause`: the reason recorded on the open deferral step, `quarantine`, `ownerStopped`, `cancellation` or `decision`;
   - `checkpoint`: the last accepted phase and fingerprint in the record;
   - `budget`: `{ used, remaining }` from `recoveryBudget` slots;
   - `next`: the deferral step's `dueAt` or `reconciliation.nextCheckAt`, never the `quarantine.recheck` command, which belongs to `action`;
   - `protected`: checkout, change and any archive hold in the record;
   - `action`: the saved `quarantine.recheck` command, or for a quarantine with `restored` proof the explicit `resume` command for this handoff (Decision 5); otherwise `"unavailable"`.

   A field without saved evidence is `"unavailable"`. Rejected alternative: persisting the live recovery action. It would duplicate state that stock history decides and could go stale.

   Status adds the projection as `recoverySummary` and keeps every existing field. When it reports the required action, it takes the exact `advance` or `resume` command from the `recovery` value it already computes from stock history and `recoveryEligibility()`, and uses `recovery.kind` for the scheduled, eligible or exhausted distinction. It does so without dispatching or spending budget. The card uses only the saved projection, so it shows `unavailable` where nothing is saved and never reads stock. The invariant is that repeated status or card reads make no stock dispatch and spend no automatic budget.
2. **Card detail lines.** `closeoutRows` keeps `reason(r)` unchanged. It adds `recovery: string[]`, short lines built from the summary with raw errors and identifiers beyond the handoff ID omitted. `app.tsx` renders them under the reason. A closed record is never listed, so the lines vanish on release. The card RPC stays owner-filtered and read-only.
3. **Skill wording.** `recovery.kind: resume` is described as covering:
   - a stopped automatic plan revision;
   - exhausted or no longer applicable automatic recovery;
   - a rejected automatic recovery;
   - a never-dispatched reservation.

   The scheduled and due `advance` instructions use the same wording as the status reference.
4. **End-to-end trial.** Extend the packaged stock harness with `interrupted-restart` and `interrupted-stop`, based on the Verify recovery fixtures. Use `tests/bb_test_instance.py` with a fresh temporary root and the stock-integration `fixture_package` with verify-settlement worker-control auditing. In `tests/fixtures/agent.mjs` the `fail-verify` flag may hold `always`, which refuses every Verify prompt without decrementing, and an optional `fail-verify-message` file in the fixture root replaces the fixed refusal text. Refusing every prompt outlasts BB's provider retries and Loop's own retry, so stock records a terminal failed call whatever the retry count. The trial clears the flag before the plugin is re-enabled, so it is gone before any successor can be dispatched. Repeated refusals therefore stay confined to the predecessor run, and the trial asserts that the successor's Verify received no refusal. The fixture option is test-only. No other harness is needed.
   - **Restart branch.** Set `fail-verify` to `always` and `fail-verify-message` to `getaddrinfo ENOTFOUND fixture.example.com`. The parent logs the completion notice and returns immediately, and makes no status or advance call. Wait for one failed Verify call in terminal stock history, remove the flag, then disable and re-enable `openspec-loop` in that disposable server. Read the saved handoff row until it closes. Assert:
     - a confirmed infrastructure deferral;
     - exactly one automatic successor, whose new independent live Verify reaches Archive;
     - exactly one native archive invocation, a confirmed archive and checkout release;
     - the original failed call and run evidence preserved unchanged;
     - no worker-control action.
   - **Stop branch.** Repeat, with an owner stop about five seconds before the successor is due, and observe past another scheduler interval. Assert zero new clearances or successors, no budget spent and the claim still held.

   Run each case against a disposable server and host. Preserve the existing stock cases, including the stop reply assertion in `node-free-path`.
5. **Live advice decides status, saved state decides the card.**
   - A saved quarantine with `restored` proof is still a quarantine until the explicit resume transaction that removes it commits. The summary keeps `state: "quarantined"`, and the action names that explicit resume. The card shows the same from saved fields.
   - In status, when the `recovery` value computed from live history disagrees with the saved deferral, `recovery` decides `state`, `next` and `action`. For example, a deferral whose evidence changed before it was due now yields `recovery.kind: "resume"`, so the summary must not report `scheduled` or the obsolete `dueAt`. The card stays saved-only and offline.

## Risks / Trade-offs

- [Risk] Stale advice could send an operator to the wrong action. → Derive status on every read and compare it with live advice in regressions. Label the card as saved evidence.
- [Risk] Reapplying earlier recovery work could weaken the receipt or archive checks. → Reuse only the reporting changes and new trials. Keep the existing transaction, dispatch merge, retry checks and stock response tests intact.

## Migration Plan

The new fields are additive. Older handoffs use the unavailable fallback where facts are missing. No database migration is needed. Finish or close open handoffs before changing plugin versions.
