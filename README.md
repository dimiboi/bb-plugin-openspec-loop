# OpenSpec Loop

OpenSpec Loop takes a named change from an agreed brief through independent plan review, implementation, independent verification and native OpenSpec archive. BB Workflows runs the phase calls, creates a new worker for each live call, records structured results, and notifies the origin thread. Loop keeps the handoff, decisions and evidence needed to authorize edits and recognize the result on disk.

## Start from the parent thread

Ask the parent to run the named change through archive. The installed `openspec-loop` skill uses the registered command with the original brief.

```sh
bb openspec-loop start add-search --brief 'Add search to the issue list and cover empty results.' --json
bb openspec-loop start add-search --from-existing-plan --brief 'Deliver the prepared search plan through archive.' --json
```

Use the first form for a new change. The second admits an active plan after strict validation of its artifacts, canonical specs and described, unchecked tasks. Repo-local plans use the parent checkout. For an explicitly selected registered store, add `--store <id> --checkout <absolute-checkout>`. The parent needs stock Workflows enabled and the workspace host needs Git and OpenSpec 2.1.1.

Every live worker uses Codex `gpt-6.2-sol` with `medium` reasoning and inherits the parent’s effective BB permissions. The parent can use a provider and model of its choice. Start checks that the worker host offers the Codex selection and that the required phase skills are available to Codex.

One caller receives `submit: true`, the handoff ID, checked arguments and packaged inline source. The parent submits that response once using the stock workflow tool, displays its preview, and binds the returned ID. The stock CLI equivalent uses `bb workflows run --script <source> --args <json>`. Duplicate starts inspect the existing handoff. After a lost submission response, status searches stock history for the matching origin, environment, source, arguments and predecessor. Missing or conflicting evidence keeps the submission pending. Workers wait until their own BB thread matches the bound run's live call.

```sh
bb openspec-loop status <handoff> --workflow <run-id> --json
bb openspec-loop status <handoff> --json
bb workflows status <run-id>
bb workflows history <run-id> --cursor 0 --limit 10
```

For detailed stock history redirect a bounded page into thread storage. The Loop status includes the current worker, latest result, pending decision, and confirmed archive or inspection report.

## Review, repair and resume

| Phase | Assignment |
| --- | --- |
| Propose | Open the installed openspec-propose skill and create the named plan. |
| Review | Independently read the full plan and canonical specs. Check retained scenarios, strict validation and native archive on an isolated copy. |
| Revise | Open openspec-update-change and address the located findings. A new reviewer rechecks the full plan. |
| Apply | Open openspec-apply-change, implement the reviewed tasks, and repair outstanding findings even after all tasks are checked. |
| Verify | Open openspec-verify-change and independently check the implementation, prior findings and agreed scope. A clean result requires a nonblank check and zero findings. |
| Archive | Run the packaged foreground helper in the cleared worker environment. Native OpenSpec merges the deltas and moves the change in one command. |

Propose, Revise, Apply (including repairs), and Verify recheck the selected physical store at clearance and after opening the installed skill. An interrupted author continues its owned proposal until the artifacts are complete. If the plan changes after Apply starts, Loop records a scoped decision. The resumed Apply receives the owner’s answer and the completed work to revisit after independent Review.

Each live skill-backed worker resolves and opens its selected installed source after clearance, checks its identity, and follows it for the pinned change. If the source is missing, unreadable or different, the worker returns blocked before editing. Each repair carries its findings and checks into an independent recheck. Repeated findings on the same inputs or the eight-round limit return the evidence to the parent. Stale inputs require a new independent check. A proposed change to acceptance criteria requires an owner decision and a new Review.

```sh
bb openspec-loop stop <handoff> --json
bb openspec-loop answer <handoff> <attempt> <decision> --answer 'Revise the plan to include the agreed case.' --json
bb openspec-loop resume <handoff> --json
```

Loop restricts these controls to the owning parent. Stock project permissions also let a sibling cancel a workflow. Its cancellation appears in status. A sibling's direct stock resume gets a distinct run ID and cannot obtain Loop writer clearance. Owner resume requires a terminal predecessor and settled workers and processes. The parent submits the returned source and arguments with the stock `resumeRunId` or CLI `--resume <prior-run>`. A resumed worker receives the owner’s answers in order. An answered plan revision stays pending until Revise records completion for that decision and an independent Review clears it. Loop reads the settled stock call history to carry outstanding findings and repair evidence into the next independent check. A fresh submission identity makes the dependent checks run again. An outstanding closeout intent takes precedence over phase replay.

