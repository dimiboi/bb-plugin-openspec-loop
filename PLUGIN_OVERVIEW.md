# OpenSpec Loop

Read this when you want to know what OpenSpec Loop does and what it requires.

OpenSpec Loop takes an agreed OpenSpec change from a fresh brief or an existing plan through independent plan review, implementation, independent verification and native OpenSpec archive. The `start` command submits to stock BB Workflows, which runs the phase workers and reports completion to the originating thread. Loop records the handoff, owner decisions and delivery evidence.

Requires BB 0.51.0 or newer and Plugin SDK 0.6.216 or newer for plugin loading, stock BB Workflows enabled in the parent project, Git and OpenSpec 2.1.1 on the workspace host, and the installed phase skills. New submissions have an exact BB server version gate.

Use `bb openspec-loop start <change> --brief <text> --json` in the originating thread. Add `--from-existing-plan` to admit a prepared active plan. The [README](README.md) links to startup, progress, recovery and closeout instructions.
