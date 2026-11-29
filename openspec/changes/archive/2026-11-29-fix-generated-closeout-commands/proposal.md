# Proposal

## Why

A disposable BB run stopped at Sync when the worker ran the exact command it was granted. The packaged plugin copied a function into that command whose body referred to a helper available only inside the plugin bundle. The source-level tests passed while the worker exited with `ReferenceError: a is not defined`.

An earlier commit fixed that failure in POSIX shells. On macOS the verifier measured 33,861 to 36,677 characters in the generated PowerShell commands for a one-file fixture. Each command alone exceeds the Windows process command-line limit of 32,767 UTF-16 code units. These macOS measurements identified the command-size defect.

## What Changes

- Ship the JavaScript helpers needed by Sync, Archive setup and Archive launch with the commands issued to workers. Use the same implementations for host and worker checks.
- Exercise commands obtained from the built plugin in fresh worker shells. Verify the authorized spec update, the dated archive move and refusal of a replayed launch.
- On Windows, stage each grant's program and inputs privately on the workspace host. Give the worker a short command bound to the exact staged bytes and retain those bytes through delayed admission and recovery.
- Issue bounded commands using the available Node and Python 3 runtimes independently of PowerShell. Verify the packaged staged path with a cross-platform Python standard-library harness on macOS.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains an explicit requirement that a cleared worker can execute closeout commands from the packaged plugin using its existing tools and permissions.

## Impact

The change affects the command generators, workspace-host staging and cleanup, packaged integration tests, and the evidence the coordinator retains for recovery. Existing workers continue using the same tool actions. Older issued commands retain their original identity.
