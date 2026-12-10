# Close out a handoff

Read this when Archive ran, the owner needs to resolve an inspection, or the owner wants to release a settled checkout.

## Read the native archive outcome

Loop checks that tracked tasks are complete because native `--yes` accepts incomplete tasks. Clean Verify pins the implementation, staged evidence, active artifacts, config and canonical spec inventory. Loop uses an isolated native archive to obtain the expected post-archive spec inventory. The live gate checks freshness and destination, persists the [archive intent and hold](../concepts.md#terms), and authorizes one foreground `openspec archive <change> --yes --json`. A peer closeout during the gate can invalidate the baseline. Registered-store archive uses a private registry entry for the verified physical store.

A cleared Archive worker runs the packaged helper for `run-helper` or observes an existing intent for `observe`. A failed helper's exact diagnostic and available exit status stay in the call evidence. After the worker's observation, the [owning parent](../concepts.md#terms) checks status. Once writer settlement allows a fresh disk observation, Loop reports the matching [disposition](../concepts.md#terms).

On macOS and Linux, the worker uses the `openspec` that the BB host resolved at start, not a search of its own PATH. It stages a private copy, checks the copy is a binary and reports OpenSpec 2.3.0 or newer, records the archive process PID and the copy's digest, and launches the copy only if the digest is unchanged. A newer release qualifies without a plugin update. If the worker's temporary filesystem forbids execution, set `TMPDIR` to an executable filesystem. Every refusal names the path and gives the official installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`.

| What happened | What to report |
| --- | --- |
| Native archive completed with matching evidence | `confirmed-archive`. The active path is absent, archived artifacts match Verify and main specs match the expected inventory. Report `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. |
| The response was lost after the move | A fresh observation after settlement can confirm the same archive with zero additional live archive commands. |
| Disk state is partial, ambiguous or conflicting | `inspection`. Report `inspectionReason` and all of `inspection.differences`, including affected paths and the last known action. The holds stay in place. |

For a canonical `spec.md` created by Archive, Loop can confirm one optional empty LF line between the unique top-level `## Purpose` heading and its first paragraph. The file must have the expected mode. Toggling that line in memory must reproduce the exact expected content digest, and the final observation still checks the live bytes and modes. Owner status can apply the same proof to a saved inspection after settlement, with no second archive invocation or writes to the files.

While Loop waits for [settlement](../concepts.md#settlement), status can report a blocker and a held checkout. Once confirmed, the outcome remains visible even if a final settlement check delays release. Read `checkoutReleased` for this handoff's release state and report `stockStatus` separately. See [Status JSON](../reference/status.md) for field definitions.

BB 0.51.0 exposes stock call and worker identity, but the SDK provides no operation-scoped write fence that Loop can verify through the confirmation commit. Stock can accept the Archive result while its worker is active, and a corrective turn can reuse the same call and worker. Loop keeps both holds and waits for full settlement before taking the fresh observation used for confirmation.

Use the current `settlement` diagnostic to decide whether to check status again after writers settle. An `awaiting-writer-settlement` stock result describes the earlier call, and a recorded writer PID requires separate evidence to determine its current state. When status reports `inspection` and omits `settlement`, report the inspection reason and held checkout and spec root, then end automatic settlement polling and proceed to owner inspection.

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

Report `owner-closed` with the original change and attempt, last phase, blocked result or error, and any unanswered decision. Show `stockStatus` separately. For a failure between phases, read `ownerClosure.phase` and `ownerClosure.stockError` for the failed dispatch, and `callPhase`, `child` and `callResult` in the closure record for the last worker. The original handoff and bound run IDs retain the evidence after a new start. Repeated close and ordinary closed resume read status with `submit: false`.

## Inspect a legacy record

Run `bb openspec-loop legacy --json` in the original parent to list unfinished coordinator records. Start names the resource and owning parent when a legacy record conflicts. Inspect the active path, last phase, checkout, archive and main specs with the owner, and use the version that owns the evidence to complete or resolve the legacy run.

## Spec

- [Native verified archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-native-verified-archive)
- [Interrupted native archive](../../openspec/specs/openspec-change-loop/spec.md#requirement-interrupted-native-archive)
- [Main-spec proof across host RPC](../../openspec/specs/openspec-change-loop/spec.md#requirement-main-spec-proof-across-host-rpc)
- [Owner-visible closeout disposition](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-visible-closeout-disposition)
- [Archive worker's next action](../../openspec/specs/openspec-change-loop/spec.md#requirement-archive-workers-next-action)
- [Owner closure of a settled handoff](../../openspec/specs/openspec-change-loop/spec.md#requirement-owner-closure-of-a-settled-handoff)
- [Durable owner-closed reporting](../../openspec/specs/openspec-change-loop/spec.md#requirement-durable-owner-closed-reporting)
- [Exact abandonment of an unbound initial submission](../../openspec/specs/openspec-change-loop/spec.md#requirement-exact-abandonment-of-an-unbound-initial-submission)
