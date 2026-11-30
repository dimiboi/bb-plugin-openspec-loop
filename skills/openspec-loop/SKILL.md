---
name: openspec-loop
description: Hand an agreed named OpenSpec change to stock BB Workflows through verified native archive.
---

After the owner authorizes the named change through archive, run `bb openspec-loop start <change> --brief <agreed-text> --json` from this parent thread. Preserve the complete owner brief. For a prepared plan add `--from-existing-plan`. Pass the selected `--store <id>` and explicit `--checkout <path>` where applicable. Exploration alone leaves the change with the parent.

If the response has `submit: true`, pass the returned `script`, `args` and optional `resumeRunId` exactly once to stock `bb_workflow_run`. Emit the returned preview directive on its own line and run `bb openspec-loop status <handoff> --workflow <run-id> --json` to bind the run. The stock CLI equivalent is `bb workflows run --script <source> --args <json>`, adding `--resume <prior-run>` on resume. Always use the returned inline source. A duplicate start or lost launch response requires `bb openspec-loop status <handoff> --json` to discover and bind the unique pending submission. If it stays pending, report it for inspection.

Read progress with `bb workflows status <run-id>` and bounded stock history. On every completion notification read `bb openspec-loop status <handoff> --json` and report its stored outcome, checks and outstanding Git edits. A stock run can finish with a blocked verdict. Report its reason.

On owner instruction, use `bb openspec-loop stop <handoff>`, `bb openspec-loop answer <handoff> <attempt> <decision> --answer <text>`, or `bb openspec-loop resume <handoff> --json`. Submit a newly prepared resume once as above. Stock cancellation by a sibling interrupts the run. A separate stock resume in that thread has no Loop clearance. An uncertain closeout holds the physical spec root. After owner inspection of the reported paths and digests, use `bb openspec-loop resolve <handoff> <intent> --observation <digest>` only on the owner's instruction to accept that exact disk state and close the attempt.

For a cleared Archive worker, run the installed sibling file `archive.mjs` in the foreground with the handoff and submission attempt as arguments. Resolve the installed openspec-loop skill using the normal catalog. If the skill is a BB resource, use `bb skill show <skill-id> --path archive.mjs` to read the packaged helper into a worker temporary file with an .mjs extension. Follow the Archive assignment and report the result of the read-only observation. A prior intent always takes the observation path.
