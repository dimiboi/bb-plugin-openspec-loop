# Proposal

## Why

The opt-in completion probe stops before launching its parent. It sends Review and Apply together, but the preferences handler accepts one phase or all five. The unpaid driver test stubs that call and misses the rejection.

## What Changes

- Configure the disposable project's Review and Apply workers separately before launching the parent.
- Stop at the first failed save and preserve the existing sanitized failure report and teardown.
- Exercise the probe's requests against the real preferences handler without provider access. Cover successful launch and both failure positions in the unpaid driver.
- Explain how to distinguish a setup failure from a wake observation.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `bb-test-trials` — Specify the preference setup and launch conditions for the opt-in live completion probe.

## Impact

The change affects the contributor probe, its offline tests and the trial guide. The plugin API, delivery behavior, provider selections, assignment, observation limits and verdict rules stay unchanged. No live experiment is required.
