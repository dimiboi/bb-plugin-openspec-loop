# Design

## Context

Automatic advance checks the current handoff, waits for the workspace snapshot, then calls resume by handoff ID. Resume reads fresh state and can clear a stop that landed during the wait.

## Goals / Non-Goals

Preserve the authority of the original completion across the wait. Keep explicit owner resume and infrastructure recovery unchanged. No new polling, heuristics, retries or policy.

## Decisions

Bind automatic advance to the original predecessor through the existing atomic reservation. An earlier check alone leaves a race. A stop or a competing successor that wins must persist. Only explicit resume can restart stopped work.

## Risks / Trade-offs

Overlapping notices can observe different states. Use deterministic barriers and verify both the saved reservation and the dispatch count, including after replay.
