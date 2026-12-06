# Design

## Context

The host's scratch archive computes the expected spec inventory. During live archive, the worker's helper verifies the checkout and store, and Loop's `authorize` operation checks the current Verify evidence and destination. The same operation saves the archive intent, planning-root hold and writer PID. Settlement already uses that PID to decide whether either hold can be released. See [the proposal](proposal.md) and [the spec delta](specs/openspec-change-loop/spec.md).

## Goals / Non-Goals

**Goals**

- Reuse the current authorization, store isolation, archive intent and settlement protocols.
- Keep the authorized PID attached to the live archive across launcher failure and preserve the foreground command's stdout, stderr and exit status.

**Non-Goals**

- Standalone launcher support on Windows. The npm path covers Windows.
- Changes to OpenSpec's native merge, archive or recovery policy.

## Decisions

### Select the actual archive executable

Qualify the worker's selected `openspec` before listing the workspace. Run the npm identity probe through the selected PATH entry so a shim can dispatch by its command name. Use a valid receipt to launch the Node entry point directly so Loop records its PID.

Without a receipt, stage a read-only copy of the resolved executable in the helper's private temporary directory. Verify the copy's SHA-256 against the supported standalone release binaries for the worker's platform and architecture. The initial qualification covers the six official OpenSpec 2.3.0 macOS and Linux builds, including musl. An executable can forward a sibling's version metadata, and the installed path can change during archive. Run worker-side checks and live Archive from the verified copy, and retain the copy until the child exits. To qualify another release, verify its published archive checksums, hash the extracted executables and run packaged closeout on both platforms.

Report the detected path and supported setup on qualification failure, preserving the original probe output and status. Keep the existing scratch inventory and closeout comparison as the proof of the resulting specs.

### Release a waiting child after Loop records authorization

The foreground launcher starts a supervisor in its own process group. The supervisor owns the staged executable and starts the waiting archive child. It passes the child's PID to the existing `authorize` operation and compares the returned invocation to the requested arguments. After a successful authorization, it asks the foreground launcher to confirm release over private IPC. Only that confirmation opens the child's gate. The waiting child exits on EOF or invalid release. On a valid release it uses POSIX `exec` to replace itself with the verified copy in the pinned checkout and private store environment. `exec` preserves the recorded PID and passes the command arguments directly.

Authorizing the launcher and then spawning OpenSpec would leave a different writer PID to account for. Spawning OpenSpec first and then recording its PID would let it write before the final gate. The waiting child preserves both guarantees using the current record format and settlement logic.

## Risks / Trade-offs

- **The launcher can exit before or after release.** Before release, IPC disconnect cancels pending authorization and closes the child's gate. Any intent Loop already saved goes through the existing observe-only path. After release, the supervisor waits for the recorded child to exit. Its separate process group lets it remove the staged executable after the child settles when the launcher is killed or its foreground group is interrupted.
- **A launch failure can look like a timeout.** Tests control the selected executable and report process exit and stderr while waiting for the PID or release event. Exercise both launch paths and collect the exact native streams and exit status.
- **POSIX capabilities vary with the worker runtime.** The repository's pinned Node 24 supports `process.execve` on macOS and Linux. Require a working same-PID launch mechanism for the standalone path and surface a qualification diagnostic if the worker lacks it.
- **The temporary filesystem may prohibit execution.** Check that the staged executable runs before requesting Archive authorization. Report how to pick an executable temporary filesystem or switch to npm-installed OpenSpec.

## Migration Plan

Package the helper with the existing Archive skill. Existing handoffs and recorded intents use the same schema and settlement rules, including after upgrade. Document standalone support on macOS and Linux and the npm setup on Windows alongside the worker diagnostics.
