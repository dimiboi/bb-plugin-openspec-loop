# Design

## Context

Live event checks can distinguish the exact original dispatch from competing activity. Inspection can save the original dispatch identity without saving the contradiction that made the turn ineligible. A later commit can then see a matching identity even though the last clean read is stale. Comparing a whole snapshot also makes compatible request or start evidence look like a changed target.

## Goals / Non-Goals

Use the existing SQLite transaction boundary to order observed facts and local decisions for the exact attempt. Keep the scope to live worker authority and cancellation claims. Historical execution coverage, settlement, parent advancement and Archive disk reconciliation retain their own proofs.

## Decisions

- **Give each transition one owner.** Route every caller that can commit the same transition through one decision point. Pass the fresh proof into that decision and check its named dependencies against the latest durable attempt inside the existing transaction. A whole-record equality check couples decisions to unrelated writes. An identity-only check misses facts that disqualify an otherwise matching target.
- **Preserve authority-relevant observations.** Record positive evidence of competing activity alongside exact dispatch facts. Merge compatible progress from request to accepted start and preserve recorded contradictions when an older read arrives. Unavailable or partial reads supply no live proof. Keep projections and notice or cleanup bookkeeping outside the authority decision unless a fact actually changes a prerequisite.
- **Check the target proven for this cancellation.** A fresh active proof can agree with saved request-only or matching active facts. A queued proof requires the original queue entry and no dispatch activity. An observed transition from that queue to active invalidates the queued proof. Keep owner Stop recording independent of whether the exact cancellation claim can be made.

## Risks / Trade-offs

- BB Stop acts on a thread. Loop can validate and claim locally before dispatch. BB activity can still change across the call boundary. Keep the response tied to the exact claim and require independent settlement evidence.
- A live disqualifier can coexist with complete historical retry lineage. Keep live eligibility and historical coverage distinct so later settlement can still account for every turn.
