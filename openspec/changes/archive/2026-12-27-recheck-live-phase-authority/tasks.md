# Tasks

## 1. Live phase authority and Stop

- [x] 1.1 Under **Current evidence governs live phase actions and Stop**, save and merge authority-relevant dispatch observations and apply each worker action's dependencies at commit. Use deterministic races with reloaded status before commit to prove a competing start or same-turn second input prevents a grant, new acceptance and Archive intent. Verify a stale observer cannot erase the conflict, request-only evidence cannot authorize, and ordinary or compatibly observed live work succeeds. Retain the settled retry-lineage control.
- [x] 1.2 Apply the same current-evidence rule when claiming Stop. Check zero BB calls for competing activity, missing proof and a queued target that becomes active. Check one call for the unchanged exact queue or original live turn with matching request-only or full concurrent observations, including the no-overlap path. Verify owner stop persistence, scoped panel cancellation and the exact claim's response handling.
- [x] 1.3 Document transition ownership, the concurrency review controls and the BB Stop boundary in the design principles, contributor instructions and status reference. Check the guidance against the delta scenarios.

## 2. Final candidate verification

- [x] 2.1 Verify the focused controls on pinned Node and review the final diff against the scenario outcomes, including bookkeeping overlap and preservation of independent settlement and disk proof. Run strict OpenSpec validation on the final candidate and record the results.

## Workflow follow-up

- Archive after independent verification. Use the existing draft PR and repository verification process when publication is authorized.
