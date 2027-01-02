# Proposal

## Why

The current Loop view makes a returning person piece together progress from a current-attempt card, outcome badges and a separate attempt history. The Workflows-style preview gives Loop a simpler way to show the whole delivery, what changed along the way and who needs to act.

## What Changes

- Give chat and the right panel the same compact delivery view with a segmented Review / Apply / Verify / Archive strip and collapsible phase headings. Show the full path from the start, with short agent rows and muted plans.
- Keep revision, repair and fresh independent checks in those four headings. Preserve attempt order and outcomes, show which checks need to run again, and distinguish a failed launch from a worker failure.
- Keep open deliveries reachable above the composer. Show when the person needs to respond, when the parent needs to act and how the delivery actually closed.
- Open verified worker threads from their rows. Remove the duplicate attempt ledger, diagnostic controls, Draft and Copy inspection requests and their boilerplate. Keep exact attempt evidence available to the owning parent through the CLI.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` — Present progress and historical work in one four-phase delivery view and simplify composer access.

- `bb-test-trials` — Verify phase rows and worker navigation against independent execution evidence in the packaged browser trials.

## Impact

The Loop app, its saved-record UI projection and contract, the progress guide, and focused and packaged rendering checks are affected. The change is confined to progress presentation and navigation. Delivery authority, phase and worker protocols, decision handling, Stop eligibility, settlement, protections and startup recovery retain their existing contracts.
