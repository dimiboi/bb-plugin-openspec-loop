# CLI reference

Read this when you need a command's exact arguments or output format.

Run these commands in a BB project thread. Handoff controls are scoped to the owning parent. A bound stock run ID can stand in for the handoff ID where the usage says `<handoff-or-run>`.

```text
bb openspec-loop prepare <change> --brief <agreed-brief-text> [--existing-plan] [--store <id>] [--checkout <path>] [--json]
bb openspec-loop release <preparation-id> [--json]
bb openspec-loop start [<change>] [--store <id>] [--checkout <path>] [--json]
bb openspec-loop status [<handoff-or-run>] [--workflow <run-id>] [--json]
bb openspec-loop advance <completed-stock-run-id> [--json]
bb openspec-loop close <handoff-or-run> [--abandon-unbound <attempt>] [--json]
bb openspec-loop stop <handoff-or-run> [--json]
bb openspec-loop resume <handoff-or-run> [--verify-only [--failed-run <id> --accept-missing-exit <command-id> --risk-acceptance <text>]] [--json]
bb openspec-loop answer <handoff> <attempt> <decision> --answer <text> [--json]
bb openspec-loop resolve <handoff> <intent> --observation <digest> [--json]
bb openspec-loop phase <operation-json> [--json]
```

| Command | Arguments and constraints |
| --- | --- |
| `prepare` | Reserve the named change and checkout for parent planning. Supply the agreed brief. When explicitly adopting an identified partial plan, add `--existing-plan`. Replay with the same brief and location to recover the reservation. |
| `release` | Release an unpromoted preparation by ID from its owning parent. Its planning files remain available. |
| `start` | Give at most one change name of at most 100 characters, using lowercase ASCII letters or digits grouped with single hyphens. With no name, Loop uses the only active change in the resolved root. With none it refuses with `No active change. Write the plan in the parent first.`, and with several it refuses with `Several active changes: <names>. Name one.` The plan must already exist and pass admission. A missing change directory reports `No active plan at <dir>. Write the plan in the parent first.` `--store` selects a registered store. A store-backed start requires an explicit `--checkout` unless the OpenSpec declaration identifies the implementation checkout. Any explicit checkout must be absolute and resolve to the parent’s Git root. See [Start a handoff](../guides/start.md). |
| `status` | Give zero or one ID. With no ID, return the active preparation when it is the parent's only open record, otherwise the newest handoff for that parent or JSON `null`. When the parent has several open records, return `{ records }` listing each one without rechecking it. A preparation ID resolves to its planning receipt until promotion, then to its delivery handoff. Loop deletes a closed handoff 30 days after it closes, so a closed handoff's ID is unknown after that. `--workflow` is a hint only and cannot establish a binding. See [Status JSON](status.md). |
| `advance` | Give the exact stock run ID from the completion notice in the owning parent. Loop uses a saved accepted revision and writer settlement to determine the next phase. Concurrent or repeated calls for that completed run share a single successor reservation. See [Follow progress](../guides/follow-progress.md). |
| `close` | Give one ID for settled owner closure. `--abandon-unbound` is exclusive to `close` and requires the exact handoff ID and attempt for an initial unbound submission without execution evidence. Repeating `close` returns the recorded closure for 30 days; after that the handoff is deleted and the ID is unknown. |
| `stop` | Give one ID to stop the handoff while retaining it. Loop saves the stop first, even while a peer holds an archive intent on the shared planning root, and then requests cancellation of the bound run, or of a run stock acknowledged before it was bound. A cancellation that fails still returns success, and the report's `cancellation` names the error and this same command as its retry. Repeating `stop` re-requests an outstanding cancellation once. |
| `resume` | Give one ID. `--verify-only` is exclusive to `resume` and requires an eligible direct Verify. With that flag, the three missing-exit options must each appear exactly once if any is supplied. The failed run and command IDs must be nonempty and the risk rationale must contain non-whitespace text. |
| `answer` | Give exactly the handoff, attempt and decision IDs and a nonblank `--answer` for the scoped owner decision. |
| `resolve` | Give the handoff and intent IDs and a nonempty `--observation` digest. Loop checks the matching observation before release. |
| `phase` | Internal to Workflows workers, as is the `openspec_loop_phase` tool. Takes one JSON argument validated against the phase input schema. See [Phases and verdicts](phases.md). |

`--help` or calling `bb openspec-loop` without a command prints the usage lines. Successful commands return JSON, pretty-printed by default and compact with `--json`. A failure exits with code 1 and writes the diagnostic to stderr. With `--json` it also writes `{ "error": "diagnostic" }` to stdout.
