# Start a handoff

Read this when the owner has agreed the scope and acceptance criteria for a named change and wants Loop to deliver it through archive.

## Choose a starting point

From the [owning parent](../concepts.md#terms), use the installed `openspec-loop` skill and run `start` once the plan is on disk. The start command reserves a [handoff](../concepts.md#terms) and submits the workflow through BB's loopback JSON route.

```sh
bb openspec-loop start add-search --json
bb openspec-loop start --json
```

Loop never writes the plan. Write it in the parent first, with any owner constraints in the plan itself, because workers see only the plan and recorded owner answers. Name the change, or omit the name when exactly one change is active. With no active change, `start` refuses with `No active change. Write the plan in the parent first.` With several, it refuses with `Several active changes: <names>. Name one.` An active plan begins at Review after intake checks complete, capturable planning artifacts and strictly validates them with the captured config and canonical specs. It requires described, unchecked tasks. Loop checks that the admitted plan and baseline still match before the reviewer reads them. A stale baseline or review requires a fresh check before implementation can start.

## Pin the workspace and qualify the host

Start from an active BB project environment at the Git checkout root. Repo-local planning uses that root. To select a registered OpenSpec store, add `--store <id>` and give `--checkout <absolute-checkout>` if the store has no declared implementation repository. Any explicit checkout must resolve to the parent's Git root. Loop checks the writable planning root, implementation checkout and built-in `spec-driven` layout. Editing workers report their working folder, which is the checkout, and any extra writable folders such as a store's; clearance names a root they miss. Skill-backed clearance checks the pinned store before and after the worker opens its selected skill.

Every live [worker](../concepts.md#terms) inherits the parent's effective BB permissions and acts within its phase assignment. Start checks the host's [worker provider and model](../reference/phases.md) and required skills. Each phase inherits the starting thread’s effective choice unless it has an override. The manifest floors in the [README](../../README.md#requirements) govern plugin loading. New submissions, including resumes that submit work, require a stock **BB server release 0.52.0 or newer**. Prereleases do not qualify. A refusal identifies the detected version or failed lookup, the minimum version and any retained claims. Existing receipts and outcomes remain available through status.

Finish or close running handoffs before updating Loop; a handoff never runs across an update.

Loop supports only the standalone OpenSpec binary from the official installer, version 2.3.0 or newer, on macOS and Linux. Before any reservation, submission or resume change, Loop resolves the first `openspec` on the BB host's PATH and checks that it is a binary, not a script such as an npm-installed command, and that its `--version` is at least 2.3.0. A missing, script or older `openspec` is refused with its path and version and the installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`. A refused start or resume creates no reservation, run or scope decision and leaves a saved handoff and its claims unchanged. BB keeps the PATH it started with, so restart BB when the installer's folder was not on PATH at startup.

## Choose phase models

Open **Settings → Plugins → OpenSpec Loop → Phase models**. Pick a **Scope**: **All projects** or one project. The **All phases** row sets all five phases at once, and each phase row below it sets one. Choose a provider, model and reasoning level in the BB picker, and the choice saves as soon as you pick. **Choose** saves BB's default for a row that still uses **Starting thread**, and **x** clears a row. In a project, a row without its own choice shows the **All projects** choice dimmed. A project's choice wins over **All projects**, which wins over the starting thread's choice.

If a saved model is no longer available, its row shows a warning naming the saved and replacement choices. Nothing is rewritten until you pick one. A saved speed tier is kept and shown, but Loop workers do not use it yet. A saved selection with no speed tier is treated as the provider default tier for comparison, so it shows no warning when BB reconciles it to that default tier; a saved non-default tier receding to the default still shows the warning. See [Tier-less saved selection comparison](../../openspec/specs/openspec-change-loop/spec.md#requirement-tier-less-saved-selection-comparison).

If BB cannot verify an inherited reasoning level for explicit dispatch, Loop lists the affected phases before reserving a run. Retry when BB can verify the selection or choose a supported override for each listed phase.

## Replay a start or inspect a conflict

An exact duplicate while the handoff is open returns the original reservation or bound run, even after the plan changes. The same owner can use another explicit checkout path when both requests name their checkout, identity lookup proves the same pinned host and complete canonical workspace, and all other request options match. These replays keep the original request and use status even when the version gate blocks new submissions.

The [checkout claim](../concepts.md#terms) is for the physical Git worktree root within one BB host and plugin database. Paths resolving to the same root contend. Separate linked worktrees can run independently subject to parent, active-change and archive-hold conflicts. A conflict names the resource, handoff and owning parent, with instructions for inspection.

Loop reserves once and binds only a verified stock run. If stock's acknowledgement is lost and the available history cannot prove retention coverage, report the same pending reservation and its blocker. A run ID passed with `--workflow` cannot establish a binding. When the run binds, [follow its progress](follow-progress.md).

Stock validation, paginated history and stop use BB's loopback plugin CLI route with the pinned project and parent context, independently of the server's PATH or `BB_CLI`. Loop surfaces stock failures with the relevant command. Discovery requires proof of retention and listing coverage.

## Recover a handoff blocked by verdict drift

Phase clearance compares the stock verdict against Loop's recorded verdict under [canonical verdict equivalence](../../openspec/specs/openspec-change-loop/spec.md#requirement-canonical-verdict-equivalence): benign forwarding drift — an abbreviated check, a trimmed scope reason, a fingerprint prefix kept or dropped, an invented `reroute` outside Apply — clears at the next `begin`, while a changed kind, findings, evidence or scope refuses and names the differing field. [Abbreviation equivalence](../../openspec/specs/openspec-change-loop/spec.md#requirement-abbreviation-equivalence-for-checks-and-scope-reason) and the never-invented annotations rule ([Loop annotations are never invented](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-annotations-are-never-invented)) define what counts as drift. A worker whose `begin` is refused stops without editing and returns blocked with the exact refusal ([Worker stops on refused clearance](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-stops-on-refused-clearance)).

A handoff already bricked by a stock/recorded verdict mismatch recovers through ordinary resume, which starts a fresh attempt whose first clearance has no predecessor to compare and whose settlement proof does not compare stock and recorded results — no data migration is needed ([Recovery from an evidence-mismatch block](../../openspec/specs/openspec-change-loop/spec.md#requirement-recovery-from-an-evidence-mismatch-block)). `--verify-only` is available only where its exact Apply checkpoint qualifies; otherwise ordinary resume is the path.

## Spec

- [Explicit handoff from exploration](../../openspec/specs/openspec-change-loop/spec.md#requirement-explicit-handoff-from-exploration)
- [Supported planning and implementation locations](../../openspec/specs/openspec-change-loop/spec.md#requirement-supported-planning-and-implementation-locations)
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
- [Canonical verdict equivalence](../../openspec/specs/openspec-change-loop/spec.md#requirement-canonical-verdict-equivalence)
- [Abbreviation equivalence for checks and scope reason](../../openspec/specs/openspec-change-loop/spec.md#requirement-abbreviation-equivalence-for-checks-and-scope-reason)
- [Loop annotations are never invented](../../openspec/specs/openspec-change-loop/spec.md#requirement-loop-annotations-are-never-invented)
- [Worker stops on refused clearance](../../openspec/specs/openspec-change-loop/spec.md#requirement-worker-stops-on-refused-clearance)
- [Recovery from an evidence-mismatch block](../../openspec/specs/openspec-change-loop/spec.md#requirement-recovery-from-an-evidence-mismatch-block)
