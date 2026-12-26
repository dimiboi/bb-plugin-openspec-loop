# Close out a handoff

In the [owning parent](../concepts.md#terms), run `bb openspec-loop status <handoff> --json` to check the disposition and claims. Use `checkoutReleased` for the release decision and report `stockStatus` separately.

| What you see | Next action |
| --- | --- |
| BB reports Archive completed | Run `bb openspec-loop advance <completed-run-id> --json`. Use the exact ID from the notice. |
| `confirmed-archive` | Report the archive, checks, Git status and whether the checkout was released. |
| An archive intent and `settling` or a `settlement` blocker | Keep the checkout and spec root held. Recheck status after the reported work settles. |
| `inspection` with settlement clear | Report the differences and held paths. Inspect the disk state before asking for the owner's decision. |
| An archive intent and expired Workflows history | [Inspect by handoff ID](#inspect-after-workflows-history-expires). |
| No intent and the owner wants to release the checkout | [Close the settled handoff](#close-without-an-archive-intent). An eligible initial unbound reservation has its own exact abandonment command. |
| A `quarantine` record | [Follow the reported recheck route](#a-quarantined-handoff) before attempting to resume. |

## Read the native archive outcome

Clean Verify pins the implementation, staged evidence, active artifacts, config and canonical spec inventory. Loop checks task completion because native `--yes` accepts incomplete tasks. It runs an isolated archive to establish the expected post-archive inventory. The live gate checks freshness and destination, persists the [intent and hold](../concepts.md#terms), and gives the worker authority for one foreground `openspec archive <change> --yes --json`. A peer closeout can invalidate the assessment. Registered-store archive uses a private registry entry for the verified physical store.

The Archive worker follows the cleared action, `run-helper` or `observe`. The helper stages a private copy of the binary returned by the host lookup, checks for standalone OpenSpec 2.3.0 or later, and checks the copy's digest before execution. See the [runtime requirements](../../README.md#requirements). If execution is blocked on the temporary filesystem, use `TMPDIR` on an executable filesystem. Follow the installer command when the diagnostic identifies an unsupported executable. Preserve a helper failure's exact diagnostic and any exit code or signal in the report, including if closeout later confirms the archive.

If the date changes before authorization, Loop can refresh the assessment. The verified snapshot, checks, plan, main specs, expected result, time zone and planning root must still match. If the refreshed assessment differs beyond its ID and destination, obtain a fresh clean Verify. Once authorized, the recorded destination stays pinned. Loop records the archive process ID and available start time and boot identity. A different parseable start time or different boot identity proves a reused PID belongs to another process. A live PID with insufficient identity evidence remains a blocker. See [Interrupted native archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive).

The worker's observation is followed by a fresh disk check in the owning parent's closeout after full writer settlement. A stopped or cancelled run, or a lost helper response after the move, can still yield confirmed archive through that check. Closeout of an existing intent uses the saved destination and invokes no further archive command.

- For `confirmed-archive`, the active path is absent, archived artifacts match Verify and main specs match the expected inventory. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. Final settlement can delay `checkoutReleased` even after confirmation.
- For `inspection`, report `inspectionReason`, all of `inspection.differences`, the affected paths and the last known action. The checkout and spec root remain held. If `settlement` is absent, proceed to owner inspection.

For a new canonical `spec.md`, the assessment records exact and canonical digests. The canonical form normalizes only the spacing between the unique top-level `## Purpose` heading and its first paragraph to one blank line. The final observation checks file modes and every other byte as part of the proof.

## Inspect after Workflows history expires

If Workflows reports a run in the archive handoff's chain as unknown, run `bb openspec-loop status <handoff> --json` from the live owning parent. This targeted status and exact `resolve` can use the history-free proof for the missing part of the chain. Reachable runs before the first unknown run still need full history checks. Loop checks current workers, terminals, recorded processes and detached processes before re-observing the disk. A matching observation can confirm the archive. Release requires a further settlement check.

Status without an ID, start and its replays, ordinary `resume` and `advance` cannot use the history-free archive path. A timeout, conflicting run identity or incomplete evidence keeps the holds. If the parent was deleted, its protected archive hold stays with the original handoff. Another parent has no resolution authority.

## Resolve an inspection

Inspect the active and archive paths, affected specs, differences and last action in the report. If the owner explicitly accepts that exact disk state, take the intent ID from `inspection.intentId` and the digest from `inspection.observation`.

```text
bb openspec-loop resolve <handoff> <intent> --observation <digest> --json
```

Loop checks settlement, re-observes the disk and checks settlement and live ownership again before releasing both claims. If the disk changed, recheck status and inspect the new evidence before seeking a decision. A successful resolution reports `owner-resolved` and preserves the inspection. Future work uses a new handoff and independent checks.

## Close without an archive intent

```text
bb openspec-loop close <handoff-or-run> --json
```

Use this on explicit owner instruction to move on from a bound handoff before archive intent. Close proves settlement, records the disposition and releases the parent and checkout claims. A dirty checkout or unanswered decision can remain. Report any evidence gap or live-work blocker and keep the claim held. An existing intent follows [inspection and resolution](#resolve-an-inspection).

To abandon a never-bound initial reservation with no execution evidence or predecessor, use the exact handoff ID and current attempt on explicit owner instruction.

```text
bb openspec-loop close <handoff> --abandon-unbound <attempt> --json
```

Loop records `owner-closed` with the submission outcome unknown. A delayed launch cannot bind or obtain clearance after abandonment. This command applies only to initial reservations.

For `owner-closed`, report the change, attempt, last phase, any escalated outcome or error, and any unanswered decision. For failed dispatch, `ownerClosure.phase` and `ownerClosure.stockError` identify the failure, and `ownerClosure.callPhase`, `child` and `callResult` identify the last recorded worker evidence when available. Repeated close and ordinary resume on a closed handoff return the saved evidence with `submit: false`. Use the original handoff or bound run ID to look up that evidence within the 30-day retention period.

### A run expired from Workflows

If a run in the resume chain is reported unknown, ordinary `close` can use the history-free proof and record `owner-closed` with stock history unavailable. Runs reached before the first unknown run keep all history checks. The missing portion is covered by checking every worker owned by the parent, including archived workers, for a settled turn, empty queue, and absence of live interactions, tasks and terminal commands. Known and detached processes must also be clear. Every other history failure or evidence gap keeps the claim held. See [History-free settlement proof](../../openspec/specs/openspec-change-loop/spec.md#requirement-history-free-settlement-proof) and [Scope of history-based settlement coverage](../../openspec/specs/openspec-change-loop/spec.md#requirement-scope-of-history-based-settlement-coverage).

A conflicting start can release a stale, eligible claim after settlement when Workflows reports a run as unknown or the owning parent was deleted. An archive hold or quarantine rules out stale release. When the parent still exists, an unbound dispatch or acknowledgement also blocks stale release. For an archived parent, unarchive it and handle close or resume there. See [Start a handoff](start.md#release-a-stale-claim) for admission and preparation claims.

### A quarantined handoff

A dispatched submission can be quarantined after its lease expires without exact binding evidence, or when an acknowledged run conflicts with the reserved identity. Use the command in `quarantine.recheck`, or run `advance` with the exact ID from the completion notice. Exact evidence can restore proof for inspection. Delivery remains quarantined until the owner's explicit resume commits a successor. If proof is still missing, report the blocker and keep the claims held. See [Quarantine](../reference/status.md#quarantine).

The parent can prepare or start one unrelated change alongside a quarantine only when Loop can prove the checkout, change directory and planning root are independent. Shared, nested, aliased or incompletely identified paths block admission. An exact replay still returns the quarantined handoff. With two records open, bare `status` lists both from saved state. Use `status <handoff>` to recheck one. Close or release the other delivery or preparation before resuming the quarantine. To release the quarantined checkout, use close only if it meets the applicable settlement or exact abandonment requirements.

### A detached process

All release proofs scan the pinned host for processes adopted by init that started after the reservation and have a working directory or open file in the checkout or change directory. A live match keeps the claim held and the diagnostic identifies the PID, command and path.

On Linux, incomplete coverage of a candidate keeps the claim held and reports `Linux process coverage incomplete` with the PID, the failed operation and the system error code when available. `cwd` reads the working directory, `fd-list` lists descriptors, `fd-link` reads a listed descriptor and `fd-table` checks whether the descriptor table is visible. After the process exits or the host can read the required evidence, recheck with `status` or repeat the blocked `close`.

## Spec

- [Native verified archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-native-verified-archive)
- [Interrupted native archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive)
- [Main-spec proof across host RPC](../../openspec/specs/openspec-change-loop/spec.md#requirement-main-spec-proof-across-host-rpc)
- [Owner-visible closeout disposition](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-disposition)
- [Archive worker's next action](../../openspec/specs/openspec-change-loop/spec.md#requirement-archive-workers-next-action)
- [Owner closure of a settled handoff](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-closure-of-a-settled-handoff)
- [Durable owner-closed reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-owner-closed-reporting)
- [Retention of closed handoffs](../../openspec/specs/openspec-change-loop/spec.md#requirement-retention-of-closed-handoffs)
- [History-free settlement proof](../../openspec/specs/openspec-change-loop/spec.md#requirement-history-free-settlement-proof)
- [Scope of history-based settlement coverage](../../openspec/specs/openspec-change-loop/spec.md#requirement-scope-of-history-based-settlement-coverage)
- [Detached process detection in settlement](../../openspec/specs/openspec-change-loop/spec.md#requirement-detached-process-detection-in-settlement)
- [Exact abandonment of an unbound initial submission](../../openspec/specs/openspec-change-loop/spec.md#requirement-exact-abandonment-of-an-unbound-initial-submission)
