# Design

## Context

The Python driver builds the requests. The TypeScript preferences handler validates and stores them. A stub that always accepts calls leaves this boundary untested.

## Goals / Non-Goals

Prove the driver can configure the intended worker selections without a provider session. Keep real worker execution, the Review barrier and the evidence required for a positive wake verdict outside the setup control.

## Decisions

- Follow the revision trial's existing pattern of sequential single-phase calls using the shared RPC helper. Saving all five phases would change unrelated selections. Widening the plugin schema would change the contract for every caller.
- Capture the actual driver payloads in the unpaid test. Pass them as JSON to the real preferences handler under pinned Node with isolated storage and a fixture project. This can run in the existing test suite. A second implementation of validation in Python could drift. A live parent would add cost without testing any additional preference rule.
- Use the existing setup error path. On the second failure the first selection may remain until disposal. A compensating write could obscure the original failure and is unnecessary in a disposable project.

## Risks / Trade-offs

- A successful save could hide a wrong scope or selection. Compare the complete requests and read settings back with unrelated preferences already present.
- A launch alone cannot establish continuation. Keep launch order and count separate from the official verdict and retain the existing evidence checks.
