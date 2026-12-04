# Proposal

## Why

An interrupted Verify can send the owner back through Review and Apply even when Loop has accepted the exact implementation that still needs independent verification. Archived change 5 demonstrated on packaged BB 0.51.0 that stock can prove a failed Verify worker settled and that the handoff can later archive and release its checkout.

## What Changes

- Let an owner-authorized resume start a fresh independent Verify when the failed live Verify had no accepted verdict, prior work is settled, and the exact accepted Apply evidence, full checkout snapshot, pinned identity, and owner answers match at resume and first Verify clearance.
- Route ordinary resume through the existing Review and Apply path when the checkpoint does not qualify after settlement. Keep explicit `--verify-only` strict and report any mismatch.
- Let the owner explicitly record a risk acceptance for one exactly identified interrupted local command with no recorded exit on an archived failed Verify worker. Preserve the existing incident decision, retain the original stock failure and missing exit, and keep every other settlement check.
- Preserve accepted findings, including any returned by the new Verify, and retain the whole stock ancestry. Require a fresh accepted clean independent Verify before native Archive and the regular archive confirmation and release checks.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` covers direct Verify recovery from accepted Apply evidence and the narrowly scoped owner-recorded missing-exit exception.

## Impact

The change affects the Loop resume CLI, handoff evidence, Verify clearance, stock workflow entry and ancestry validation, and parent-facing status and guidance. The existing packaged fixtures will cover direct Verify, the incident-shaped exception, ordinary fallback, and native closeout on the pinned runtime.
