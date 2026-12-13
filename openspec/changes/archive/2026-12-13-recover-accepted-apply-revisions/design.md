# Design

## Context

Loop saves the accepted result and revision decision while the worker is still running. Stock Workflows learns about that decision through the worker's final response. A lost response can produce a failed Apply call and a stock retry even though the handoff contains the authoritative revision. Stock already delivers a completion notice to the originating parent after the run ends.

## Goals / Non-Goals

Recover that accepted decision from the owning parent, preserve the permission and evidence boundary between writers, and allow exactly one successor per completed run. Brief-only intake is a separate change.

## Decisions

1. **Use the completed run ID as the replay key.** The parent calls `bb openspec-loop advance <completed-stock-run-id>`. Loop verifies the owner, pinned workspace, attempt, workflow source and predecessor, uses the saved result when routing, and lets only the reservation winner submit. Replays inspect the existing reservation or its outcome. An unacknowledged submission needs an exact stock binding before it can advance again.
2. **Change the transport at the revision boundary.** Keep normal clean delivery on the established workflow. Once an automatic Apply revision is accepted, return to the parent for advancement. Give each subsequent revision phase one stock run and advance on its completion notice. Carry owner answers, the revision, outstanding Review and Verify findings and the evidence required for native archive across runs. Keep worker retry and review limits bounded across phase boundaries.
3. **Prove writer settlement before the next phase.** Reuse the stock ancestry and workspace settlement checks, including any stock retry after response loss. A retry of an already accepted result cannot write again. Pending settlement can be checked again against the same completed run. A missing or ambiguous observation after bounded waiting retains the claim and results in one concrete blocker report. A cancelled or owner-stopped attempt requires the established owner recovery path.
4. **Escalate at the existing scope decision.** Review compares the revision to the approved plan. A beyond-scope result records one owner decision. The parent records the answer and continues through Revise and independent Review before implementation. Repeated notices cannot manufacture another question, owner answer or launch.
5. **Keep existing records usable.** Distinguish handoffs that support the new transport from older records. Preserve exact stock source and arguments when inspecting historical attempts, including while rolling out a newer plugin. Use the existing native archive authorization and final settlement proof for closeout.
6. **Acknowledge an accepted verdict once.** A native Verify worker submitted a clean verdict with seven checks to Loop, then submitted a rewritten summary with six checks to stock. The coordinator correctly held the checkout. For new single-phase Review, Revise, Apply and Verify submissions, Loop returns a compact acknowledgement after committing the complete verdict. Tie it to the handoff, run, attempt, call, worker, phase and accepted result. Put its retry decision in the same opaque value so the worker forwards one required field. When a worker omits a field while confirming that it opened a skill, tell it which field to supply and retry in the same call before starting work. Use the saved verdict for routing and final checks. A full stock verdict still has to satisfy canonical equivalence. Archive observation keeps its existing protocol.

## Risks / Trade-offs

A stock run per revision phase costs one parent wake-up. Delayed or missing stock history can postpone recovery. Confirm behavior through genuine completion delivery in the disposable BB instance, deterministic response loss and replay, and a bounded trial with the signed-in local Codex parent. Measure intervention count across parent and workers. A simulated owner answer in the scope test is a recorded scenario input.
