# Proposal

## Why

Loop already submits stock runs through BB's loopback plugin CLI route (`POST /api/v1/plugins/workflows/cli`), but it still starts the `bb` CLI as a child process for validation, history and stop. Spawning the CLI forced Loop to reimplement launcher resolution: PATH and PATHEXT search, BB managed-launcher parsing, Node shebang handling and Windows batch quoting through an untyped internal `cross-spawn` module. A probe on BB 0.51.0 showed that the same route serves `validate`, `history` and `stop`. Its history pages match the CLI's except for the per-call `exportedAt` timestamp, and they pass Loop's strict complete-history check. Moving the remaining commands to the route removes the launcher code, the dependency and its test matrix without changing what users see.

## What Changes

- Send stock `validate`, paginated `history` and `stop` through the same loopback route and owner context that `run` already uses, in one shared request helper.
- Treat a nonzero `exitCode` in the route's response as a command failure. The route returns HTTP 200 for failed commands. Failures keep the existing `Stock BB Workflows <command> failed.` diagnostic.
- Keep a 30-second bound on validation, history pages and stop requests.
- Remove server-side BB CLI launcher resolution. The `BB_CLI`, `BB_CLI_LAUNCHER` and `BB_CLI_DIR` variables and the server PATH no longer affect stock commands. **BREAKING** for anyone who used `BB_CLI` to point Loop's server-side stock commands at a different BB installation. Stock commands now always reach the loopback server that hosts the plugin.
- Remove the `cross-spawn` dependency.
- Replace the launcher test matrix (unit tests, the stock harness `launch-*` cases and the launch audit fixture) with route-level tests and one stock harness check on a server whose PATH resolves neither Node nor the BB CLI. The check covers start validating both the full packaged source and the `loop-selection-check` source with every chosen worker selection, a successful Loop stop, and a strict history read across multiple pages.

Out of scope: `skills/openspec-loop/archive.mjs` keeps spawning `bb openspec-loop phase` from the worker. Launch submission semantics stay as they are, including its lack of a request timeout and its lost-acknowledgement handling.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: remove the requirement "Server-side stock CLI launch". Update "Stock CLI invocation context and errors" so that stock commands go through the loopback plugin CLI route, work when the server's PATH has no Node or BB CLI, and report a failed command as a failure even when the route responds with HTTP 200.

## Impact

- Code: `src/stock.ts` (most of it is removed; one request helper replaces it).
- Dependencies: `cross-spawn` is removed from `package.json` and `package-lock.json`.
- Tests: `tests/stock-launch.test.ts`, `tests/fixtures/stock-launch-audit.mjs` and `tests/stock-integration.py` (`production_source` patch, `launch-*` cases, re-anchored `launch_control` patch).
- Docs: `docs/guides/start.md` (transport wording and two missing model preference spec links). The owning parent removes the "Server-side stock CLI launch" spec link and reruns the focused docs check after Loop confirms native archive and releases the checkout.
- Runtime: needs the plugin CLI route, which Loop already requires for launch on the verified BB 0.51.0. No new version gate.
