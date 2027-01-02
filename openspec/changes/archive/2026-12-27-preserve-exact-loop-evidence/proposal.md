# Proposal

## Why

A stale action can still gain authority after status observes contradictory dispatch evidence. Recovery, progress and trial reports also select the wrong evidence when attempts, parent commands or BB events overlap.

## What Changes

- Preserve positive conflicts from partial dispatch observations. Check fresh proof against the latest durable observation when committing clearance, result acceptance, Archive authorization or owner or panel Stop.
- Use the exact predecessor of each interrupted Revise. Retain late native permission evidence on its attempt and distinguish a saved adoption from an unanswered baseline hold.
- Attribute trial outcomes to the latest exact parent command, the unique terminal turn and the paired command interval.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` covers dispatch authority, interrupted recovery and status projections.
- `bb-test-trials` covers exact command, completion and provider attribution.

## Impact

The repair covers the existing transition owners, saved status views and offline trial assessors. Existing SQLite transactions, settlement proof and BB Stop semantics continue to apply. Scope excludes new retries, a wider event audit and changes to trial execution.
