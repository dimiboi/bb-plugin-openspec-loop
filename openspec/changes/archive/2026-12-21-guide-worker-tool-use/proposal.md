# Proposal

## Why

Two Apply workers using inherited auto mode waited for native approval on shell calls that combined file creation and execution. One worker created a file with its native edit tool under the same policy. The exact approval trigger remains unknown.

## What Changes

- Guide Apply and Repair toward native tools for authorized edits and separate foreground checks using existing helpers.
- Describe how operators find and resolve an approval in the original worker. BB owns that interaction and applies its inherited policy.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` governs worker tool guidance and describes native permission interactions.

## Impact

Shared worker prompt, workflow tests, operator guide and canonical specification.
