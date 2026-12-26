# Proposal

## Why

The Linux detached-process scanner silently drops errors from individual file-descriptor reads. An unreadable descriptor can be the only link between a live process and the checkout, so that gap can let settlement proceed without sufficient evidence. Hosted stock runs also surfaced working-directory permission failures that held the checkout.

## What Changes

- Treat denied and unexplained reads of a candidate's working directory, descriptor directory or individual descriptor as coverage blockers.
- Distinguish a descriptor that closed during the scan from a candidate that exited and from missing process-wide evidence.
- Identify the failed Linux observation with a bounded diagnostic in the existing clearance, settlement and close reporting paths.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` defines how Linux detached-process coverage classifies missing evidence and reports a blocker.

## Impact

The change affects the Linux host scanner, its tests and the operator guide for checkout closeout. The hosted stock cases exercise the existing reporting and settlement paths.
