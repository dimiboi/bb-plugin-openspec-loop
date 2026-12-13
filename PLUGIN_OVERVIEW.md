# OpenSpec Loop

Read this when you want to know what OpenSpec Loop does and what it requires.

OpenSpec Loop delivers an agreed brief or an existing OpenSpec plan through independent plan review, implementation, independent verification and native OpenSpec archive. The `start` command submits to stock BB Workflows, which runs the phase workers and reports completion to the originating thread. Loop records the handoff, owner decisions and delivery evidence.

Requires BB 0.52.0 or newer and Plugin SDK 0.6.255 or newer, stock BB Workflows enabled in the parent project, Git and OpenSpec 2.3.0 on the workspace host, and the installed phase skills. New submissions also check that the running BB server is a 0.52.0 or newer release.

Tell the originating parent to deliver the agreed brief. It prepares any missing plan artifacts before starting the workflow. For an existing ready plan, use `bb openspec-loop start [<change>] --json`. A bare start selects the only active change. The [README](README.md) links to startup, progress, recovery and closeout instructions.
