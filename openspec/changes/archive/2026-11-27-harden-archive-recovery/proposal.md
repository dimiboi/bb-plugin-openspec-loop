# Proposal

## Why

An Archive worker can move a verified change under a different calendar date from the one its workspace host checked. A run upgraded from the original release after the move can also confirm the archive yet repeatedly ask for fresh verification because that release saved version 3 evidence. Fresh verification cannot restore the historical facts needed to deliver an already-moved run.

## What Changes

- Use the workspace host's calendar for Sync and Archive, including when a native BB approval delays launch. Keep the validated store mapping fixed through the write and preserve normal validation, collision handling, and worker permissions.
- Use native BB clearance for each Archive launch and bind the launcher to the exact scratch and permit prepared for that claim. Keep both write claims until launch and child activity are accounted for and the old launcher is unusable. Use host observations or verified command results to confirm the move. Preserve recovery at the saved destination for older v5 and v6 runs. After a proven non-launch or pre-move refusal, allow fresh clearance only when the correction restores the original approved evidence. Keep uncertain outcomes and changed inputs pending.
- Recheck a moved version 3 run against its original Verify and Sync records, including the resulting file modes and any historical Git facts the records can establish. Make missing proof visible after reload and support read-only evidence submission where a verifiable source exists.

## Capabilities

### New Capabilities

- `openspec-change-loop` receives two additional requirements for Archive invocation and post-move delivery. The active `automate-openspec-change-loop` change introduces this capability. Its main spec has yet to be published, so this delta uses the same path and adds distinct requirement names.

### Modified Capabilities

## Impact

Affects worker instructions and the Archive clearance response, host evidence and destination checks, coordinator recovery, and operator guidance in the README and bundled skill. Version 3 recovery applies after a confirmed move. Both repairs preserve the existing owner decision and completion report flows, including delivery from proven version 5 and current records.
