---
name: openspec-loop
description: Hand an agreed OpenSpec change from a BB parent thread to OpenSpec Loop after the owner explicitly authorizes running it through archive.
---

## Hand off the change

During Explore, use any probe evidence to refine the scope and acceptance
criteria. A probe completion or approval of an idea leaves Explore active.
Start the loop when the owner explicitly authorizes a named change through
archive in the parent thread. That instruction is enough to start.

Run `bb openspec-loop start <change> --brief <brief> --json` from the parent.
Pass the agreed scope, measurable acceptance criteria, and relevant probe
conclusions as one quoted argument. For a separately selected store, pass
`--store <id>`. If OpenSpec cannot resolve the implementation checkout from
the store declaration, the owner must explicitly select the pinned parent
checkout with `--checkout <absolute-path>`.

For a complete plan with all implementation tasks unchecked, the owner can say:

> Run the existing add-greeting plan through archive. Keep the greeting in English.

Pass the owner's instruction verbatim, including constraints, on start and retry:

```sh
bb openspec-loop start add-greeting --from-existing-plan --brief 'Run the existing add-greeting plan through archive. Keep the greeting in English.' --json
```

One instruction authorizes the handoff. Independent Review reads scope and
acceptance criteria from the pinned plan. Return the run ID. Repeating the
same instruction while the run is open returns that same ID.

Report the run ID. When the owner asks for progress, run
`bb openspec-loop status [<run-id>] --json` in this parent. The coordinator
handles role assignments and ordinary closeout under the recorded scope.

## Respond to decisions

Use the recorded scope to explain a routine handoff. Bring each material
scope decision to the owner with the requested action, the evidence, and
its consequences. After the owner answers, submit the exact IDs from the
pending decision and their answer. Later workers receive the questions and
answers already resolved for the change.

```sh
bb openspec-loop answer <run-id> <attempt-id> <decision-id> --answer '<owner answer>' --json
```

For a BB native question or approval, direct the owner to the original
interaction in the worker thread. BB delivers that resolution to the
waiting turn. A saved question remains pending after Stop, including when
Archive already moved the change. If the blocker also reports a workspace
mutation, reconcile the edits with the owner and resume after answering.
If the owner requests a hold, leave the run paused with its pending decision.
Before the Archive move, use the ordinary answer command. The loop checks
that the change is still active before assigning an Archive retry.

For a decision after a confirmed Archive move, pass the owner's exact
answer with `--disposition reject` when the owner rejects delivery. The
run stays paused, and status gives a new decision ID. Use the current
decision ID with `--disposition proceed` only when the owner authorizes
delivery. Closeout revalidates the recorded move.

```sh
bb openspec-loop answer <run-id> <attempt-id> <decision-id> --answer '<owner answer>' --disposition reject --json
bb openspec-loop answer <run-id> <attempt-id> <current-decision-id> --answer '<owner answer>' --disposition proceed --json
```

## Control the run

Use these commands on the owner's explicit instruction.

```sh
bb openspec-loop stop <run-id> --json
bb openspec-loop resume <run-id> --json
```

Status identifies each worker, the current attempt, blockers and findings,
and any pending decision. A stopped run releases its claims after its
worker activity settles. If a background process report has no usable PID,
ask the owner to verify that the activity ended. Record their evidence from
the parent using the attempt ID and one-based report number shown in the
blocker. BB must also settle its active work and any reported PIDs must exit.

```sh
bb openspec-loop settle-process <run-id> <attempt-id> <report-number> --evidence '<how settlement was verified>' --json
```

If Stop cannot account for a dispatch, keep the checkout claimed while the
owner verifies the old send or spawn can no longer arrive. After BB restarts,
for example, inspect the parent's children and the worker's queue and turn
history, when present. Record the owner's evidence against the attempt shown
in status. The loop still checks for matching worker activity before release.

```sh
bb openspec-loop settle-dispatch <run-id> <attempt-id> --evidence '<BB settlement evidence>' --json
```

If a queue group is held for a Loop assignment or retry, separate the messages
in BB so the assignment or retry can run on its own.

If status is waiting on a peer's Sync, keep shared-store writers waiting
until the original run verifies Sync or restores its recorded baseline.
BB rechecks queued assignments automatically after the hold clears.
When the original run is stopped and status shows a `syncWrite` with no
`baseline.mainSpecsIndex`, ask the owner to verify that the current main-spec
index matches the pre-Sync index (or that the store had no Git index). In
that run's parent, record the owner's evidence with `syncWrite.id`. The
loop checks BB quiescence and the saved main-spec file baseline before
recording the evidence. Resume the original run on the owner's instruction.

```sh
bb openspec-loop settle-sync <run-id> <write-id> --evidence '<how the owner verified the original main-spec index>' --json
```

If status pauses on uncertain proposal provenance, ask the owner to inspect
the exact directory shown and confirm it belongs to this run. Record that
confirmation before resuming proposal edits.

```sh
bb openspec-loop adopt-proposal <run-id> <change-dir> --json
bb openspec-loop resume <run-id> --json
```

Review and verification each pause after eight
unsuccessful rounds or when equivalent findings recur on unchanged inputs.
An explicit resume starts a new round budget.

For a pending `archiveGaps` entry, use its recorded source type and ID. A
`bb-event` reference names the completed Archive command in the original
cleared worker turn, including when the destination is unknown. A `git-blob`
reference names an existing local Git blob containing the original v3
Verify-tree inventory. Historical Git ownership and index gaps without a
source type keep delivery pending. Submit evidence from the owning parent,
then resume on the owner's instruction and honor any outstanding decision.

```sh
bb openspec-loop reconcile-archive <run-id> <gap-id> --source <reference> --json
```

The completion report records the archive path, verification evidence,
main-spec outcome, and outstanding Git edits. If status shows a
`cancelled` or `delivery-unknown` report, check the parent's queue and turn
history with the owner. Request redelivery only after the owner verifies the
old report has settled without reaching the parent.

```sh
bb openspec-loop redeliver-report <run-id> <report-id> --evidence '<what the owner verified in BB>' --json
```

If a report reached the parent and delivery is still unresolved,
identify its exact request in
`bb thread log --self --all --json`. Confirm that the request's
`inputGroups` or `input` contain one exact visible copy and that BB accepted the same
request ID. From the parent, record delivery against that request, including
when the send acknowledgement and queue ID were lost. BB must have no
matching report copy left in the queue.

```sh
bb openspec-loop reconcile-report <run-id> <report-id> <request-id> --json
```

Git commits and BB thread
archival require separate owner instructions.
