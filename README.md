# OpenSpec Loop

OpenSpec Loop takes a named change through independent plan review,
implementation verification, and archive in the existing BB change thread.

## Start from the change thread

Explore the change and use focused probes to settle scope and acceptance
criteria. When ready, give the parent thread an explicit instruction such as:

> Run `add-greeting` through archive. Add a root-level `greeting.txt`
> containing one line, `Hello!`, followed by a newline. Use the probe
> finding that the checkout has no existing greeting.

The bundled `openspec-loop` skill starts the run and returns its ID. It
passes the agreed scope, acceptance criteria, and probe evidence together
as the start brief. The same instruction authorizes ordinary Sync and
Archive. A probe completion leaves the run unstarted.

From the parent thread, the equivalent CLI invocation is:

```sh
bb openspec-loop start add-greeting --brief 'Add greeting.txt with exactly one line containing Hello! and a final newline. The Explore probe found no existing greeting.' --json
bb openspec-loop status --json
```

For a complete plan with all implementation tasks unchecked, the owner can say:

> Run the existing add-greeting plan through archive. Keep the greeting in English.

Pass the owner's instruction verbatim, including constraints, on start and retry:

```sh
bb openspec-loop start add-greeting --from-existing-plan --brief 'Run the existing add-greeting plan through archive. Keep the greeting in English.' --json
```

One instruction authorizes the handoff. Independent Review reads scope and
acceptance criteria from the pinned plan. Return the run ID. Repeating the
same instruction while the run is open returns that same ID.

