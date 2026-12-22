# Start a handoff

Read this when the owner has agreed the scope and acceptance criteria for a named change and wants Loop to deliver it through archive.

## Choose a starting point

After Explore establishes the outcome, constraints and acceptance criteria, **“deliver this”** authorizes the owning parent to prepare the plan and run it through archive. Continuing the discussion or asking to capture the brief authorizes only that work. Workers receive the written plan and recorded owner answers. The parent reserves or starts the change before implementation.

For a new change, the parent reserves its name and workspace before writing. It reads OpenSpec’s create instructions, creates the change, then fills the required artifacts in dependency order. For an existing partial plan, it first verifies that the content belongs to this brief. An unrelated active plan stays intact. If the discussion leaves two plausible targets or a material criterion unresolved, the parent asks the owner to choose.

If planning is interrupted, rerunning `prepare` with the same name, workspace and brief retrieves the reservation. To abandon planning, the owner can release the preparation and keep its files. Once the plan passes admission, named `start` promotes the preparation into the [delivery handoff](../concepts.md#terms) and submits the first Review.

For a ready plan, use the installed skill or run either command from the owning parent:

```sh
bb openspec-loop start add-search --json
bb openspec-loop start --json
```

A bare direct start selects the only active change. With no active change or several possible changes it reports the selection problem. Admission strictly validates the captured artifacts against their configuration and canonical specs, and requires described, unchecked tasks. Loop checks the admitted plan and baseline again before the independent reviewer reads them. Each phase runs as its own stock Workflows run; the parent advances to the next fixed phase when BB delivers the completion notice.

## Pin the workspace and qualify the host

Start from an active BB project environment at the Git checkout root. Repo-local planning uses that root. To select a registered OpenSpec store, add `--store <id>` and give `--checkout <absolute-checkout>` if the store has no declared implementation repository. Any explicit checkout must resolve to the parent's Git root. Loop checks the planning root and implementation checkout on the host and the built-in `spec-driven` layout. Workers are not asked to declare or waive writable roots; BB's inherited permission policy governs tool access, and native BB permission interactions remain in the worker that requested them.

Every live [worker](../concepts.md#terms) inherits the parent's effective BB permissions and acts within its phase assignment. Start checks the host's [worker provider and model](../reference/phases.md) and required skills. Each phase inherits the starting thread’s effective choice unless it has an override. The manifest floors in the [README](../../README.md#requirements) govern plugin loading. New submissions, including resumes that submit work, require a stock **BB server release 0.52.0 or newer**. Prereleases do not qualify. A refusal identifies the detected version or failed lookup, the minimum version and any retained claims. Existing saved acceptance and outcomes remain available through status.

Finish or close running handoffs before updating Loop; a handoff never runs across an update. A provider session already open during installation or update can retain its previous instructions. In that Explore thread, invoke the installed `openspec-loop` skill explicitly for the handoff. Fresh parent sessions receive the plugin’s current instructions.

Loop supports only the standalone OpenSpec binary from the official installer, version 2.3.0 or newer, on macOS and Linux. Before any reservation, submission or resume change, Loop resolves the first `openspec` on the BB host's PATH and checks that it is a binary, not a script such as an npm-installed command, and that its `--version` is at least 2.3.0. A missing, script or older `openspec` is refused with its path and version and the installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`. A refused start or resume creates no reservation, run or scope decision and leaves a saved handoff and its claims unchanged. BB keeps the PATH it started with, so restart BB when the installer's folder was not on PATH at startup.

## Choose phase models

Open **Settings → Plugins → OpenSpec Loop → Phase models**. Pick a **Scope**: **All projects** or one project. The **All phases** row sets all five phases at once, and each phase row below it sets one. Choose a provider, model and reasoning level in the BB picker, and the choice saves as soon as you pick. **Choose** saves BB's default for a row that still uses **Starting thread**, and **x** clears a row. In a project, a row without its own choice shows the **All projects** choice dimmed. A project's choice wins over **All projects**, which wins over the starting thread's choice.

If a saved model is no longer available, its row shows a warning naming the saved and replacement choices. Nothing is rewritten until you pick one. A saved speed tier is kept and shown, but Loop workers do not use it yet. See the [status reference](../reference/status.md) and [phases reference](../reference/phases.md) for what each phase does.

If BB cannot verify an inherited reasoning level for explicit dispatch, Loop lists the affected phases before reserving a run. Retry when BB can verify the selection or choose a supported override for each listed phase.

## Replay a start or inspect a conflict

An exact duplicate while the handoff is open returns the original reservation or bound run, even after the plan changes. The same owner can use another explicit checkout path when both requests name their checkout, identity lookup proves the same pinned host and complete canonical workspace, and all other request options match. These replays keep the original request and use status even when the version gate blocks new submissions.

The [checkout claim](../concepts.md#terms) is for the physical Git worktree root within one BB host and plugin database. Paths resolving to the same root contend. Separate linked worktrees can run independently subject to parent, active-change and archive-hold conflicts. A conflict names the resource, handoff and owning parent, with instructions for inspection.

Loop reserves once and binds only a verified stock run. If stock's acknowledgement is lost and the available history cannot prove retention coverage, report the same pending reservation and its blocker. A run ID passed with `--workflow` cannot establish a binding. When the run binds, [follow its progress](follow-progress.md).

Stock validation, paginated history and stop use BB's loopback plugin CLI route with the pinned project and parent context, independently of the server's PATH or `BB_CLI`. Loop surfaces stock failures with the relevant command. Discovery requires proof of retention and listing coverage.

## Release a stale claim

When another open handoff's claim refuses a start, Loop first checks whether that blocker is stale: Workflows reports a run in its resume chain as unknown, or its owning parent thread was deleted. If so, and the [history-free settlement proof](close-out.md#a-run-expired-from-workflows) passes, Loop closes the blocker as `stale-released`, releases its claims and continues the start. The new handoff lists each release as a `stale-release` step. If the proof fails, the start is refused with the blocking worker, terminal, process or coverage gap, and the blocker keeps its claims. A blocker with an archive intent or spec-root hold is never released this way; use the archive inspection route. An archived owner is not stale: the conflict tells you to unarchive that parent and close or resume the handoff there.

A brief preparation is stale only when its owning parent thread was deleted. After the detached-process scan finds nothing in its checkout and change directory, Loop releases it, keeps its plan files and continues. A preparation whose owner is live or archived keeps the conflict: release it from that parent, unarchiving it first if needed. An admitted handoff is never closed by this path.

## Recover a refused or escalated phase

Phase clearance and transition are based on Loop's own saved acceptance for the exact live call, worker and phase. A worker whose `begin` is refused stops without editing; Loop records the refusal at its source in `beginRefusal`. A normal phase result is validated in the same tool call, so a worker can correct its own schema errors before finishing. A valid outcome is one of `next`, `iterate` or `escalate`: `escalate` ends the run and hands the reason to the parent.

On each BB completion notice, the owning parent runs `bb openspec-loop advance <completed-run-id> --json`. Loop starts the fixed next phase from the saved outcome, or reports an escalation, blocker or final disposition. There is no automatic retry, automatic recovery or background transition. If a phase failed or escalated, inspect the report, follow any pending owner decision, and use explicit `resume` or `close` as appropriate.

## Spec

- [Release of stale claims at start](../../openspec/specs/openspec-change-loop/spec.md#requirement-release-of-stale-claims-at-start)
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
- [Stock workflow execution](../../openspec/specs/openspec-change-loop/spec.md#requirement-stock-workflow-execution)
- [Stock CLI invocation context and errors](../../openspec/specs/openspec-change-loop/spec.md#requirement-stock-cli-invocation-context-and-errors)
- [Loop-owned phase transitions](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-owned-phase-transitions)
- [Worker stops on refused clearance](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-stops-on-refused-clearance)
