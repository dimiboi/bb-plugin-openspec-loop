---
name: openspec-loop
description: Hand an agreed named OpenSpec change to stock BB Workflows through verified native archive.
---

After the owner authorizes the named change through archive, run `bb openspec-loop start <change> --brief <agreed-text> --json` from this parent thread. Preserve the complete owner brief. For a prepared plan add `--from-existing-plan`. Pass the selected `--store <id>` and explicit `--checkout <path>` where applicable. Exploration alone leaves the change with the parent.

If the response has `submit: true`, pass the returned `script`, `args` and optional `resumeRunId` exactly once to stock `bb_workflow_run`. Emit the returned preview directive on its own line and run `bb openspec-loop status <handoff> --workflow <run-id> --json` to bind the run. The stock CLI equivalent is `bb workflows run --script <source> --args <json>`, adding `--resume <prior-run>` on resume. Always use the returned inline source. A duplicate start or lost launch response requires `bb openspec-loop status <handoff> --json` to discover and bind the unique pending submission. If it stays pending, report it for inspection.

Read progress with `bb workflows status <run-id>` and bounded stock history. On every completion notification read `bb openspec-loop status <handoff> --json` and lead with `disposition` and any `inspectionReason`. For `confirmed-archive`, report `outcome.archive`, `outcome.checks` and `outcome.gitStatus`. For `inspection`, report `inspection.differences`, the affected paths and the held root. For `owner-resolved`, report the owner’s acceptance of the recorded inspection. For `pending`, report the latest phase or blocked verdict and reason. Show `stockStatus` separately, including `unavailable` when history cannot be read. Use the same fields when resume returns an inspection.

On owner instruction, use `bb openspec-loop stop <handoff>`, `bb openspec-loop answer <handoff> <attempt> <decision> --answer <text>`, or `bb openspec-loop resume <handoff> --json`. Submit a newly prepared resume once as above. Stock cancellation by a sibling interrupts the run. A separate stock resume in that thread has no Loop clearance. An uncertain closeout holds the physical spec root. After owner inspection of the reported paths and digests, use `bb openspec-loop resolve <handoff> <intent> --observation <digest>` only on the owner's instruction to accept that exact disk state and close the attempt.

A plain stop keeps the handoff resumable. Only on explicit owner instruction to move on, run `bb openspec-loop close <handoff-or-run> --json` in the owning parent. Close requires proven settlement of the bound run and all its stock resume predecessors before archive intent. On refusal, report the identified binding, history, worker, retry, process or intent blocker and preserve the claim. An unresolved intent retains its shared spec-root hold through inspection.

For `owner-closed`, report the original change, attempt, phase, blocked result or error and any unanswered decision, then give `stockStatus` separately. If dispatch failed before a worker started, report the run phase and error from `ownerClosure`, then name the last worker's `callPhase` and `callResult`. Use the old handoff or run ID even after starting a different change. A repeated close or resume returns this status with zero submissions. Report `confirmed-archive` only with the recorded archive proof and `owner-resolved` for explicit acceptance of an inspected intent.

Archive workers follow the single `nextAction` returned by begin clearance.

- For `run-helper`, resolve the installed openspec-loop skill in the worker catalog. Run its sibling `archive.mjs` with Node in the foreground, passing `nextAction.handoff` and `nextAction.attempt` in that order. If the skill is a BB resource, use `bb skill show <skill-id> --path archive.mjs` to read the packaged helper into a temporary `.mjs` file. After the process settles, call `openspec_loop_phase observe`.
- For `observe`, call `openspec_loop_phase observe` directly. If an early observation returns a corrective `nextAction`, follow it in the same worker call.

Report an active or uncertain process as blocked. Submit the settled observation directly via `bb_workflow_result`. For success, return `done` with the confirmed archive path and recorded checks. For inspection, return `blocked` with the inspection report.
