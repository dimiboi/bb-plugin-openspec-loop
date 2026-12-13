# Proposal

## Why

Apply can successfully record a revision request with Loop and then lose its final response to stock Workflows. The current workflow routes on the response, so a settled worker can leave an approved handoff waiting indefinitely.

## What Changes

- Let the owning parent advance an accepted automatic revision on a BB completion notice. Loop verifies settlement and reserves at most one successor for that completed run.
- Run each subsequent revision phase in its own stock workflow. Keep scope review independent, carry forward accepted evidence and outstanding checks, and retain the existing limits on automatic revisions.
- Give a single-phase worker a compact acknowledgement of its committed verdict to forward to stock. The parent verifies the acknowledgement against the saved acceptance, including the complete checks and evidence.
- Use the existing owner decision when Review finds a change to an acceptance criterion. One answer lets the parent continue delivery.
- Exercise lost responses and repeated notices against the packaged plugin in a disposable BB instance, with a bounded local Codex trial of the parent handoff.

## Capabilities

### Modified Capabilities

- `openspec-change-loop` gains recovery for an accepted Apply revision on stock completion and replay.

## Impact

Affects the parent skill, Loop's CLI, durable handoff records, stock workflow routing, operator guides and contributor trials. Existing stored handoffs and their available inspection and recovery commands remain usable.
