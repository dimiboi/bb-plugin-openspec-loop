# Design

## Context

A clean Verify calls `prepareIntent` (`src/native-closeout.ts`), which computes the archive destination from the current date. The Archive worker's `authorize` action in `phase` (`src/loop.ts`) calls `checkGate`, which recomputes the destination for today and throws if it differs, then reserves the intent through `records.reserve` with the helper's `pid`. After an intent exists, `phase` refuses every action except begin and observe, and reconciliation reads only `intent.destination`. That part already holds.

The handoff stores `nativePid`. `checkProcesses` asks the host `processes` RPC, which only runs `kill(pid, 0)` (`host.ts`). `src/host-detached.ts` already parses `ps -o lstart=` for detached-process scans.

## Decision 1: refresh a dated assessment only before intent

In `authorize`, when no intent is recorded and today's destination differs from the assessed one, Loop calls the host `prepare` again with the same verified evidence and checks. It accepts the result only if baseline, expected result, invocation, workspace, time zone, verification evidence, plan and main-spec digests and planning root are all identical to the saved assessment. Only the destination and assessment ID may differ. It then re-runs the planning-root and live checks, replaces the saved assessment with a compare-and-swap, runs `checkGate` and reserves the intent as now. Any difference, or a failed check, refuses with a specific error, no intent and no invocation. A recorded intent is never refreshed or retargeted.

## Decision 2: native process identity

Add a host RPC, or extend `processes`, to read `{ pid, started, boot }`:
- `started` comes from `ps -o lstart=` (reuse the `host-detached.ts` parsing).
- `boot` comes from `sysctl -n kern.boottime` on macOS and `/proc/sys/kernel/random/boot_id` on Linux.

`authorize` reads it for the helper's PID before `records.reserve` commits, and stores it with the intent as `nativeProcess`. `processes` accepts an optional expected identity per PID. A live PID whose `started` or `boot` differs counts as exited. A PID with the same identity is running, and so is a PID whose identity is missing or cannot be read, which fails closed. Records without `nativeProcess` keep the plain liveness probe. No other compatibility path is added.

## Decision 3: tests

- A loop-level variant of the existing Archive clearance test: the gate runs 36 hours later on the fake clock, refreshes, reserves exactly one intent with the new destination, and invokes once.
- Refusal when any assessed input differs.
- A host-level test that a refreshed `prepareIntent` matches every field except destination and ID.
- An intent recorded, then the date moved forward: status, observe and archive information keep the original destination, with zero gate or prepare calls.
- Host process identity: a different start time means exited, a different boot identity means exited, the same identity means running, and an unreadable identity means running. Identity is captured before the reservation commits.
