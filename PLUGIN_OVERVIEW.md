# OpenSpec Loop

Read this when you want to know what OpenSpec Loop does and what it requires.

OpenSpec Loop takes an agreed OpenSpec change from an existing plan through independent plan review, implementation, independent verification and native OpenSpec archive. The `start` command submits to stock BB Workflows, which runs the phase workers and reports completion to the originating thread. Loop records the handoff, owner decisions and delivery evidence.

Requires BB 0.51.0 or newer and Plugin SDK 0.6.216 or newer for plugin loading, stock BB Workflows enabled in the parent project, Git and OpenSpec 2.3.0 on the workspace host, and the installed phase skills. New submissions have an exact BB server version gate.

Use `bb openspec-loop start [<change>] --json` in the originating thread, after writing the plan. Omit the name when exactly one change is active. The [README](README.md) links to startup, progress, recovery and closeout instructions.
