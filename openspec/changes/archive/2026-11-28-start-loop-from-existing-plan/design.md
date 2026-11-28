# Design

## Context

`src/start.ts` resolves the parent's environment and planning root before `src/runs.ts` creates a run and acquires its claims in one transaction. All new runs currently enter Propose. The host already exposes a directory identity, artifact snapshots, strict planning validation, and OpenSpec's task list. Review already supports read-only verdicts, Revise, and a freshness check before the first Apply. See the [proposal](proposal.md).

## Goals / Non-Goals

Let an explicitly delegated external plan enter that same Review path. Keep planning and implementation permissions in their current worker phases. Resuming someone else's partially checked implementation, selecting plans by arbitrary directory, and inferring handoff from file presence are outside this change.

## Decisions

1. **Put the opt-in on start.** Accept `--from-existing-plan` only on `start`. Keep `--brief`, `--store`, and `--checkout` semantics. For this mode the parent passes the owner's original instruction verbatim, including constraints, on the first call and on retries. Workers already receive the pinned change directory. Include the mode in request equality and treat an absent mode as ordinary start for legacy requests. Keep the matching open-run lookup ahead of preflight so a retry after Revise or Apply returns the same ID. A losing concurrent caller can recover only its matching open run.

2. **Validate the captured inputs on the pinned host.** Reuse ordinary preflight for the parent, managed paths, store mapping and built-in schema. At initial intake omit only `openspec-propose` from the existing workflow check. Require an ordinary active change directory and record its identity. Reuse Sync projection's private copy of the change, planning configuration and canonical `openspec/specs` tree, and its existing `plan` and `mainSpecs` digests. Report the offending path if an entry lacks captured regular-file bytes, including supporting files when specs are explicitly skipped. Run status, Apply instructions and strict validation via `planStatus` in that copy without a live store selector. OpenSpec checks scenario loss and merge conflicts against the captured baseline.

3. **Bind eligibility to the run.** On the host, require a positive total equal to the remaining count. For a confirmed readable tracking file, compare the number of described tasks to the checkbox total before handling a generic blocked state. On mismatch, report both counts and the selected file. Check each task is unchecked and resolves to that file before RPC parsing drops source paths. Before acceptance, confirm the live store mapping, directory identity and both digests still match the capture. Persist the identity and both digests with the initial Review phase and claims in the existing start transaction.

4. **Clear the first reviewer against the accepted inputs.** Before dispatch and again at worker `begin`, honor the existing wait for unsettled peer Sync writes, then compare the pinned workspace, directory identity and both digests to the admission record. A settled mismatch pauses the run with the reason. Before dispatch this prevents the send. After delivery it denies clearance to read the plan. Instruct the reviewer to wait for successful `begin` before reading. Keep this check pending across reload, resume and replacement attempts, including after a peer Sync receipt. If the original inputs match again, the existing attempt recovery can proceed. To use a changed baseline, the owner stops the run and authorizes a fresh handoff.

5. **Reuse ordinary review rounds.** Once cleared, the reviewer uses ordinary attempt evidence for drift. For an external plan, the first Revise creates the author child. Later findings reuse that author and the original reviewer. Ordinary starts retain the Propose author. At a clean Review before the first Apply, bind strict validation and task eligibility to the current reviewed plan and main-spec digests. The existing Apply clearance checks reviewed inputs again before permitting writes. After Apply begins, ordinary progress and revalidation rules take over.

## Risks / Trade-offs

The private copy costs one read and copy of the planning inputs. It lets the host validate the bytes it captured even if a live edit or store remap is reversed before the final comparison. The database serializes Loop claims while the dispatch and entry checks cover the interval after admission.

## Migration Plan

The new request field and first-review evidence are additive. Old records follow ordinary start or their saved phase without a backfill. Before rolling back to a plugin version that cannot interpret an existing-plan handoff, finish or stop affected runs and settle their workers. Keep stopped handoffs stopped until a compatible version is restored.
