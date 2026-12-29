# Proposal

## Why

A live trial observed an idle parent resume, advance the exact Review run and dispatch Apply once. The verdict stayed inconclusive because Loop discarded the BB send receipt that could link each completion to the input the parent accepted.

## What Changes

- Retain the parent thread event sequence returned by BB with the completed attempt’s notice when available.
- Match that receipt to the original request and its acceptance in live trials. Distinguish a new turn after idle from input delivered to an active turn.
- Verify that the stock probe’s exact Review advance and Apply dispatch occurred on the turn awakened by Review. Account for the Apply notice separately when counting interventions.
- Keep missing or ambiguous links unknown. Preserve independent evidence of parent actions, human inputs and approvals.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` retains the optional completion send receipt as evidence without changing delivery authority.
- `bb-test-trials` uses that evidence to attribute accepted notices, assess idle wake-up and count interventions.

## Impact

The change affects the Loop execution record and status output, the stock live probe, the native revision and brief-delivery trials, their tests and the contributor and status guides. It uses the existing BB SDK. Parent instructions, worker prompts, operator settings and phase transitions stay unchanged.
