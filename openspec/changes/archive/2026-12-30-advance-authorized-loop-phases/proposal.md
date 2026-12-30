# Let Loop advance an authorized delivery

## Why

Today a clean delivery wakes the parent after Review, Apply and Verify just to call `advance` on each exact completion. For a full delivery the owner has already requested, Loop can use the same fixed rules and checks to launch those successors and involve the parent when judgment, recovery or closeout is needed.

## What Changes

- Let the owning parent grant continuation once with `start --continue-phases` for one complete delivery. Keep explicit parent advance as the default without the grant.
- Let a fresh, verified completion request one settled transition, including a bounded checker correction and its independent recheck. Keep one phase per run and one dispatch claim per attempt.
- Hand exceptions and uncertain launches back to the parent. Keep inspection passive, require explicit recovery and leave native archive authority, final reconciliation and checkout release under their existing gates.
- Show the source of each transition and any hold in the existing delivery view. Suppress routine notices only for proven delegated transitions.
- Verify both modes on packaged BB, including concurrent Stop, missed events, repairs, decisions and restart. Scripted checks establish transport and recovery only. Human testing is optional after merge.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` governs admission, limited successor authority, execution, notices, recovery and delivery history.
- `bb-test-trials` governs independent evidence of delegated and parent-driven transitions, interruption, rendering, decision handling and final disposition.

## Impact

Changes affect the parent CLI and skill, handoff and execution records, BB event handling, the coordinator, delivery views, operator documentation and contributor trials. No new service, provider, global setting, recurring job or migration is required.
