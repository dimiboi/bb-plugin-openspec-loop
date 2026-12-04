# OpenSpec Loop

OpenSpec Loop takes a named change from an agreed brief through independent plan review, implementation, independent verification and native OpenSpec archive. BB Workflows runs the phase calls, creates a new worker for each live call, records structured results, and notifies the origin thread. Loop keeps the handoff, decisions and evidence needed to authorize edits and recognize the result on disk.

Requires BB 0.51.0 or newer and Plugin SDK 0.6.216 or newer.

## Start from the parent thread

Ask the parent to run the named change through archive. The installed `openspec-loop` skill uses the registered command with the original brief.

```sh
bb openspec-loop start add-search --brief 'Add search to the issue list and cover empty results.' --json
bb openspec-loop start add-search --from-existing-plan --brief 'Deliver the prepared search plan through archive.' --json
```

Use the first form for a new change. The second admits an active plan after strict validation of its artifacts, canonical specs and described, unchecked tasks. Repo-local plans use the parent checkout. For an explicitly selected registered store, add `--store <id> --checkout <absolute-checkout>`. The parent needs stock Workflows enabled and the workspace host needs Git and OpenSpec 2.1.1.

Every live worker uses Codex `gpt-6.2-sol` with `medium` reasoning and inherits the parent’s effective BB permissions. The parent can use a provider and model of its choice. Start checks that the worker host offers the Codex selection and that the required phase skills are available to Codex.

An open handoff owns the physical Git worktree in the current BB host and plugin database. Symlink aliases that resolve to the same Git root share its claim. Separate linked worktrees can run independently. Independent plugin databases and aliases the host resolves to different canonical paths are outside this coordination. A conflict names the resource, handoff and owning parent, with a command to run in that parent.

Loop loads on BB 0.51.0 or later with Plugin SDK 0.6.216 or later. Fresh starts and resumes that submit work require the exact verified stock BB server version, 0.51.0. A version refusal returns a nonzero exit code and an `error` field with `--json`. For an affected handoff, inspect its saved receipt and disposition with `bb openspec-loop status <handoff-or-run> --json` in the owning parent. Version details and held paths appear in the refusal, in `submissionDiagnostic` for an unqualified resume rejection, or in `settlement` when worker coverage cannot qualify the server version.

Loop reserves once, then submits the full payload to stock Workflows through BB's loopback JSON route. It returns the handoff and the workflow ID after verifying the stock record's pinned identity. Exact duplicate starts return the same reservation even after plan changes. The same owner can also replay through another explicit checkout path when the host and complete canonical workspace match and the remaining request options are identical. These replays keep the original request and use status even when new submissions are blocked. Workers wait for the bound run and their own live call. If the stock acknowledgement is lost before binding, the installed history interface cannot establish retention coverage. Status reports the pending reservation, and a workflow ID supplied as a hint cannot establish a binding.

For a bound run that is queued or running, the parent reports the run ID, stock status and observed phase, or “phase pending”. It includes the stock workflow preview when available and ends the turn by default. Workflows continues independently and BB wakes the parent on completion. Owner-authorized resume uses the same receipt. An already-terminal run goes through the recorded outcome report. A rejected resume or an existing inspection takes precedence. If binding remains unproven, the parent checks the same handoff and reports the recorded blocker and diagnostic. The reservation stays pending for inspection.

```sh
bb openspec-loop status <handoff> --json
bb workflows status <run-id>
bb workflows history <run-id> --cursor 0 --limit 10
```

