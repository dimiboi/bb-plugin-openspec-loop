# Start a handoff

The owner agrees the outcome, constraints and acceptance criteria and asks for delivery. The originating BB project thread becomes the [owning parent](../concepts.md#terms). It prepares or selects the plan, starts delivery and handles exceptions and final closeout. Loop starts the phase workers for independent review, implementation, verification and native archive.

## Choose a starting point

- **An agreed Explore brief.** Say “deliver this” in the Explore thread. The installed `openspec-loop` skill guides that parent through [preparation](#prepare-an-agreed-brief) and delivery. A request to capture the brief ends with the planning files. Discussion alone leaves delivery unstarted.
- **A complete OpenSpec plan.** Find active changes with `openspec list --json`, read the intended plan and start it by name in the parent. For a registered store, pass `--store <id>` to native OpenSpec commands and the Loop intake commands. If the intended plan or a material criterion is ambiguous, ask the owner before writing or submitting.

```sh
bb openspec-loop start add-search --continue-phases --json
bb openspec-loop start --json
```

The first example grants Loop authority to continue this delivery through dispatch of the Archive worker. The second keeps each transition under explicit parent control. Give the grant only for an agreed full delivery. The choice belongs to the first successful admission, including promotion from a preparation. Repeating start with a changed flag cannot change it.

Use the named command for an agreed brief, even if another plan is the only active one. A bare direct start requires exactly one active change in the selected planning root. If there are several, read the reported names and choose the intended one. If there are none, prepare the plan first.

Start validates the complete plan against its configuration and canonical specs, including described, unchecked tasks. Loop checks the admitted artifacts and baseline again before Review. [Read the launch receipt](follow-progress.md#read-the-launch-receipt) to see the reserved attempt and whether a worker attached.

## Pin the workspace and qualify the host

Start from an active BB project environment at the Git checkout root. Run `openspec list --json` to check the selected root. A missing or implicit root cannot be used.

- **Plan in this repository.** If the project has no OpenSpec root, run `openspec init` at the checkout root and select the tools you use. If the required skills are already installed, `openspec init --tools none` creates the project structure without installing tools. Check that `openspec list --json` now shows the checkout as `root.path`.
- **Use a registered store.** Add `--store <id>` to select it. Supply `--checkout <absolute-checkout>` if the store has no declared implementation repository. Any explicit checkout must resolve to the parent's Git root. Use the same options on prepare and start. Loop checks both locations on the host and requires the built-in `spec-driven` layout.

Check the [plugin requirements](../../README.md#requirements). New submissions, including resumes that submit work, require a BB server release 0.52.0 or newer. Prereleases are refused. On a refusal, read the version or lookup error and any held paths in the diagnostic. Use [status](../reference/status.md) to inspect existing evidence.

Loop requires the standalone OpenSpec binary from the official installer, version 2.3.0 or newer, on macOS and Linux. It checks the first executable `openspec` on the BB host's PATH. If that entry is a script, an older binary or missing, follow the installer command in the diagnostic and check the PATH BB starts with. Restart BB if the install directory was absent from its startup PATH.

Workers inherit the parent's effective BB permissions within their phase assignments. If BB requests permission, use the original interaction in the requesting worker. Finish or close open handoffs before updating Loop. If an Explore session was already open when Loop was installed or updated, explicitly invoke the current installed `openspec-loop` skill in that thread.

## Prepare an agreed brief

1. **Reserve before the first delivery planning write.** Run `bb openspec-loop prepare <change> --brief <agreed-brief-text> --json` in the parent, quoting the brief as one argument. Include the agreed outcome, constraints and acceptance criteria. For a partial plan, read it first, confirm that it belongs to the selected brief and add `--existing-plan`. Preserve unrelated plans.
2. **Check the receipt.** Save the returned preparation `id`, pinned workspace and exact brief. The receipt grants planning authority and holds the checkout. Stop planning on a refusal.
3. **Create the native change if needed.** Read `openspec instructions create --json`. Stop on `lifecycleError`. Follow its lifecycle instructions around `openspec new change <change> --json`. Immediately repeat the same `prepare` after creation to pin the new directory before writing artifacts. For an existing partial plan, keep its directory and skip creation hooks.
4. **Complete the native artifacts.** Read `openspec status --change <change> --json` and use `openspec instructions <artifact> --change <change> --json` for each ready artifact. Follow the returned paths, templates and dependency order. Pass the selected store to every native command.
5. **Start Review.** For full delivery run `bb openspec-loop start <change> --continue-phases --json` with the pinned options. For a limited commission omit the grant and stop at its agreed boundary. Successful admission promotes the preparation ID to the handoff ID and reserves the first Loop run. Failed admission keeps the preparation held for correction.

After an interruption, repeat `prepare` with the same name, workspace and exact brief and finish the missing planning work. If it returns an already promoted handoff, follow that handoff. To check a preparation, run `bb openspec-loop status <preparation-id> --json`. On the owner's instruction to abandon planning, run `bb openspec-loop release <preparation-id> --json` from its parent. Release preserves the files. To adopt those files again, explicitly select the same brief with `--existing-plan`.

The preparation receipt is scoped to its owning parent. After promotion, the same ID opens the delivery report. The assigned Review and Revise workers receive the original brief at successful clearance, with any later owner answers supplied separately. A direct named start can proceed with the admitted plan and applicable canonical requirements.

## Choose phase models

Open **Settings → Plugins → OpenSpec Loop → Phase models**. Choose **All projects** or a project in **Scope**. Use **All phases** to set all five phases at once or pick a provider, model and reasoning level in one phase row. Choices save when picked. **Choose** saves BB's default for a row using **Starting thread**, and **x** clears an override.

Loop freezes the selections at start. Project choices take precedence over All projects, then the starting thread's effective selection. If BB cannot verify inherited reasoning, use the diagnostic to retry when verification is available or pick a supported override for each affected phase. The [phases reference](../reference/phases.md) describes the assignments and skills checked at start.

## Replay a start or inspect a conflict

An exact replay while the handoff is open returns the original reservation or bound run, even after the plan changes. A different explicit checkout path can also replay when both requests name their checkout, identity lookup proves the same pinned host and complete canonical workspace, and all other options match. Replays use the saved request and status.

The [checkout claim](../concepts.md#terms) covers the physical Git worktree root on that BB host and plugin database. Aliases of the same root share the claim. Separate linked worktrees can proceed independently when parent, active-change and archive-hold claims allow it. On a conflict, use the diagnostic's inspection command in the named owning parent.

Only the first reservation returns a delivery preview. If the launch reply is lost, open the saved delivery above the parent composer and inspect the existing handoff by its ID. Never repeat start to recover a preview. Use the same reserved run and its diagnostic while worker creation is uncertain. [Handle a held launch](follow-progress.md#read-the-launch-receipt) before reporting a worker.

## Release a stale claim

When a claim blocks start or prepare, Loop can release an older handoff after proving its parent was deleted and the [whole attempt chain has settled](close-out.md#a-deleted-parent). For the released ID and reason, read the `stale-release` entries in `automatic` on a preparation receipt or `automaticSteps` on a delivery report. If proof fails, report the worker, terminal, process or coverage gap in the diagnostic. The claim stays held.

An archived parent must be unarchived before you can close or resume there. Quarantine, archive intent and spec-root holds require their [closeout routes](close-out.md). An uncertain dispatch also blocks stale release.

A preparation can be released as stale when its parent was deleted and the detached-process scan clears its checkout and change directory. Loop keeps the plan files. For a live or archived parent, use `release` in that parent after unarchiving if needed.

## Recover a refused or escalated phase

A worker whose clearance is refused stops before editing. Inspect `beginRefusal` and `stopReason` in Loop status. A worker can correct result validation errors in the same live call. Loop saves the accepted result and uses its typed outcome to route the phase or report an escalation.

In the parent, use [the completion notice](follow-progress.md#read-completion-and-failure-evidence) to advance the exact completed Loop run. If it stops on a decision, failure or escalation, use [review, repair and resume](review-repair-resume.md) or [closeout](close-out.md) for the action supported by the evidence.

## Spec

- [Release of stale claims with a deleted parent](../../openspec/specs/openspec-change-loop/spec.md#requirement-release-of-stale-claims-with-a-deleted-parent)
- [Release of stale preparations](../../openspec/specs/openspec-change-loop/spec.md#requirement-release-of-stale-preparations)
- [Ownership during brief preparation](../../openspec/specs/openspec-change-loop/spec.md#requirement-ownership-during-brief-preparation)
- [Explicit handoff from exploration](../../openspec/specs/openspec-change-loop/spec.md#requirement-explicit-handoff-from-exploration)
- [Pinned planning and implementation locations](../../openspec/specs/openspec-change-loop/spec.md#requirement-pinned-planning-and-implementation-locations)
- [Explicit intake of an existing plan](../../openspec/specs/openspec-change-loop/spec.md#requirement-explicit-intake-of-an-existing-plan)
- [Ownership and review of a handed-off plan](../../openspec/specs/openspec-change-loop/spec.md#requirement-ownership-and-review-of-a-handed-off-plan)
- [Worktree ownership boundary](../../openspec/specs/openspec-change-loop/spec.md#requirement-worktree-ownership-boundary)
- [Supported BB runtime](../../openspec/specs/openspec-change-loop/spec.md#requirement-supported-bb-runtime)
- [Supported OpenSpec CLI](../../openspec/specs/openspec-change-loop/spec.md#requirement-supported-openspec-cli)
- [Worker permissions](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-permissions)
- [Per-project phase model preferences](../../openspec/specs/openspec-change-loop/spec.md#requirement-per-project-phase-model-preferences)
- [Handoff model selection across attempts](../../openspec/specs/openspec-change-loop/spec.md#requirement-handoff-model-selection-across-attempts)
- [Loop phase execution](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-phase-execution)
- [Parent-authorized phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-parent-authorized-phase-transitions)
- [Worker stops on refused clearance](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-stops-on-refused-clearance)
