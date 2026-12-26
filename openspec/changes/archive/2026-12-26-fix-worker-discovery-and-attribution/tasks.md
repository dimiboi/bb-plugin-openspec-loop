# Tasks

## 1. Worker inventory and settlement

- [x] 1.1 Extend the lifecycle harness with one hidden earlier worker tied by valid metadata to the handoff's stock execution. Leave the worker out of attached child and grant records. Keep stock call retries at zero and the worker's retry unresolved. Exercise close with the worker live, archived, and switching in either direction. Capture the original live read's empty tail before switching, with the switch taking effect before the archived read. On the original code, verify that stable states block on the retry, archived-to-live closes prematurely, and live-to-archived reports duplicate membership. Use the same switch after capturing the mixed inventory's empty tail. Expect the same worker's retry blocker in all four cases, the durable claim after reload, and refusal of a conflicting start. Adapt the retirement test to overlap two advances of an accepted Review and expect one Apply dispatch and the same claim.
- [x] 1.2 Run the disposable packaged BB 0.52.0 probe in the design. Compare inclusive SDK results to independently known mixed membership and excluded controls. Verify the 199, 200 and 201 limits, nonzero offsets and empty tail, and the witness at the known total plus one with and without the extra eligible worker. Observe sparse metadata on the packaged interface. Record the version and results and verify that the disposable services have stopped.
- [x] 1.3 Use one hidden-inclusive project inventory with an omitted `archived` argument and explicit limits. Re-run the lifecycle cases and check that incomplete pagination, a conflicting membership witness or an unsupported version holds the claim. Verify that known-worker witnesses and history-free settlement still block where their evidence is missing or unsettled. Update the settlement explanation in `docs/concepts.md` and run the pinned documentation test.

## 2. Replacement clearance

- [x] 2.1 Extend the lifecycle replacement test with an earlier same-run worker that stays listed at zero reported stock call retries. Keep its ID in the metadata request and omit only its row from the `replacementGate` response to that request. Return complete metadata for subsequent predecessor settlement requests. Verify that this setup saves an unauthorized grant on the original gate. Omitting the row from every batch exercises the original predecessor settlement refusal and yields zero new grants. Keep the existing case with an attributed earlier worker. For the fix, assert a saved begin refusal identifying the implicated worker, the durable claim, and no new clearance or grant.
- [x] 2.2 Match stock metadata to the listed workers before clearance and refuse unresolved relevant attribution. Verify the omission, positive same-run attribution, and conflicting evidence cases. For the clean case, keep the settled predecessor worker listed with complete attribution. Also list a worker with a verified distinct lifecycle owner and no contradictory stock link, and omit that worker's metadata row. Verify exactly one new saved Apply grant for the run, attempt, call and worker. Update `docs/reference/phases.md` to explain the refusal and run the pinned lifecycle and documentation tests.

## 3. Final verification

- [x] 3.1 Run strict OpenSpec validation and the hosted verification checklist for the final candidate. Record the focused regression results, the packaged probe result, and the repository checks for review.

## Workflow follow-up

- Follow the repository's draft PR process. Record independent review of the final candidate and passing required checks in the PR, then record the ready PR link and check results in the delivery tracker.
- Record human approval and manual merge in the tracker. After merge, fast-forward the clean local `main` and record that it matches remote `main` and that the post-merge checks passed.
- Carry the claim and clearance safety regressions forward when replacing the stock execution path. Retire stock-specific test assumptions when their execution path is removed.
