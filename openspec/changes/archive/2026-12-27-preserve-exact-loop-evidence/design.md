# Design

## Context

Loop already checks fresh proof against durable attempt facts. The dispatch decoder can omit a positive conflict when it cannot reconstruct a complete lifecycle. Recovery and reporting also have paths that can use history belonging to a different attempt or command.

## Goals / Non-Goals

Keep the seven corrections at the existing decision and projection owners. Use the existing transaction and settlement boundaries. Keep the trial changes in evidence assessment.

## Decisions

- **Merge one structured partial dispatch observation per attempt.** Use the same merge rule for every observer. Preserve compatible facts and keep positive contradictions across stale or empty reads and reload, even when the original request is missing. Status can record facts. Every path that commits clearance, result acceptance, Archive authorization or owner or panel Stop checks the same dispatch eligibility rule against fresh action proof and the latest durable observation at commit, along with its existing prerequisites. A queued proof still requires the exact queue target. Historical settlement accounts for the complete execution separately.
- **Use the exact attempt for recovery and status.** Select the interrupted Revise's direct accepted Review predecessor and its full input fingerprint. Retain the existing interruption history. Save late permission evidence on the affected attempt when advance observes it, with its typed projection and exact owner diagnostic. Derive the closeout reason from the current hold, adoption and clearance facts without conferring authority from the card.
- **Correlate trial evidence before classifying.** Use the latest attributable command outcome for current settlement and keep older observations. Require a unique terminal outcome for provider attribution. Pair command start and end by item and parent turn before comparing dispatch time. Contradictions and missing proof stay unknown where attribution is required.

## Risks / Trade-offs

Sparse history can prove a conflict while leaving settlement uncertain. Keep live eligibility separate from later settlement. BB Stop remains thread-wide after dispatch. Exercise both supported and refused actions through the existing offline fixtures.
