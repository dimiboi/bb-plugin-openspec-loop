# Proposal

## Why

Controlled coordinator probes showed that an earlier worker can disappear from settlement when it moves between separate live and archived reads, and that sparse worker metadata can let a replacement obtain Apply clearance. Both defects affect Loop's ability to account for earlier work before granting authority or releasing a checkout.

## What Changes

- Discover live and archived Workflows workers together in a project inventory that includes hidden workers. Keep the existing coverage and settlement checks so unresolved retries still block close through either archive transition.
- Match metadata to listed workers before clearance. Refuse an attributable replacement or uncertain attribution of a relevant worker, including when Workflows reports zero retries. Preserve ordinary Apply clearance when evidence accounts for the live worker and its predecessors.
- Reproduce both failures in the lifecycle harness and qualify mixed membership and effective request limits on packaged BB 0.52.0. With complete evidence, two overlapping advances of an accepted Review dispatch one Apply even when the Review worker retires during discovery.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` covers complete mixed worker discovery, replacement attribution before clearance, and continuation after a settled worker retires.

## Impact

The coordinator, lifecycle harness, and operator documentation for settlement and phase clearance are affected. A disposable packaged BB probe supplies evidence for the SDK contract.
