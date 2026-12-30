# CLI reference

Run `bb openspec-loop` in a BB project thread. Use the owning parent for handoff controls. Where the syntax says `<handoff-or-run>`, use the handoff ID or a retained Loop run ID.

## Syntax

```text
bb openspec-loop prepare <change> --brief <agreed-brief-text> [--existing-plan] [--store <id>] [--checkout <path>] [--json]
bb openspec-loop release <preparation-id> [--json]
bb openspec-loop start [<change>] [--store <id>] [--checkout <path>] [--continue-phases] [--json]
bb openspec-loop status [<handoff-or-run>] [--json]
bb openspec-loop advance <completed-run-id> [--json]
bb openspec-loop close <handoff-or-run> [--abandon-unbound <attempt>] [--json]
bb openspec-loop stop <handoff-or-run> [--json]
bb openspec-loop resume <handoff-or-run> [--verify-only | --attempt <attempt> --decision <id> [--decision <id> ...] --operation continue|revise [--after-stop]] [--json]
bb openspec-loop question <run> <attempt> (--kind routine|scope --question <text> --evidence <text> --consequence <text> [--plan-revision] | --elevate <decision>) [--json]
bb openspec-loop answer <handoff> <attempt> <decision> (--source parent|human --answer <text> [--interpretation <text>] [--opening <id>] [--clarification <question>] | --receipt <id> --interpretation <text> | --adopt <fingerprint> [--answer <explanation>]) [--json]
bb openspec-loop resolve <handoff> <intent> --observation <digest> [--json]
bb openspec-loop phase <operation-json> [--json]
```

With no command or with `--help`, Loop prints usage. Successful commands return JSON, indented by default and compact with `--json`. A CLI error exits with code 1 and writes a diagnostic to stderr. With `--json`, it also writes `{ "error": "diagnostic" }` to stdout. Check the returned report for delivery blockers even when the command succeeds.

## Prepare and start

Only `start` accepts `--continue-phases`. Supply it in the owning parent for a commissioned full delivery. It grants one handoff permission to launch each eligible successor on fresh completion, including bounded repairs and fresh checks, through Archive dispatch. Omit it to keep explicit parent advance. A replay returns the admitted choice. Status, preparation, notices and workers cannot grant or extend this permission.

