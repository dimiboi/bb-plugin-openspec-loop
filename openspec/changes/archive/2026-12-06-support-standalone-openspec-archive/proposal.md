# Proposal

## Why

OpenSpec Loop can assess a plan with the standalone OpenSpec binary, but the live archive helper depends on a Node preload to authorize the process. A run can finish Apply and Verify and then fail before Archive begins, and the interrupted-launch regression also depends on the developer's OpenSpec installation.

## What Changes

- Support native archive with the standalone OpenSpec binary on macOS and Linux. Continue supporting npm-installed OpenSpec, including its Windows command shim.
- Record the PID that will perform live archive and authorize the exact command before the process can modify specs or move the change. Preserve the existing checkout and planning-root settlement rules if the launcher is interrupted.
- Report an actionable error when the Archive worker cannot launch the selected installation through a supported authorization path.
- Make the launcher regression tests independent of the developer's OpenSpec installation. Verify successful archive with a real standalone binary as well as interruption and error behavior with controlled fixtures.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains standalone native archive on macOS and Linux under the existing authorization and settlement guarantees.

## Impact

- The packaged Archive helper, the existing Loop authorization and settlement interfaces, and the native closeout and packaged stock tests.
- The requirements and closeout guides will describe the supported OpenSpec distributions, platform scope, and how to diagnose launcher errors.
