# Proposal

## Why

The expired-history fallback was meant for targeted owner inspection only. In practice the shared `status` function opts every caller in. An untargeted status, a start or start replay, `resume` of an intent handoff, the background pass for an owner-stopped handoff, an `advance` that falls back to status, and the status that follows `resolve` can all confirm and release a protected archive on partial proof after its run expired from Workflows. `resolve` also checks settlement before it re-observes disk but commits afterwards. A parent deleted, or a worker or process started, between those steps can still lead to a recorded resolution.

## What Changes

- **Targeted inspection only.** The history-free proof for the missing part of an expired chain is used only by two entry points: an owner `status` that names the handoff ID, and the exact inspected owner `resolve`. Every other path, untargeted status included, defaults to deny. An unknown run keeps both holds and reports the blocker naming the expired run. Full-history confirmation and release work as before on every path.
- **Resolve rechecks before commit.** After the matching re-observation and immediately before recording a resolution, `resolve` reruns settlement and confirms the owner is still live. A deleted owner, or a live worker, terminal or native or detached process found there, keeps both holds and records nothing.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Interrupted native archive, scenario "History expires with a protected archive", names the two opt-in entry points, states default-deny for all other paths, and requires the settlement and live-owner recheck after re-observation.

## Impact

- `src/loop.ts`: `status`, `reconcileIntent` callers, `resolve`, and the targeted status entry used by `src/cli.ts`.
- `src/cli.ts`: the status command passes the targeted-inspection opt-in only when an ID is named.
- `tests/workflow.test.ts`.
- `docs/guides/close-out.md` and `docs/reference/status.md` where they describe expired-history inspection.