Ask the parent for progress at any time or explicitly ask it to monitor continuously. For detailed stock history redirect a bounded page into thread storage. The Loop status includes the current worker, latest result, pending decision, and confirmed archive or inspection report.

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
bb openspec-loop resume <handoff> --verify-only --json
```

Loop restricts these controls to the owning parent. Stock project permissions also let a sibling cancel a workflow. Its cancellation appears in status. A sibling's direct stock resume gets a distinct run ID and cannot obtain Loop writer clearance. Ordinary owner resume uses the same settlement proof as checkout release. It checks the bound terminal run, its stock resume ancestry, and the attributed workers, requests, turns, queues, interactions, tasks, foreground operations and reported processes. Missing coverage or outstanding work returns the settlement diagnostic for the implicated run, call and worker when known. The handoff, claims and accepted evidence stay in place, with zero scope decisions, attempt reservations or dispatches. Loop submits the resume once with the pinned arguments and predecessor. A proven stock rejection before creation because the parent moved restores the preceding attempt. An uncertain resume stays pending for inspection. A resumed worker receives the owner’s answers in order. An answered plan revision stays pending until Revise records completion for that decision and an independent Review clears it. Loop reads the settled stock call history to carry outstanding findings and repair evidence into the next independent check. A fresh submission identity makes the dependent checks run again. An outstanding closeout intent takes precedence over phase replay.

Owner resume validates the same Codex model selection and uses it for each live call in the new run. On the first skill-backed resume of an older handoff, Loop resolves the phase skills for Codex. Ordinary resume uses status for unbound, closed and archive-intent handoffs. For a bound handoff with an archive intent, that status checks settlement and can make a fresh observation without another native archive command.

After settlement, ordinary resume starts a fresh independent Verify when the failed live Verify has no accepted verdict and the exact stock Apply result, full checkout snapshot, pinned workspace and change identity, and owner answers match. Otherwise, ordinary resume follows independent Review and Apply through the existing decision and revision gates. Use `--verify-only` to require direct Verify. Strict resume refuses an ineligible handoff without reconciling archive intent, changing the durable record or submitting a run. The fresh worker rechecks the predecessor evidence and current inputs before clearance. A clean independent Verify proceeds to native Archive. Findings return to the owner for a later repair.

For an open, bound handoff with a failed live Verify before archive, `bb openspec-loop status <handoff> --json` reports the accepted Apply checkpoint and the exact strict resume command in `recovery` when settlement and the current inputs qualify. If recovery is blocked, it reports the reason, including available run, call, worker, task, terminal or process details. Follow any reported owner decision or ordinary resume path when the checkpoint has changed. Status leaves the handoff and checkout claim in place. The owner chooses when to resume, and resume checks the evidence again.

For an archived failed Verify with one interrupted local command and a missing exit record, the owner can explicitly accept that single evidence gap using `--failed-run <run-id> --accept-missing-exit <command-id> --risk-acceptance <text>` with `resume <handoff> --verify-only`. Record the owner's exact decision and rationale in the text, including the limits of any observations the owner cites. Stock must tie the command start, interruption and stopped local task and process family to the failed worker, turn and pinned host. Loop keeps the failure and the missing exit, and rechecks the witness and all other settlement evidence at Verify clearance and later settlement. A changed checkout, changed owner answers or conflicting evidence blocks the retry. Status and exact replay with the handoff ID report the same `missingExitException` audit, including stock observations, owner acceptance and its limits, after native archive confirmation and release of both holds. Exact replay reads the saved receipt without reconciling archive intent or submitting another run.

When that missing exit is the sole qualifying gap, status includes the exact command witness and the remaining uncertainty in `recovery`. Termination of the full process family and the end of write activity remain unproven. The displayed command ends with `--risk-acceptance ''`. It is rejected as shown. The owner supplies their own explicit rationale to accept the risk. An existing acceptance remains visible as its recorded audit.

## Close a settled handoff

When you choose to move on, ask the owning parent to run `bb openspec-loop close <handoff-or-run> --json`. A plain stop keeps the handoff resumable. Close releases the parent and checkout claims, so the parent can start a different change. It only updates Loop metadata and needs no design answer, clean checkout or active change directory.

Close checks complete terminal stock history and worker settlement for the bound attempt and every predecessor in its resume chain. This includes hidden and archived workers, retries, and workers replaced during recovery. Close checks foreground commands, queued work, pending and resolving interactions, background activity and known processes on the pinned host. Loop carries clearance and process evidence across attempts. Gaps in older handoffs retain the claim. An unbound start or resume, missing or conflicting evidence, or outstanding work keeps the claim open. The refusal identifies the failed check and the relevant run, call, or worker when known. An existing archive intent requires the inspection and recovery described below.

Release uses the complete Workflows thread inventory, including a membership check when discovery spans pages. If the effective list limit is unknown, the pages conflict or a lookup fails, Loop keeps the checkout claim and any archive hold. Check again with a fresh owner status or close request after the evidence is available. The list limit has been verified on stock BB 0.51.0.

Terminal status can explain a settlement blocker while the handoff is open. Loop freshly checks every worker for background commands, agents and local workflow tasks before release. It reports the run, call, worker, task item ID and description when BB supplies them. The owner can inspect a worker with `bb thread background-tasks list <worker-id> --json`. A task that disappears during inspection leaves the observed activity as a blocker for that check. Loop only reads task evidence.

For an initial unbound reservation with no execution evidence, the owning parent can explicitly abandon the exact attempt with `bb openspec-loop close <handoff> --abandon-unbound <attempt> --json`. This records `owner-closed` with an unknown submission outcome. A delayed launch cannot bind or receive clearance afterward. Unbound resumes stay on the inspection path.

Report `owner-closed` with the original change, attempt, last phase, blocked result or error, and any unanswered decision. Show `stockStatus` separately. A succeeded stock run can contain a blocked Archive call. If dispatch failed between phases, `ownerClosure.phase` identifies the phase the run entered and `ownerClosure.stockError` gives the error. Use `callPhase`, `child` and `callResult` in the same record for the last worker. The original handoff and bound run IDs still report this evidence after starting another change. Repeat close and closed resume return status with `submit: false`.

## Closeout outcomes

Loop checks the tracker itself because native `--yes` accepts incomplete tasks. Verify records the implementation and staged evidence, change artifacts and configuration, canonical spec inventory, and the expected spec inventory obtained from an isolated native archive. Before a live invocation Loop checks freshness and the destination, then persists the intent and claims the physical main-spec root. A peer closeout that finishes during the final check invalidates that check. The native OpenSpec CLI obtains authorization in its own process, so settlement can be checked if its launcher exits. After helper success or on an observe-only assignment, a new Archive worker forwards Loop's `awaiting-writer-settlement` result to Workflows. An in-flight assignment using the older schema keeps its legacy observation and reports the wait as `blocked`. If the helper fails, the worker finishes the call with the exact available diagnostic and exit code or signal. The owning parent checks Loop status. After full settlement of the native invocation, the run and its prior writers, Loop takes a fresh observation and immediately records matching archive proof. Loop rechecks settlement before releasing the checkout and archive claims. An existing confirmation stays visible while release is pending. A registered store uses a private registry entry pointing at the verified physical store, with its existing identity checked.

When BB delivers completion to the originating parent, the parent reads `bb openspec-loop status <run-id> --json` using the ID in the notice. It leads with the matching handoff's `disposition` and any `inspectionReason` and reports the full `inspection.differences` when present. It shows `checkoutReleased` for this handoff's claim and reports any `settlement` blocker, even when the archive is confirmed. It shows `stockStatus` separately, including `unavailable` if the bound run’s history cannot be read. The exact Archive helper diagnostic and exit code or signal remain part of the call evidence if fresh proof later confirms the archive. Duplicate notices can repeat the recorded outcome via status. Unknown or superseded run IDs leave the handoffs untouched.

Status exposes `runPhase`, `runResult` and `stockError` for the run, and `callId`, `callPhase`, `callChild`, `callResult` and `callError` for the last call. Status adds `providerCause` when stock ties the failure to the exact provider turn for the bound call. Preserve both stock errors and report that cause separately. If Archive dispatch fails after clean Verify, report the exact Archive dispatch error and say no Archive worker started when `failedDispatch` is set. Report the Verify worker and its clean verdict under Verify. A successful stock run can still carry a blocked Loop verdict. When history expires after owner close, report saved `ownerClosure` evidence for that attempt with stock history marked unavailable.

| Observation | Parent report |
| --- | --- |
| Normal completion | One live `openspec archive <change> --yes --json` finished. The active path is absent, the archived artifacts match Verify and the main specs match the expected inventory. Report `confirmed-archive` with `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. |
| Response lost after the move | After settlement, recovery compares the same evidence with disk. A matching result produces the confirmed outcome with zero additional live archive commands. Repeated notifications read the same handoff outcome. |
| Partial, ambiguous or conflicting state | Report `inspection` with its `inspectionReason` and full `inspection.differences`. These identify the change, active and archive paths, affected spec paths, observed differences and the last known action. The files stay in place and the shared spec root stays claimed. |

