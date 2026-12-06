# Tasks

## 1. Archive launcher

- [x] 1.1 Resolve and qualify the worker's selected OpenSpec executable for the npm or macOS/Linux standalone path. Preserve the npm command shim on Windows. Cover executable selection and unsupported setups with controlled fixtures, and document the supported installations and diagnostics in the requirements and closeout guides.
- [x] 1.2 Launch the standalone CLI through a waiting child and release it only after Loop records authorization for its PID and exact arguments. Preserve the pinned checkout, private store mapping and command streams. Verify the authorized PID matches the executing PID and rejection or mismatched arguments cause zero live invocations.
- [x] 1.3 Make the npm interruption regression independent of the host CLI and capture early exits and stderr. Add controlled standalone interruption checks before authorization, after intent is saved but before release, and after release. Verify disk is untouched before release, the durable intent takes the existing observation path, and unresolved writer settlement holds both roots without a second invocation.

## 2. Packaged verification

- [x] 2.1 Run packaged `fresh` with a real standalone OpenSpec binary on macOS and Linux and confirm one native invocation, matching archive and spec evidence, and checkout release. Run packaged `fresh` with npm-installed OpenSpec as a regression check.
- [x] 2.2 Run packaged `recovery`, `npm test`, `npm run typecheck`, `bb plugin types --check`, and `bb plugin build` on the final candidate and record the results.

## Verification

- Packaged `fresh` passed with standalone OpenSpec 2.3.0 on macOS and Linux and npm OpenSpec 2.1.1 on macOS. All three matched the executing PID to the recorded PID, confirmed one archive invocation and released the checkout.
- Packaged `recovery` passed with standalone OpenSpec on macOS. The Linux launcher tests passed with no OpenSpec on the host `PATH`, including compiled-shim PID tracking and all three interruption cases. The macOS interruption tests also passed without host OpenSpec.
- A compiled wrapper that forwarded genuine standalone metadata from a sibling OpenSpec binary was rejected before authorization. Replacing the installed executable immediately before `exec` left the staged copy running under the authorized PID. Linux refused an execution-disabled temporary filesystem before requesting archive authorization.
- The interruption regressions confirmed stage removal after the supervisor and child settled at all three boundaries and after foreground process-group interrupts. macOS runs with the real standalone binary confirmed stage removal before and after release for both a killed launcher and a foreground group interrupt.
- `npm test` passed all 234 tests. Type checking, the BB plugin SDK check, the plugin build and strict OpenSpec validation passed.
