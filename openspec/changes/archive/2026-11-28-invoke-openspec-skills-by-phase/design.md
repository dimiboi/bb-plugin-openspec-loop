# Design

## Context

The coordinator currently sends an initial prompt through `threads.spawn` and a text part with empty mentions through `threads.send`. The same assignment string identifies the attempt in queues and turn history. Preflight checks six skill names and also recognizes provider-native installations. Verify already routes findings to Apply, but both the ordinary Apply completion path and the recovery path that schedules a fresh Verify clear the findings from that assignment.

## Goals / Non-Goals

Make the selected skill observable in the child’s input and preserve enough evidence to reproduce each finding on the next verification round. Keep the existing worker roles, permission boundaries, plan-review rules, round budgets and closeout checks. The change concerns the Loop plugin. The independently installed OpenSpec skills and the paused SlackPeek run are outside the implementation scope.

## Decisions

1. **Use one phase mapping and one assignment builder.** Use the mapping in the spec delta for preflight and for both spawn and send. Review uses the coordinator’s read-only plan assessment. For a bb-listed skill, resolve the skill for the project's actual environment and provider, and build the same structured command mention the composer produces. Bind it to the exact skill token and pass the change as its argument. A slash-prefixed text string alone does not demonstrate skill selection. For an installation discoverable only through its provider, use that provider’s supported explicit skill selection and verify delivery. If the selection cannot be resolved, surface the blocker by name.
2. **Keep the assignment short and preserve coordinator authority.** Put standing worker rules for clearance, result reporting and Stop in the worker configuration. Each assignment identifies its run, attempt, phase, change, checkout, store and relevant evidence. Include phase-specific boundaries where a standalone skill would otherwise perform a different action. Propose still records creation before further writes. Sync still writes only each authorized delta through its granted command. Archive still uses the single claimed launch after verified Sync. A worker completes one assignment and returns its result to the coordinator.
3. **Use the existing findings record for repair work.** Preserve outstanding findings across Apply completion, reload and re-verification of a changed checkout. Send the latest findings with their location, expected behavior and evidence. A worker can fulfill the Apply skill's task-progress check and then address these findings even when its tracked task count is already complete. It reports regression evidence through its result. The original verifier checks each finding and the full revised implementation. A new findings verdict supplies the next round's list. A clean verdict clears the list for Sync. Keep plan-drift detection intact: ignoring arbitrary prose in `tasks.md` could hide a changed acceptance criterion.
4. **Preserve attempt identity on replay.** Record the assignment used for dispatch, including the skill selection for new attempts. Use that record when matching queued or retried work after reload. Accept the original representation for attempts already issued by an older version. Rebuilding old assignments from the current catalog could change their identity or dispatch a duplicate writer.

## Risks / Trade-offs

- Provider catalogs can contain a command and a skill with the same name. Match the skill in the pinned provider context and test the delivered input on a new and reused thread.
- The feedback loop can stall if repairs repeatedly fail. Carry outstanding findings into the existing no-progress and round-limit reports so the owner can see what remains.
- Applying generic Sync or Archive skill instructions directly could repeat a write. Exercise these assignments with a partially synced change and an already confirmed move.

## Migration Plan

Use backward-compatible reads for saved attempts and keep old queued work identifiable until it settles. Exercise reload with both assignment formats before release. For rollback, let newly issued work settle before restoring the prior plugin so its reconciliation logic can recognize the remaining attempts.