After inspecting an unresolved intent and settling the earlier execution, the owner can explicitly accept the observed state using `bb openspec-loop resolve <handoff> <intent> --observation <digest>`. Loop rechecks that observation before releasing the hold. Future work needs a new handoff and independent checks. Status reports `owner-resolved`, preserves the inspection and omits the confirmed `outcome`.

## Legacy runs

Run `bb openspec-loop legacy --json` in the original parent to inspect unfinished coordinator records. Start names the conflicting legacy record and owning parent. Inspect its active path and last phase in that parent. Preserve the original record and examine its checkout, active change, archive and main specs with the owner before trying to claim the work. Complete or resolve that run with the version that owns its evidence.

## Development

Select the Node version in `.node-version` (currently `24.22.1`) with your version manager. Put it first on the `PATH` inherited by npm, Python, and their child processes. The stock runner resolves `node` when Python loads the script. From the checkout or disposable copy where tests will run, confirm the runtime and smoke-test the dependencies used by your checks. Use `npm ci` with the lockfile when installation is needed.

```sh
test "$(node --version)" = "v$(cat .node-version)"
node -p 'require("node:child_process").execFileSync("node", ["--version"], {encoding: "utf8"}).trim()'
node -p 'require.resolve("@get-bb/plugin-sdk")'
node -e 'const db = new (require("better-sqlite3"))(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get()); db.close()'
```

