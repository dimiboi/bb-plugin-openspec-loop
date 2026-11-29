# Proposal

## Why

At commit `44b9877`, a clean verdict can carry unresolved findings, and a clean Verify can advance with whitespace as its only check. Closeout can also report success after the active directory reappears or after the verified change's staged plan changes in a separate Git store.

## What Changes

- Validate Review and Verify results both when the checker submits them and when the coordinator consumes a saved result. Let the checker correct an invalid verdict.
- Bind Verify to the named change's staged entries in its planning store. Enforce that evidence before Sync, during delayed Sync and Archive commands, and after the move. Allow independently claimed siblings to stage their own artifacts.
- Reconfirm the original move after final validation for every supported receipt version. If the active path reappears or the recorded archive fails confirmation, keep the archive path and claims and report what prevented completion.
- Add regression coverage for restart, delayed execution, final-validation races and successful delivery, including existing recovery paths for older receipts.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` tightens the conditions for accepting checker clearance and completing a verified archive.

## Impact

The change affects coordinator result handling and finalization, host and packaged worker evidence checks, and recovery of saved Verify and Sync receipts. The existing worker result API and owner-facing reconciliation flow can carry the required corrections and discrepancies.