Only the winning `start` returns `previewDirective` for the handoff, even on a workerless reservation. It appears in both output formats. Use `runId` to inspect the exact attempt. Replays, `status`, `advance` and `resume` omit the instruction. [Follow the delivery](../guides/follow-progress.md#read-the-launch-receipt) in the original preview or above the composer.

| Command | Use and constraints |
| --- | --- |
| `prepare` | Reserve the named change and checkout for parent planning. Quote the nonblank agreed brief as one argument. Use `--existing-plan` only after identifying and selecting a partial plan for that brief. Repeat with the same brief and workspace to recover the reservation. After native scaffold creation, repeat before writing artifacts to pin the new directory identity. |
| `release` | Release an unpromoted preparation by its ID from the owning parent. Repeating the command returns the release receipt. Plan files stay on disk. |
| `start` | Admit an existing plan and begin Review. A successful admission promotes a matching preparation with the same ID. With no change name, Loop uses the sole active change in the resolved planning root. If there are none or several, Loop refuses. A named change needs an existing plan directory and must pass admission. Exact replays inspect the original reservation. |

For `prepare` and `start`, a supplied change name has at most 100 characters and uses lowercase ASCII letters or digits in groups separated by single hyphens. `--store` selects a registered store. For a store-backed plan, supply `--checkout` unless the OpenSpec declaration identifies the parent checkout. An explicit checkout must be absolute and resolve to the parent environment's Git root. Use the pinned store and checkout options on both commands.

See [Start a handoff](../guides/start.md).

## Inspect and advance

| Command | Use and constraints |
| --- | --- |
| `status` | Look up a preparation, handoff or exact run. A preparation ID resolves to the delivery handoff after promotion. With no ID, several open records return a saved summary list. A lone active preparation returns its receipt. Otherwise Loop reads the parent's latest handoff, or returns JSON `null` if none exists. |
| `advance` | Use the exact completed Loop run ID from the notice to the owning parent. Loop checks settlement and inputs before applying the fixed transition table to the current saved outcome. Concurrent or repeated calls for that run share one successor reservation. If the run reports `settling`, retry the same ID within the settlement window. |

See [Status JSON](status.md) and [Follow progress](../guides/follow-progress.md).

## Stop, resume and release a handoff

| Command | Use and constraints |
| --- | --- |
| `stop` | Save an owner stop for the current attempt and retain the claim. Request cancellation when Loop can identify the exact active turn or queued first message, including during an inventory outage. Loop saves the stop even during a peer's archive hold. A cancellation failure still returns the report. Check `execution.cancellation` for the outcome and any eligible owner recheck. Use status to inspect completion and settlement. |
| `question` | Open one question for a saved escalation lacking one or a stopped native assessment before intent. Use the current completed run and attempt. `--plan-revision` proposes an artifact correction for either kind. Use `--elevate` alone to require human direction on an unanswered routine request. Both forms return the decision ID under `decision`. |
| `answer` | Record one resolution for the exact decision. Pair the latest composer `--receipt` with a separate `--interpretation`. For a direct answer, supply `--source parent` for routine judgment or `--source human` for actual human direction. Use the latest ended `--opening` for direct fallback. After a saved reply, only a distinct [direct clarification](../guides/review-repair-resume.md#answer-a-decision-or-stop-a-run) can use that opening. Use `--adopt` separately for an interrupted baseline. Success returns `{ "accepted": true }` without starting work. Keep native permissions in BB. |
| `resume` | After settlement use the matching form below. Inspect the returned execution and claims even on success. |
| `close` | Close before archive intent after full settlement, including after a proved no-worker rejection. To abandon an initial unbound submission without execution evidence, use `--abandon-unbound` with the exact handoff ID and attempt. Repeating close returns the saved disposition. Closed handoffs are retained for 30 days. |
| `resolve` | Accept an inspected open archive intent on the owner's instruction. Supply the exact handoff ID, intent ID and saved observation digest. Loop rechecks the disk observation and settlement before release. An exact replay returns the recorded resolution. |

**Inspect with `status` first.** Check the current run, attempt, verified worker and [decision records](status.md#decision-history). A matching resume can dispatch work.

- **Decision** — Target the exact current completed run, supply its `--attempt`, one `--decision` per `governingDecisions` ID and one `--operation`. Choose `continue` under existing terms or `revise` for artifact changes. Drift requires `revise`. Add `--after-stop` only for an explicitly authorized restart of an owner-stopped run. Missing, stale, extra, duplicate or unanswered decisions cannot authorize work.
- **Ordinary** — With no decisions awaiting delivery, use the handoff or current run for eligible recovery, including a pending revision or fresh independent Review. An explicit checker restart requires the exact stopped run. A closed handoff returns its disposition. Existing archive intent follows reconciliation.
- **Verify-only** — Require direct Verify after a failed live Verify on a matching checkpoint. Use only on explicit instruction with eligible advice. Never combine with decision flags.
- **Launch recovery** — For a proven never-sent expired reservation, target its current run using its original form. For a terminal workerless rejection with undelivered answers, target that rejected run and attempt with the same set and operation to reserve a fresh attempt. Inspect uncertain dispatch without resending.

See [Review, repair and resume](../guides/review-repair-resume.md) and [Close out a handoff](../guides/close-out.md).

## Worker command

`phase` and the `openspec_loop_phase` tool are for assigned Loop workers. Pass one JSON object with `action`, `handoff`, `attempt` and `phase`. The available actions are `begin`, `opened`, `result`, `archive-info` and `authorize`. The schema also accepts action-specific `result`, `decision`, `processes` and `pid` fields. See [Phases and outcomes](phases.md).
