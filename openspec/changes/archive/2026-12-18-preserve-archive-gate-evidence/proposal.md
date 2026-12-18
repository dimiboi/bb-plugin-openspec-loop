# Proposal

## Why

Two archive holds lose information across a laptop sleep or a restart:
- A clean Verify fixes the archive destination to that day's date. If the Archive assignment reaches its final gate on a later date, `checkGate` throws "Archive gates changed before invocation". Nothing refreshes the assessment, so a valid delivery fails at Archive and needs a fresh Verify.
- Loop records only the bare process ID of the native archive helper and probes it with `kill(pid, 0)`. After a restart, another process can reuse that ID, and the hold then never clears.

## What Changes

- **Date refresh.** Before any intent or invocation, a changed date refreshes the dated assessment only by repeating the native assessment with the same verified inputs. Every input except the destination and assessment ID must be identical: baseline, expected result, invocation, workspace, time zone, verification evidence, plan and main-spec digests, and planning root. Loop then repeats the final gate and reserves at most one intent. Any difference refuses with zero intents and invocations.
- **No retarget.** After an intent is recorded, a date change keeps the original destination for status, observation and archive information, with no gate or assessment call.
- **Process identity.** At authorization, Loop records the helper's process start time and host boot identity where available. A later process check treats a different start time or boot identity for the same process ID as exited. The same identity, or a missing or unreadable one, stays running.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Interrupted native archive gains "Sleep changed the archive date" and "A recorded native process ID is reused".

## Impact

- `src/loop.ts`: Archive `authorize` and the native process check.
- `src/native-closeout.ts`: the refreshed assessment comparison.
- `host.ts`, `src/host-contract.ts` and `src/host-detached.ts`: process identity reads.
- `src/handoffs.ts`: the recorded native process identity.
- `skills/openspec-loop/archive.mjs`, only if the helper must report its identity.
- Tests in `tests/native-closeout.test.ts`, `tests/workflow.test.ts` and `tests/host-detached.test.ts`.
- `docs/reference/status.md` and the archive section of `docs/guides/close-out.md`.
