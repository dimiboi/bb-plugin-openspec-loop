# OpenSpec Loop

OpenSpec Loop takes an agreed OpenSpec change from a fresh brief or an existing plan through independent plan review, implementation, independent verification and native OpenSpec archive. The `start` command submits to stock BB Workflows, which runs the phase workers and reports completion to the originating thread. Loop records the handoff, owner decisions and delivery evidence.

## Requirements

- BB 0.51.0 or newer and Plugin SDK 0.6.216 or newer for plugin loading. New submissions have an exact [BB server version gate](docs/guides/start.md#pin-the-workspace-and-qualify-the-host).
- Stock BB Workflows enabled in the parent project, Git and OpenSpec on the workspace host, and the installed [phase skills](docs/reference/phases.md). Use npm-installed OpenSpec (qualified with 2.1.1) or an official standalone OpenSpec 2.3.0 executable on macOS and Linux. Standalone archive uses a Node runtime with POSIX process replacement support, such as the repository's pinned Node 24, and a temporary directory on an executable filesystem.

## Start from the parent thread

Ask the parent to run the named change through archive. The installed `openspec-loop` skill uses the command with the agreed brief.

```sh
bb openspec-loop start add-search --brief 'Add search to the issue list and cover empty results.' --json
bb openspec-loop start add-search --from-existing-plan --brief 'Deliver the prepared search plan through archive.' --json
```

```mermaid
flowchart LR
  accTitle: OpenSpec Loop
  accDescr: Propose, Review, Apply, Verify, Archive. Review findings go through Revise and back to Review. Verify findings go back to Apply.
  P[Propose] --> R[Review] -->|Clean| A[Apply] --> V[Verify] -->|Clean| Z[Archive]
  R -. Findings .-> F[Revise]
  F --> R
  V -. Findings .-> A
```

A fresh change starts at **Propose**. With `--from-existing-plan`, it starts at **Review**.

## Documentation map

| Page | Read this when |
| --- | --- |
| [Loop concepts](docs/concepts.md) | You need to understand handoffs, claims, states or settlement. |
| [Start a handoff](docs/guides/start.md) | You have agreed the change and need to select its starting point, store or checkout. |
| [Follow progress](docs/guides/follow-progress.md) | You want to read the launch receipt, monitor the run or report a failure. |
| [Review, repair and resume](docs/guides/review-repair-resume.md) | A check found issues, an owner decision is pending, or a run needs to continue. |
| [Close out a handoff](docs/guides/close-out.md) | You need to confirm archive, resolve an inspection or release a settled checkout. |
| [CLI reference](docs/reference/cli.md) | You need exact command arguments or error output. |
| [Status JSON](docs/reference/status.md) | You need to interpret a report or parse its fields. |
| [Phases and verdicts](docs/reference/phases.md) | You need worker assignments, model settings or verdict rules. |
| [Contributing](CONTRIBUTING.md) | You want to change the plugin or run its verification checks. |