Confirm the child prints the pinned version, the SDK resolves to its `dist` entry point, and the SQLite query returns `{ ok: 1 }`.

Run the relevant regression or direct reproduction before starting an expensive test matrix. Use `npm run test:stock -- --case fresh` to check packaged prompt delivery and the clean lifecycle, or select the case that exercises the affected behavior. Run `npm run test:stock` for the full stock matrix. The fixture starts and shuts down a disposable stock BB server and host with separate storage, installs the candidate there, and uses a deterministic ACP provider to exercise the parent skill, CLI, worker skill reads, stock history and native closeout. Set `BB_APP_PACKAGE` to the local bb-app package directory when it cannot be inferred from `BB_CLI`.

Run and record all checks agreed for final acceptance on the final candidate. The development checks include `npm test`, `npm run typecheck`, `bb plugin types --check`, and `bb plugin build`.

### Verification timing

Start both elapsed measurements when the first independent Verify call starts. The first interval ends when Loop first accepts an actionable finding. The second ends when Loop accepts a clean Verify for the final candidate after its agreed checks.

After clean Verify is accepted or the run ends, use the run record to report both intervals. Mark a finding milestone as absent when the record shows no accepted actionable finding. If the run ends without clean Verify acceptance, mark final acceptance as not reached. Mark a duration as unavailable if a required timestamp is missing. Report individual command durations and overlapping work separately.

In the earlier run, the direct reproducer took 429 ms and finished 10 minutes 18 seconds before the passing stock matrix on the same candidate. Other work overlapped that interval. Estimating time saved requires separate evidence.