The parent must have a ready checkout on a connected BB host with Git,
OpenSpec, and the applicable OpenSpec workflows. Sync writes use Node.js
from the worker's terminal under its BB permissions. The loop supports the
built-in `spec-driven` schema. If selecting a registered store, use `--store`.
When the store does not declare an implementation root, include
`--checkout <absolute-path>` with the owner's explicit selection of the
parent's checkout. The worker must have effective write access to both roots.
On Windows the pinned host needs native Python 3.13 or newer on PATH as
`python` and a plugin data directory on a filesystem with persistent ACLs.
It creates a private directory for each grant with `os.mkdir(path, 0o700)`
before writing any payload. Python restricts this directory to the current
user and administrators. The host retains the file through pending approval
and settlement. [Python directory permissions](https://docs.python.org/3.13/library/os.html#os.mkdir)

The worker needs inherited read access to that file, in addition to its
existing checkout and planning-root permissions. Its Node launcher reads
the file once, checks its SHA-256 digest and executes the verified buffer.
A worker whose account or sandbox cannot read it reports a pre-execution
failure. Closeout does not change an ACL or request elevation for that worker.

Use ordinary directories for the selected planning root's main specs, the
active change, and its archive destination. Preflight rejects Git submodules
that contain or lie within these paths, whether tracked by the implementation
checkout, the store's repository, or a containing superproject. An initialized
submodule left on disk after staged removal also blocks an overlapping managed
path. Unrelated submodules may be initialized and clean, or deinitialized
with an empty or absent worktree. Plain-file registered stores are supported.
Use regular files for OpenSpec's `config.yaml` or `config.yml`.

Propose, Revise, and Apply check planning files and Git index entries outside
the assigned change. In the implementation checkout, this covers
`openspec/changes`. In a separate store, it covers the planning store.
Apply can still edit implementation files. Independent runs can work in their
claimed paths.
After a peer releases its claim, the loop checks those paths against the
peer's recorded file and index evidence. Older attempts without a complete
store baseline pause for inspection.

When a registered-store run observes a peer using the store as its local
checkout, it can attribute changes outside `openspec` to that peer's cleared
Apply attempt. The loop checks the starting evidence and seals the resulting
files and index when Apply settles. A registered checkout contained within
the planning root keeps the strict comparison for its shared-store files.

The loop cannot verify free-form OpenSpec `rules.specs` against projected
main-spec content. A nonempty list pauses Review before Apply when Sync
would create or rewrite a main spec. Sync checks the rules again at closeout.
Changes that leave main-spec content unchanged or only retire complete specs
can proceed with these rules configured.

Sync preserves existing spec permissions. The planning host records new spec
permissions from its process umask. If the Sync worker's umask would produce
different permissions, Sync pauses before publishing the file.

## Worker phases

| Phase | Worker | Assignment |
| --- | --- | --- |
| Propose | Author | `/openspec-propose` |
| Review | Reviewer | Independent, read-only plan assessment |
| Revise | Author | `/openspec-update-change` |
| Apply | Implementer | `/openspec-apply-change` |
| Verify | Verifier | `/openspec-verify-change` |
| Sync | Implementer | `/openspec-sync-specs` |
| Archive | Implementer | `/openspec-archive-change` |

Each skill receives the change name, checkout and selected store. Verify can
return findings even when every task is checked. The implementer fixes those
findings under the reviewed plan and records repairs and regression checks in
the worker result. Only task checkbox progress belongs in `tasks.md` during
Apply. The original verifier rechecks the findings and the full implementation.
A clean verdict permits Sync. A change to acceptance criteria requires an owner
decision and independent review of the revised plan. Apply reports the proposed
change with `decision.planRevision=true`. Answer with `--disposition proceed`
to send it to the author for revision, or `--disposition reject` to continue
under the approved plan. Outstanding verification findings survive plan review.
A completed repair must include regression evidence in the result’s `checks`.

## Follow and control a run

The loop reuses one plan author, one plan reviewer, one implementer, and
one verifier. Status shows the current phase and worker, the latest
outcome, findings, and pending decisions. Review and verification each
pause after eight unsuccessful rounds, or sooner when the same findings
recur on unchanged inputs. An explicit resume renews the round budget.

```sh
bb openspec-loop status <run-id> --json
bb openspec-loop stop <run-id> --json
bb openspec-loop resume <run-id> --json
```

Stop fences the current assignment. Status shows `stopping` and the blocker
until queued, active, and reported background work settles. When a report has
no usable PID, verify the activity has ended and record the evidence from the
parent thread using the current attempt ID and the one-based report number in
the blocker. The outgoing worker can report remaining processes during Stop.
BB activity and any reported PIDs must still settle before the checkout is
released.

Archive preparation uses a private scratch directory under the worker's
existing permissions. The native worker tool gives the cleared turn one
foreground launch command. The worker runs that command directly in the
pinned checkout. Stop revokes grants that have yet to be claimed. A command
already handed to the worker may still start while BB processes interruption
or approval. The loop retains the checkout and planning-root claims while
that submission and any OpenSpec child are unresolved.

```sh
bb openspec-loop settle-process <run-id> <attempt-id> <report-number> --evidence 'Describe how you verified the activity ended.' --json
```

If Stop cannot account for a dispatch, keep the checkout claimed until BB
confirms the old send or spawn can no longer arrive. For example, after BB
restarts, inspect the parent’s children and the worker’s queue and turn
history, when present. Use the exact attempt ID from status to record that
evidence. The loop still checks BB for matching work before it releases the
checkout.

```sh
bb openspec-loop settle-dispatch <run-id> <attempt-id> --evidence '<BB settlement evidence>' --json
```

If BB holds a group that contains a Loop assignment or retry, separate the
messages in the worker queue so BB can dispatch the assignment or retry on its
own. The worker still needs clearance for the exact current turn.

Resume reacquires the workspace and reconciles recorded work. It compares
saved successes with the evidence captured at Stop when available. Without
that evidence it repeats read-only checks or validates the writer's effects
before continuing. If an older plan writer's evidence cannot be compared,
inspect edits outside the planning artifacts before resuming Review. A saved
scope question still requires the owner's response. If a proposal directory
could not be identified while the run held the checkout, inspect the exact
directory and confirm it belongs to this run before resuming proposal edits.

If a Sync command may have written, other runs sharing the planning root
wait until the original run verifies Sync or the host confirms its files and
Git index have been restored. The host revalidates older index digests
against the live staged entries. The loop then asks BB to recheck held
worker assignments. For a stopped legacy run whose `syncWrite`
in status has no `baseline.mainSpecsIndex`, verify that the current main-spec
index matches the pre-Sync index (or that the planning store had no Git
index). From that run's parent, record how the owner verified it against
the exact `syncWrite.id`. The loop checks that BB work has settled and the
live main-spec files match the saved baseline, then records the current
index and the owner's evidence with that claim. Resume can then recheck
the saved plan.

```sh
bb openspec-loop settle-sync <run-id> <write-id> --evidence '<how the owner verified the original main-spec index>' --json
```

```sh
bb openspec-loop adopt-proposal <run-id> <change-dir> --json
bb openspec-loop resume <run-id> --json
```

For scope questions, supply the owner’s answer in the parent with the
three IDs displayed in status. Resolve native questions and approvals
using the original BB interaction in the worker thread. If the question also
reports a workspace mutation, reconcile the edits and resume after answering.
Later assignments carry the resolved questions and answers in order. The first
Apply under each clean Review must match the full workspace reviewed. Writer
boundary checks include staged main-spec changes and run before retries.
In a shared store, assignment dispatch and clearance wait while a peer's
issued Sync commands may have left unverified changes, even after the peer
stops. Verified Sync or proof that the complete main-spec baseline was
restored after the commands settled clears that wait across reload. Work
continues with fresh evidence. An Archive move counts only when the
host can match the actual archive to the verified artifacts.

```sh
bb openspec-loop answer <run-id> <attempt-id> <decision-id> --answer 'Keep the agreed scope.' --json
```

If Archive stopped before moving the change, the owner can answer its scope
question normally. The coordinator verifies the change is still active before
issuing a fresh Archive assignment. Once Archive has moved the change, a
pending scope decision requires an explicit disposition. Use
`--disposition reject` to record a rejection and keep delivery paused. If
the owner later authorizes delivery, use the new
decision ID from status with `--disposition proceed`. Closeout revalidates
the recorded move, and the final report includes the question and answer.
After an evidence upgrade, a moved version 5 Archive can finish when the host
confirms the move and the original verification and Sync evidence still match.

If an older Archive used a different date and status has no confirmed path,
look up the Archive shell command in the original implementer turn. Match the
turn with the recorded clearance and use the sequence of the completed BB
command event with its full OpenSpec JSON. The loop reads that event to
identify the destination.

For a moved version 3 run, `status` lists each Archive evidence gap with the
affected path, historical checkpoint, and supported reference type. If a
permission requirement needs the original Verify-tree inventory, use the ID of
an existing local Git blob containing that inventory. If the saved records
cannot establish historical Git ownership or staged entries, delivery stays
pending. An ordinary version 3 run in the implementation worktree can have
that gap even when the current files and implementation index match.

Submit references from the owning parent while the run is paused or stopped.
The loop checks the reference against the original receipts. An authorized
Resume rechecks delivery and preserves outstanding owner decisions.

```sh
bb openspec-loop reconcile-archive <run-id> <gap-id> --source bb-event:<worker-thread-id>:<sequence> --json
bb openspec-loop reconcile-archive <run-id> <gap-id> --source git-blob:<object-id> --json
```

```sh
bb openspec-loop answer <run-id> <attempt-id> <decision-id> --answer '<owner answer>' --disposition reject --json
bb openspec-loop answer <run-id> <attempt-id> <new-decision-id> --answer '<owner answer>' --disposition proceed --json
```

The final parent report includes the confirmed archive path, checks run
by the verifier, the main-spec outcome, and outstanding Git edits. The
report and its delivery status remain available through `status`. A
`cancelled` report has a BB cancellation receipt. `delivery-unknown` means
the row disappeared without a confirmed outcome. BB can temporarily hide a
row while dispatching it. Confirm that the queue attempt has settled and
check the parent’s turn history before requesting redelivery. Evidence of an
earlier delivery keeps the request fenced.

```sh
bb openspec-loop redeliver-report <run-id> <report-id> --evidence '<what you verified in BB>' --json
```

If a report reached the parent but its delivery is still unresolved,
use `bb thread log --self --all --json` in the parent. Find the
`client/turn/requested` event containing one exact visible copy of the
report in its `inputGroups` or `input`, and a `turn/input/accepted` event whose `data.clientRequestId`
matches that request's `data.requestId`. Supply the request ID and the
report ID from status. The loop verifies the parent's recorded events and
checks for queued copies before marking the report delivered. This also
works after regrouping and using Send Now, or after losing the queue ID
with the send acknowledgement.

```sh
bb openspec-loop reconcile-report <run-id> <report-id> <request-id> --json
```

Git commits, pushes, merges, and BB thread archival are separate actions.

## Development

Use the Node.js version pinned in `.node-version`. Node.js 24.22 fixed a
native addon crash that could occur when garbage collection freed SQLite
statements. [Node.js 24.22.0 release notes](https://nodejs.org/en/blog/release/v24.22.0)

```sh
npm ci
npm test
npm run typecheck
bb plugin types --check
bb plugin build
```

After editing the shared worker helpers, run `npm run generate:worker` and
commit the regenerated module. The test suite checks its freshness and uses
the BB CLI, Git and OpenSpec CLI for disposable build and worker fixtures.
The plugin entry points are `server.ts` and `host.ts`.

Run `npm run test:staged-closeout` on macOS with Python 3 available as
`python3`. A Python standard-library harness runs each command returned by
the packaged plugin in a fresh shell. On reload the fixture uses a Codex-format
Windows command event and the real Archive output to recover a lost worker
report. It covers both bare `cmd.exe` and an absolute executable path. For
the latter, the coordinator asks the pinned workspace host for the system
command processor identified by Windows. The fixture checks access with the test worker's
inherited permissions, updates a tracked spec, and verifies that a denied
read, missing file or altered payload fails before side effects. Its diagnostic
includes the largest spec, command lengths in UTF-16 units, exit codes and
the number of Archive invocations. The Windows directory ACL, worker identity
and command processor are outside the macOS execution coverage.