Owner resume validates the same Codex model selection and uses it for each live call in the new run. On the first skill-backed resume of an older handoff, Loop resolves the phase skills for Codex. Archive intent observation can resume without resolving phase skills.

## Close a settled handoff

When you choose to move on, ask the owning parent to run `bb openspec-loop close <handoff-or-run> --json`. A plain stop keeps the handoff resumable. Close releases the parent and checkout claims, so the parent can start a different change. It only updates Loop metadata and needs no design answer, clean checkout or active change directory.

Close checks complete terminal stock history and worker settlement for the bound attempt and every predecessor in its resume chain. This includes hidden and archived workers, retries, and workers replaced during recovery. Close also checks known processes on the pinned host. An unbound start or resume, missing or conflicting evidence, or outstanding work keeps the claim open. The refusal identifies the failed check and the relevant run, call, or worker when known. An existing archive intent requires the inspection and recovery described below.

Report `owner-closed` with the original change, attempt, last phase, blocked result or error, and any unanswered decision. Show `stockStatus` separately. A succeeded stock run can contain a blocked Archive call. If dispatch failed between phases, `ownerClosure.phase` identifies the phase the run entered and `ownerClosure.stockError` gives the error. Use `callPhase`, `child` and `callResult` in the same record for the last worker. The original handoff and bound run IDs still report this evidence after starting another change. Repeat close and closed resume return status with `submit: false`.

## Closeout outcomes

Loop checks the tracker itself because native `--yes` accepts incomplete tasks. Verify records the implementation and staged evidence, change artifacts and configuration, canonical spec inventory, and the expected spec inventory obtained from an isolated native archive. Before a live invocation Loop checks freshness and the destination, then persists the intent and claims the physical main-spec root. A peer closeout that finishes during the final check invalidates that check. The native OpenSpec CLI obtains authorization in its own process, so settlement can be checked if its launcher exits. Confirmation compares the active path, archived artifacts and canonical specs again before releasing the root. A registered store uses a private registry entry pointing at the verified physical store, with its existing identity checked.

On completion, read `bb openspec-loop status <handoff> --json`. Lead the report with `disposition` and any `inspectionReason`. Show `stockStatus` separately, including `unavailable` if the bound run’s history cannot be read. A `pending` disposition gives the phase or latest verdict while closeout is outstanding.

| Observation | Parent report |
| --- | --- |
| Normal completion | One live `openspec archive <change> --yes --json` finished. The active path is absent, the archived artifacts match Verify and the main specs match the expected inventory. Report `confirmed-archive` with `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. |
| Response lost after the move | After settlement, recovery compares the same evidence with disk. A matching result produces the confirmed outcome with zero additional live archive commands. Repeated notifications read the same handoff outcome. |
| Partial, ambiguous or conflicting state | Report `inspection` with its `inspectionReason` and full `inspection.differences`. These identify the change, active and archive paths, affected spec paths, observed differences and the last known action. The files stay in place and the shared spec root stays claimed. |

After inspecting an unresolved intent and settling the earlier execution, the owner can explicitly accept the observed state using `bb openspec-loop resolve <handoff> <intent> --observation <digest>`. Loop rechecks that observation before releasing the hold. Future work needs a new handoff and independent checks. Status reports `owner-resolved`, preserves the inspection and omits the confirmed `outcome`.

## Legacy runs

Run `bb openspec-loop legacy --json` in the original parent to inspect unfinished coordinator records. Start also identifies a conflicting legacy record, its active path and last phase. Preserve the original record and examine its checkout, active change, archive and main specs with the owner before trying to claim the work. Complete or resolve that run with the version that owns its evidence.

## Development

Run `npm test`, `npm run typecheck`, `bb plugin types --check` and `bb plugin build`. Run `npm run test:stock` for the packaged integration fixture. It starts and shuts down a disposable stock BB server and host with separate storage, installs the candidate there, and uses a deterministic ACP provider to exercise the parent skill, CLI, worker skill reads, stock history and native closeout. Set `BB_APP_PACKAGE` to the local bb-app package directory when it cannot be inferred from `BB_CLI`.
