# Close out a handoff

Read this when Archive ran, the owner needs to resolve an inspection, or the owner wants to release a settled checkout.

## Read the native archive outcome

Loop checks that tracked tasks are complete because native `--yes` accepts incomplete tasks. Clean Verify pins the implementation, staged evidence, active artifacts, config and canonical spec inventory. Loop uses an isolated native archive to obtain the expected post-archive spec inventory. The live gate checks freshness and destination, persists the [archive intent and hold](../concepts.md#terms), and authorizes one foreground `openspec archive <change> --yes --json`. A peer closeout during the gate can invalidate the baseline. Registered-store archive uses a private registry entry for the verified physical store.

A cleared Archive worker runs the packaged helper for `run-helper` or observes an existing intent for `observe`. A failed helper's exact diagnostic and available exit status stay in the call evidence. After the worker's observation, the [owning parent](../concepts.md#terms) checks status. Once writer settlement allows a fresh disk observation, Loop reports the matching [disposition](../concepts.md#terms).

On macOS and Linux, the worker uses the `openspec` that the BB host resolved at start, not a search of its own PATH. It stages a private copy, checks the copy is a binary and reports OpenSpec 2.3.0 or newer, records the archive process PID and the copy's digest, and launches the copy only if the digest is unchanged. A newer release qualifies without a plugin update. If the worker's temporary filesystem forbids execution, set `TMPDIR` to an executable filesystem. Every refusal names the path and gives the official installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`.

If the machine sleeps and the archive date changes before authorization, the worker's next gate repeats the native assessment on the same verified inputs. Loop accepts the refreshed assessment only when everything except the destination and assessment ID is identical: checks, verified snapshot, plan and main-spec digests, expected result, time zone and planning root. Any difference refuses with no intent and no invocation, and a fresh clean Verify is required. Once an intent exists, a later date never retargets it, and status and observation keep the original destination. At authorization Loop also records the helper's process start time and host boot identity where the host can read them. A later check treats the same process ID with a different, parseable start time or a different boot identity as exited, so a reused ID no longer holds the checkout. An identity that is missing or unreadable keeps the process counted as running. See [Interrupted native archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive).

| What happened | What to report |
| --- | --- |
| Native archive completed with matching evidence | `confirmed-archive`. The active path is absent, archived artifacts match Verify and main specs match the expected inventory. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. |
| The response was lost after the move | A fresh observation after settlement can confirm the same archive with zero additional live archive commands. |
| Disk state is partial, ambiguous or conflicting | `inspection`. Report `inspectionReason` and all of `inspection.differences`, including affected paths and the last known action. The holds stay in place. |

For a canonical `spec.md` created by Archive, the assessment stores both the exact digest and a canonical digest computed from the expected raw bytes, normalizing only the spacing between the unique top-level `## Purpose` heading and its first paragraph to one blank line. At observation time Loop applies the same documented canonicalization to the live bytes; the file must have the expected mode, and every other byte must match. The final observation still checks the live bytes and modes. Owner status can apply the same proof to a saved inspection after settlement, with no second archive invocation or writes to the files.

While Loop waits for [settlement](../concepts.md#settlement), status can report a blocker and a held checkout. Once confirmed, the outcome remains visible even if a final settlement check delays release. Read `checkoutReleased` for this handoff's release state and report `stockStatus` separately. See [Status JSON](../reference/status.md) for field definitions.

Supported BB exposes stock call and worker identity, but the SDK provides no operation-scoped write fence that Loop can verify through the confirmation commit. Stock can accept the Archive result while its worker is active, and a corrective turn can reuse the same call and worker. Loop keeps both holds and waits for full settlement before taking the fresh observation used for confirmation.

Use the current `settlement` diagnostic to decide whether to check status again after writers settle. A recorded writer PID requires separate evidence to determine its current state. When status reports `inspection` and omits `settlement`, report the inspection reason and held checkout and spec root, then proceed to owner inspection.

## Inspect after Workflows history expires

If Workflows has deleted the archive run, two owner commands still work while the owning parent exists: `bb openspec-loop status <handoff> --json`, which must name the handoff, and exact `resolve`. Loop checks each reachable run with its full history, and uses the history-free proof for the missing part: current workers, terminals, recorded processes and detached processes. Confirmation needs that proof, verification evidence and a fresh matching disk observation, with settlement checked again before release. A stable inspection closes only by exact `resolve` after renewed settlement and a matching re-observation. `resolve` checks settlement and the live owner once more after that re-observation and before it records anything, so a deleted owner or any live worker, terminal or process then keeps the holds. Loop never invokes Archive again on this route.

The holds stay, with a blocker reading "archive run <id> expired from Workflows; history-free proof failed: <reason>", when proof is missing, a worker or process may be active, run identity conflicts, or Workflows fails for any reason other than reporting the run as unknown, such as a timeout. Status without a handoff ID, start and its replays, `resume` and `advance` never use this route: they keep the holds and report a blocker naming the expired run. If the owning parent thread was deleted, nobody can run it: another parent's start is refused with a message that the archive hold stays protected and no other parent inherits resolution authority.

## Resolve an inspection

Inspect the active and archive paths, affected specs, differences and last action in the report. Once earlier execution is settled, the owner can explicitly accept the exact observation. Loop rechecks the intent and observation before releasing the checkout claim and archive hold.

```text
bb openspec-loop resolve <handoff> <intent> --observation <digest> --json
```

Status reports `owner-resolved` and preserves the inspection with the archive outcome field omitted. Future work requires a new handoff and independent checks.

## Close without an archive intent

```text
bb openspec-loop close <handoff-or-run> --json
```

On explicit owner instruction, close a bound, settled handoff before archive intent. Close updates Loop metadata and releases the parent and checkout claims. A clean checkout, design answer and active change directory are unnecessary. Incomplete evidence or outstanding work keeps the claim held. An archive intent follows the inspection path above.

For an initial unbound submission without execution evidence or a predecessor, the owning parent can explicitly abandon the exact reservation.

```text
bb openspec-loop close <handoff> --abandon-unbound <attempt> --json
```

Loop records `owner-closed` with submission outcome unknown. A delayed launch cannot bind or obtain clearance after abandonment. An unbound resume stays on the inspection path.

### A run expired from Workflows

Workflows deletes a finished run after its retention period. When close finds a run of the handoff's resume chain reported as unknown, it proves settlement from current state instead of stock history, and records `owner-closed` with the stock fields unavailable. The proof lists every worker the owner owns, archived ones included, and requires each to be idle or to have ended its turn in error, with no queued work, pending interaction, background task or live terminal. Recorded processes must be gone. Every run the walk reaches before the first unknown run still passes the full history-based checks; that run and the runs behind it are exempt. See [History-free settlement proof](../../openspec/specs/openspec-change-loop/spec.md#requirement-history-free-settlement-proof) and [Scope of history-based settlement coverage](../../openspec/specs/openspec-change-loop/spec.md#requirement-scope-of-history-based-settlement-coverage). A failing check names the blocker and keeps the claim. Any other history failure keeps its ordinary refusal.

### A quarantined handoff

A handoff is quarantined when a dispatched submission still has no acknowledgement or exact completion notice after its lease expired, or when its acknowledged run belongs to another environment. Status shows `quarantine` with the missing evidence. Run the status command it names again, or advance the exact completed run ID. That binds the run for inspection and records restored proof without reactivating delivery. A verified late acknowledgement or a definitive stock rejection records restored proof the same way. Then resume the handoff explicitly. The quarantine is removed only when that resume commits, so a failed resume leaves it in place. Until then clearance is refused, and resume is refused before restored proof.

Another parent's start never releases a quarantined handoff as `stale-released`, whether its owner exists or was deleted, and it never releases one with an unbound `dispatching` or `acknowledged` submission while its owner exists, even when Workflows reports a run of its chain as unknown. The refusal keeps every claim and names the status and resume route. A handoff that is not quarantined and whose owner was deleted is still released after the settlement proof, because deleting the owner ended its runs. See [Quarantine](../reference/status.md#quarantine).

A quarantined handoff does not lock its parent. The same parent can prepare or start one unrelated change beside it, only when the new checkout, change directory and planning root are each proven independent of the quarantined handoff's paths. The same path, a symlink alias, a nested or shared path, or missing or partial workspace identity refuses the admission and names the quarantined handoff. An exact replay of the quarantined handoff's request still returns that handoff. The parent still has at most one active, non-quarantined delivery or preparation. While two records are open, `bb openspec-loop status` without an ID lists both from stored state without rechecking either. Run `status <handoff>` to recheck one. Close, stop, resume and the other controls always take an exact handoff ID. A failed `advance` quarantines a handoff only when it can name that handoff exactly. Resume of a quarantined handoff with restored proof is refused while the same parent has another active delivery or preparation, and the refusal names it. Close or release that work first, then resume.

Quarantine limits: Loop never guesses a quarantined handoff's outcome, so nothing rolls its delivery back for you. Its checkout, change and any archive hold stay claimed until you resume it, or close it after inspecting the checkout yourself.

### A detached process

Every settlement proof that releases a checkout, whether ordinary close, confirmed archive release, inspected resolution or a stale release at start, also scans the pinned host for a detached process: one adopted by init after its parent exited, started after the handoff was reserved, with its working directory or an open file inside the checkout or change directory. Close names the process ID, command and path and keeps the claim until it exits. If the host cannot list processes, the refusal names that coverage gap. See [Detached process detection in settlement](../../openspec/specs/openspec-change-loop/spec.md#requirement-detached-process-detection-in-settlement).

Report `owner-closed` with the original change and attempt, last phase, escalated outcome or error, and any unanswered decision. Show `stockStatus` separately. For a failure between phases, read `ownerClosure.phase` and `ownerClosure.stockError` for the failed dispatch, and `callPhase`, `child` and `callResult` in the closure record for the last worker. The original handoff and bound run IDs retain the evidence after a new start. Repeated close and ordinary closed resume read status with `submit: false`.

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
