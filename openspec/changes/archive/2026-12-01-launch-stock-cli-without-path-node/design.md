# Design

## Context

`src/stock.ts` currently passes `process.env.BB_CLI || "bb"` to promisified `execFile`. Loop start uses this boundary to validate `workflowSource` from `src/workflow.ts`. Binding, history and stop use the same boundary. The installed desktop BB server supplies an extensionless `host-daemon/dist/bb` in `BB_CLI`, its directory in `BB_CLI_DIR`, and `BB_CLI_LAUNCHER` when a managed launcher is available. The installed raw entry starts with `#!/usr/bin/env node`. The desktop executable has been verified to run as Node with `ELECTRON_RUN_AS_NODE=1`.

## Goals / Non-Goals

**Goals**

- Select a compatible executable, argument list and child environment before dispatch at the server-side invocation boundary.
- Keep the stock CLI's results, errors and limits and exercise the real packaged CLI through a disposable BB server.

**Non-Goals**

- Shell or user environment setup, BB launcher changes, plugin deployment or merge.
- Workflow source architecture, worker selection, handoff persistence or archive protocol changes.

## Decisions

1. **Resolve the configured target before choosing how to run it.** Honor a nonempty `BB_CLI`, otherwise select bare `bb`. Resolve command names and paths using platform lookup rules and follow symlinks for classification. Recognize actual Node shebangs even on extensionless files and distinguish native executables and supported shims. Use `BB_CLI_LAUNCHER` for the default installation when needed and for the matching desktop-provided raw entry where viable. Preserve usable explicit native executables, explicit launchers and independently selected CLI entries. A child invoked through the managed launcher can re-enter an inherited raw `BB_CLI`. Clear that override from the child environment when delegating its matching packaged entry to the managed launcher. The Windows argv-safe route has its own override handling below. Keep the parent environment intact.

2. **Use a verified runtime for raw Node entries and an argv-safe route for Windows.** Execute the recognized entry with an absolute standalone Node executable or the verified desktop Electron executable, setting `ELECTRON_RUN_AS_NODE=1` for the Electron child. The local runtime is identifiable from `process.execPath` and runtime metadata. The managed launcher owns the AppImage bootstrap. For Windows packaged validation select the real JavaScript entry with a compatible runtime or another supported argv-safe route, using the known package layout and recognized shim where needed. The installed host-daemon `bb.cmd` forwards to adjacent `bb`. The managed desktop `.cmd` forwards to the outer `dist/bb.js` with its packaged runtime. When `BB_CLI` explicitly selects that recognized managed shim, resolve the entry and runtime from the selected installation before bypassing the shim. If the route runs the outer entry, remove the shim override from that child's environment so the outer CLI resolves its packaged stock entry instead of trying to spawn the batch file without a shell. The route may also run the corresponding inner stock entry directly. A generic batch file may require platform-aware dispatch for supported arguments. Report a launch limitation before dispatch if such a shim has no equivalent argv-safe route and cannot carry the source. Keep multiline source intact and validate compatibility with the actual packaged source.

3. **Use the pinned SDK process helpers where they preserve the selected route.** SDK 0.6.157 exposes `experimental_execHostFile` and `experimental_hostToolchain` from the process subpath. The execution helper supplies bounded execution and Windows shim handling. The toolchain can enrich PATH with the runtime directory, shell PATH and user-local locations, and the execution helper can route shims through cmd.exe. Use an explicit executable and direct argv dispatch where required to preserve runtime, argument and environment behavior. A blanket swap to the SDK helper would leave the launcher re-entry and Windows command-length cases unresolved.

4. **Separate launch selection from command execution.** Build a single launch before invoking the command. Preserve the operation in the error message, selected target and missing prerequisite for launch failures, and meaningful stock stderr for command failures. Do not retry a dispatched command based on its status or stderr. Keep `BB_SERVER_URL`, `BB_PROJECT_ID`, and `BB_THREAD_ID` explicit on every call, with the current 30-second timeout, 32 MiB buffer, JSON and JSONL parsing, and pagination semantics.

## Risks / Trade-offs

- A fixture can accidentally pass through a developer-installed Node or SDK-enriched PATH. Launch the disposable server and client tools by controlled absolute paths. Give the server an isolated home and allowlisted PATH, then assert Node is absent from the effective launch environment and reproduce exit 127 with the same packaged raw CLI. Keep any host setup or plugin-build toolchain separate from the server-side stock launch evidence.
- A shim or launcher may select a different BB install than the requested target. Test explicit native selection with a managed launcher present, raw override re-entry, symlink lookup, and packaged Windows argument transport with the managed shim explicitly selected. Keep AppImage dispatch with BB's launcher and report fixture coverage distinctly from real-platform runs.
- The existing stock integration fixture substitutes a fixture worker model for unattended execution. Use the unmodified workflow source for the startup regression and keep the provider substitution confined to the existing full workflow fixture.
