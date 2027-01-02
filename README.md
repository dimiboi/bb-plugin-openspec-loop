# OpenSpec Loop

OpenSpec Loop is a BB plugin that takes an agreed brief or a ready OpenSpec plan through independent review, implementation, independent verification and native OpenSpec archive. You work in one BB project thread. That **parent thread** handles routine corrections and asks you about changed intent, scope, consequential tradeoffs or irreversible actions.

## Requirements

- **BB** 0.52.0 or newer (release server), Plugin SDK 0.6.255 or newer. Loop runs its own phases and can coexist with BB Workflows.
- **Workspace host** running macOS or Linux with Git, a Git checkout and the [required OpenSpec skills](docs/reference/phases.md). Archive needs Node with POSIX `process.execve` support and an executable temporary directory. The [repository's Node pin](.node-version) works.
- **Planning root** in the checkout or a registered OpenSpec store, using the built-in `spec-driven` layout.
- **Standalone OpenSpec** 2.3.0 or newer from the [official installer](https://openspec.dev/cli/install.sh). Check `openspec --version` and `command -v openspec` on the host. An npm wrapper first on BB's PATH will fail [host qualification](docs/guides/start.md#pin-the-workspace-and-qualify-the-host).

Finish or close active deliveries before upgrading. Earlier handoffs and command forms are unsupported. Install the plugin once, review the source BB shows and confirm the installation.

```sh
bb plugin install https://github.com/dimiboi/bb-plugin-openspec-loop.git
bb plugin list
```

Enable `openspec-loop` in the project. Open a BB project thread at the checkout root. Run `openspec list --json` to confirm that OpenSpec finds your project. If it reports no root, [initialize the checkout or select a registered store](docs/guides/start.md#pin-the-workspace-and-qualify-the-host) before starting.

## Start from the parent thread

**Have an agreed brief?** In Explore, agree on the outcome, constraints and acceptance criteria. Say **“deliver this”**. The parent uses the installed [OpenSpec Loop skill](skills/openspec-loop/SKILL.md) to reserve the checkout, prepare the plan and start Review.

**Already have a plan?** Pick the active change by name. It needs a complete plan with work still unchecked. For example, in the parent thread run the following for a change named `add-search`.

```sh
openspec list --json
bb openspec-loop start add-search --continue-phases --json
```

Use `--continue-phases` for a full delivery. Loop can start each eligible successor through the Archive worker once the preceding worker settles. The parent handles exceptions and confirms the final result. Omit the flag for explicit parent control of each transition.

Omit the name only when there is exactly one active change. For a registered store or partially written plan, follow [Start a handoff](docs/guides/start.md).

## Follow one delivery

```mermaid
flowchart LR
  accTitle: OpenSpec Loop phase transitions
  accDescr: Review findings go through Revise and back to Review. Implementation defects go back to Apply. An authorized plan correction from Apply or Verify goes through Revise and fresh Review. Clean verification leads to Archive.
  R[Review] -->|Clean| A[Apply] --> V[Verify] -->|Clean| Z[Archive]
  R -->|Findings| F[Revise] --> R
  V -->|Repair| A
  A -->|Authorized revision| F
  V -->|Authorized revision| F
```

Each phase gets a separate Loop run and an independent BB worker. The **handoff ID** stays the same. On each BB completion notice the parent calls `bb openspec-loop advance <completed-run-id> --json` with that notice's run ID. Loop checks the saved outcome and workspace before starting another phase. Leave the checkout to Loop while it holds the claim.

If Apply or Verify finds a missing case for agreed behavior, the parent can [authorize a revision](docs/guides/review-repair-resume.md) on this handoff. A fresh reviewer checks the revised plan. Apply revisits affected work even if its tasks are checked. Independent Verify checks the resulting candidate.

[Follow progress](docs/guides/follow-progress.md) in one chat preview for the delivery. Open the list above the parent composer to find open work even if you missed the launch reply. For details, ask the parent for `bb openspec-loop status <handoff> --json`. A completed worker can still leave an owner decision pending. **Delivery succeeds when `disposition` is `confirmed-archive` and `checkoutReleased` is `true`.** Publishing the resulting code follows your repository's own process.

## Documentation map

| I want to… | Start here |
| --- | --- |
| Understand ownership, IDs and settlement | [Loop concepts](docs/concepts.md) |
| Select a plan, store, checkout or phase model | [Start a handoff](docs/guides/start.md) |
| Read a receipt or handle a completion notice | [Follow progress](docs/guides/follow-progress.md) |
| Answer a decision, stop or recover after failure | [Review, repair and resume](docs/guides/review-repair-resume.md) |
| Check archive evidence or release a claim | [Close out a handoff](docs/guides/close-out.md) |
| Look up exact inputs and outputs | [CLI](docs/reference/cli.md) · [Status JSON](docs/reference/status.md) · [Phases and outcomes](docs/reference/phases.md) |
| Work on this plugin | [Contributing](CONTRIBUTING.md) · [Agent instructions](AGENTS.md) · [Design principles](docs/design-principles.md) |
