# Proposal

## Why

An open handoff keeps its checkout claim until close proves settlement from stock run history, and only the owning parent may close it. Stock Workflows deletes a finished run after its retention period, and BB deletes a thread's workers when the thread is deleted. After either event, no close or resume can ever pass again, and the only way to free the checkout is to edit Loop's database by hand. An active brief preparation has the same problem: only its owner may release it, so a deleted preparing parent leaves the change claimed forever. Loop also cannot see a write-capable process that a worker detached from its shell, because the settlement proof checks only the process IDs that workers reported.

## What Changes

- A start or preparation that is refused by another open handoff's claim first checks whether that blocker is stale. A blocker is stale when Workflows reports its bound run, or any run in its resume chain, as an unknown run in the handoff's project, or when its owning parent thread has been deleted. For a stale blocker, Loop runs a settlement proof that does not need the history of expired runs or a live owner, and still applies the history-based checks to every run it reaches before the first unknown run. If the proof passes, Loop closes the blocker with a distinct `stale-released` disposition and the start continues. If it fails, the start is refused with the specific blocker, as today.
- A start or preparation that is refused by another parent's active preparation releases that preparation when its owning parent thread has been deleted and no detached process is working in the checkout or change directory. Plan files are kept. A preparation whose owner is live or archived is never released this way.
- The history-free proof lists every Workflows worker whose lifecycle owner is the blocker's owner, including archived workers, and counts a deleted worker as finished. Each listed worker must be idle, or have ended its turn in error, with no queued work, pending interaction or background task, and every terminal on those workers must have exited. Recorded processes must be gone, and no detached process may be working in the checkout. A blocker with an archive intent or a spec-root hold is never released this way; the start points the caller to archive inspection.
- An owning parent's `close` uses the same proof when Workflows reports a run in the handoff's chain as unknown, so a live owner can release a handoff whose run expired.
- An archived owner is not stale. The start conflict tells the caller to unarchive that parent and close the handoff there.
- The shared settlement proof also flags a detached process: one whose parent is the init process, that started after the handoff was reserved, and whose working directory or an open file is inside the checkout. Stopping that process is the only way to release the claim. This applies to ordinary close, confirmed archive release and inspected resolution as well.
- Worker discovery requests archived workers and proves the inventory complete by reading until an empty page, instead of trusting a short page on any supported BB release.
- The new handoff that a start creates records each stale release as an automatic step, with the released handoff and its reason.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: adds requirements for releasing stale claims at start, releasing stale preparations, the history-free settlement proof, the per-run scope of history-based settlement coverage, detached-process detection in settlement and the `stale-released` disposition; changes owner closure so a run that Workflows reports as unknown no longer blocks close forever when the history-free proof passes. Worker discovery already requires archived workers to be covered; this change makes the implementation meet that.

## Impact

- **Code:** `src/handoffs.ts` (typed claim conflict, stale release transaction, `stale-released` closure), `src/loop.ts` (start retry, history-free proof, close fallback, worker listing, detached-process check, status reporting), `src/stock.ts` (exact unknown-run detection), `host.ts` and `src/host-contract.ts` (detached-process scan on the pinned host).
- **Docs:** `docs/guides/start.md`, `docs/guides/close-out.md`, `docs/reference/status.md`, `skills/openspec-loop/SKILL.md`.
- **Tests:** coordinator regressions in `tests/workflow.test.ts` with its harness; a stock integration case for a deleted owner thread if the packaged cases can create one.
- **Data:** no migration. Released handoffs follow the existing 30-day retention of closed handoffs, and released preparations the existing retention of released preparations.
