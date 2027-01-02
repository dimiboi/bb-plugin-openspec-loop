# Close out a handoff

In the [owning parent](../concepts.md#terms), run `bb openspec-loop status <handoff> --json` to check the disposition and claims. Use `checkoutReleased` for the release decision and report `execution.state` separately.

| What you see | Next action |
| --- | --- |
| BB reports Archive completed | Run `bb openspec-loop advance <completed-run-id> --json`. Use the exact ID from the notice. |
| `confirmed-archive` | Report the archive, checks, Git status and whether the checkout was released. |
| A native assessment blocker or Archive escalation before intent | Inspect the [decision and applicable prerequisites](#before-archive-intent). |
| An archive intent and `settling` or a `settlement` blocker | Keep the checkout and spec root held. Recheck status after the reported work settles. |
| `inspection` with settlement clear | Report the differences and held paths. Inspect the disk state before asking for the owner's decision. |
| An archive intent with a lost reply | [Inspect by handoff ID](#inspect-an-existing-intent). |
| No intent and the owner wants to release the checkout | [Close the settled handoff](#close-without-an-archive-intent). An eligible initial unbound reservation has its own exact abandonment command. |
| A `quarantine` record | [Follow the reported recheck route](#a-quarantined-handoff) before attempting to resume. |

## Before Archive intent

Inspect the exact call, its saved outcome and any separate native blocker. For a stopped assessment or an Archive escalation needing judgment, follow [the decision procedure](review-repair-resume.md#answer-a-decision-or-stop-a-run). A clarification of a blocked Verify assessment requires fresh independent Verify from matching Apply evidence. A clarification at Archive requires matching clean Verify and a new native assessment. The eligible Archive call receives the ordered answers at clearance and still follows only its assigned helper action.

A revision invalidates earlier dependent proof. Require Revise, fresh independent Review and Apply revisiting affected tasks, then fresh independent Verify and current native assessment. Once intent exists, no question, answer, plan edit, new phase or second helper is eligible. Use settled disk reconciliation or explicit inspected resolution.

## Read the native archive outcome

Clean Verify pins the implementation, staged evidence, active artifacts, config and canonical spec inventory. Loop checks task completion because native `--yes` accepts incomplete tasks. It runs an isolated archive to establish the expected post-archive inventory. The live gate checks freshness and destination, persists the [intent and hold](../concepts.md#terms), and gives the worker authority for one foreground `openspec archive <change> --yes --json`. A peer closeout can invalidate the assessment. Registered-store archive uses a private registry entry for the verified physical store.

The Archive worker follows the cleared action. With `run-helper`, it runs the foreground helper once and ends its turn on success. With `end-call`, it ends immediately because an intent already exists. The helper stages a private copy of the binary returned by the host lookup, checks for standalone OpenSpec 2.3.0 or later, and checks the copy's digest locally before execution. See the [runtime requirements](../../README.md#requirements). If execution is blocked on the temporary filesystem, use `TMPDIR` on an executable filesystem. Follow the installer command when the diagnostic identifies an unsupported executable. Preserve a helper failure's exact diagnostic and any exit code or signal in the report, including if closeout later confirms the archive.

If the date changes before authorization, Loop can refresh the assessment. The verified snapshot, checks, plan, main specs, expected result, time zone and planning root must still match. If the refreshed assessment differs beyond its ID and destination, obtain a fresh clean Verify. Once authorized, the recorded destination stays pinned. Loop records the archive process ID and available start time and boot identity. A different parseable start time or different boot identity proves a reused PID belongs to another process. A live PID with insufficient identity evidence remains a blocker. See [Interrupted native archive reconciliation](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive-reconciliation).

The owning parent's closeout checks the disk after full writer settlement. A stopped or cancelled run, or a lost helper response after the move, can still yield confirmed archive through that check. The proof establishes the observed state under Loop's ownership and settlement checks. The bytes alone cannot identify who invoked the command. Closeout of an existing intent uses the saved destination and invokes no further archive command.

- For `confirmed-archive`, the active path is absent, archived artifacts match Verify and main specs match the expected inventory. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. Final settlement can delay `checkoutReleased` even after confirmation.
- For `inspection`, report `inspectionReason`, all of `inspection.differences`, the affected paths and the last known action. The checkout and spec root remain held. If `settlement` is absent, proceed to owner inspection.

For a new canonical `spec.md`, the assessment records exact and canonical digests. The canonical form normalizes only the spacing between the unique top-level `## Purpose` heading and its first paragraph to one blank line. The final observation checks file modes and every other byte as part of the proof.

## Inspect an existing intent

Run `bb openspec-loop status <handoff> --json` or `bb openspec-loop resume <handoff> --json` from the live owning parent. Loop checks the current execution and its retained attempt ancestry. Once the workers and processes settle, Loop rechecks the disk against the pinned intent. Confirmation needs matching disk evidence. Release needs a further settlement check.

A missing worker witness, conflicting execution identity or incomplete process inventory keeps both holds. If the parent was deleted, its protected archive hold stays with the original handoff. Resolution requires the original live parent.

## Resolve an inspection

Inspect the active and archive paths, affected specs, differences and last action in the report. If the human explicitly accepts that exact disk state, the owning parent uses the intent ID from `inspection.intentId` and the digest from `inspection.observation`. Loop records the exact parent action and trusts the parent to convey the human's direction.

```text
bb openspec-loop resolve <handoff> <intent> --observation <digest> --json
```

Loop checks settlement, re-observes the disk and checks settlement and live ownership again before releasing both claims. If the disk changed, recheck status and inspect the new evidence before seeking a decision. A successful resolution reports `owner-resolved` and preserves the inspection. Future work uses a new handoff and independent checks.

## Close without an archive intent

```text
bb openspec-loop close <handoff-or-run> --json
```

Use this on explicit owner instruction to move on from a handoff before archive intent. Close applies to a settled attached run or a proved rejection before spawn. Loop still checks the full ancestry, worker inventory and processes. A rejected launch remains held if another archive intent protects the same physical planning root. A dirty checkout or unanswered decision can remain. Report any evidence gap or live-work blocker and keep the claim held. An existing intent follows [inspection and resolution](#resolve-an-inspection).

To abandon a never-bound initial reservation with no execution evidence or predecessor, use the exact handoff ID and current attempt on explicit human instruction.

```text
bb openspec-loop close <handoff> --abandon-unbound <attempt> --json
```

Loop records `owner-closed` with the submission outcome unknown. A delayed launch cannot bind or obtain clearance after abandonment. This command applies only to initial reservations.

For `owner-closed`, report the change, attempt, last phase, any escalated outcome or failure, and any unanswered decision. Use `ownerClosure.phase`, `ownerClosure.reason` and `execution.completion` for a failed dispatch. An uncertain dispatch holds the checkout. A missing reply or worker does not prove rejection. Repeated close and ordinary resume on a closed handoff return the saved evidence. Released work leaves the composer list. Open the original preview or inspect the original handoff or run ID within the 30-day retention period. History keeps the exact calls, including superseded evidence. Use the owning parent for [private inspection](follow-progress.md#inspect-a-loop-attempt-in-bb). An open hold survives pruning.

### A deleted parent

A conflicting start can release an eligible stale claim after proving that the owning parent was deleted and that the original dispatch and all writers have settled. An archive hold, quarantine or uncertain dispatch keeps the claim held. For an archived parent, unarchive it and handle close or resume there.

### A quarantined handoff

A dispatched submission can be quarantined after its lease expires without exact binding evidence, or when an acknowledged run conflicts with the reserved identity. Use the command in `quarantine.recheck`, or run `advance` with the exact ID from the completion notice. Exact evidence can restore proof for inspection. Delivery remains quarantined until the owner's explicit resume commits a successor. If proof is still missing, report the blocker and keep the claims held. See [Quarantine](../reference/status.md#quarantine).

The parent can prepare or start one unrelated change alongside a quarantine only when Loop can prove the checkout, change directory and planning root are independent. Shared, nested, aliased or incompletely identified paths block admission. An exact replay still returns the quarantined handoff. With two records open, bare `status` lists both from saved state. Use `status <handoff>` to recheck one. Close or release the other delivery or preparation before resuming the quarantine. To release the quarantined checkout, use close only if it meets the applicable settlement or exact abandonment requirements.

### A detached process

All release proofs scan the pinned host for processes adopted by init that started after the reservation and have a working directory or open file in the checkout or change directory. A live match keeps the claim held and the diagnostic identifies the PID, command and path.

On Linux, incomplete coverage of a candidate keeps the claim held and reports `Linux process coverage incomplete` with the PID, the failed operation and the system error code when available. `cwd` reads the working directory, `fd-list` lists descriptors, `fd-link` reads a listed descriptor and `fd-table` checks whether the descriptor table is visible. After the process exits or the host can read the required evidence, recheck with `status` or repeat the blocked `close`.

## Spec

- [Native verified archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-native-verified-archive)
- [Interrupted native archive reconciliation](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive-reconciliation)
- [Main-spec proof across host RPC](../../openspec/specs/openspec-change-loop/spec.md#requirement-main-spec-proof-across-host-rpc)
- [Owner-visible closeout and execution status](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-and-execution-status)
- [Archive worker's next action](../../openspec/specs/openspec-change-loop/spec.md#requirement-archive-workers-next-action)
- [Owner closure after complete settlement](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-closure-after-complete-settlement)
- [Durable owner-closed reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-owner-closed-reporting)
- [Retention of closed handoffs](../../openspec/specs/openspec-change-loop/spec.md#requirement-retention-of-closed-handoffs)
- [Settlement across the attempt ancestry](../../openspec/specs/openspec-change-loop/spec.md#requirement-settlement-across-the-attempt-ancestry)
- [Worker settlement for a deleted parent](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-settlement-for-a-deleted-parent)
- [Detached process detection in settlement](../../openspec/specs/openspec-change-loop/spec.md#requirement-detached-process-detection-in-settlement)
- [Exact abandonment of an unbound initial submission](../../openspec/specs/openspec-change-loop/spec.md#requirement-exact-abandonment-of-an-unbound-initial-submission)
