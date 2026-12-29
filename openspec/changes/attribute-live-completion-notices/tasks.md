# Tasks

## 1. Preserve the notice receipt

- [ ] 1.1 Reproduce the discarded sequence in `tests/phase-execution.test.ts`, then save it on the completed attempt for sent replies with a sequence. Document the optional status field in `docs/reference/status.md`. Verify the ordinary status projection, queued and null replies, and lost replies with one send and no invented sequence.
- [ ] 1.2 Extend the existing concurrent advance test. Verify that a delayed reply stays on Review and the saved Apply successor and single dispatch survive both tested timings.

## 2. Attribute live inputs and wake-up

- [ ] 2.1 Add failing positive controls for the stock, revision and brief-delivery assessors. Share the structured request and acceptance checks and use the matched IDs for intervention counting. Verify missing, mismatched, retried, reused or ambiguous requests cannot exempt an input and that message wording has no effect.
- [ ] 2.2 Require Review to wake a new parent turn and the exact advance to succeed on that turn after acceptance. End normal observation when the turn that accepted the matched Apply notice ends. Preserve the deadline, excess-work limits and intervention checks. Test both paths through the unpaid stock driver, with Apply steering turn two or starting turn three. Each must pass with one Apply dispatch and zero interventions. Verify that steering Review, advancing early or on another turn, a failed advance or missing Apply attribution prevents a pass. Keep observed actions, approvals and unrelated inputs independently visible.
- [ ] 2.3 Update `docs/contributor-trials.md` with the evidence needed for each verdict. Run `npm run test:harness` and the documentation tests. Check that summaries omit event sequences, private IDs and raw events and that owner decisions and Archive receipts retain their existing checks.

## 3. Verify the packaged integration

- [ ] 3.1 Cross-check the saved send sequences against real parent requests and acceptances in the unpaid packaged greeting. Run the fixture with the candidate package and verify the existing payload checks, four phases, Archive, release and teardown still pass. Record the contributor verification checklist results.

## Workflow follow-up

- On the next authorized native stock probe, record whether each send identifies a unique accepted request, whether Review woke the advancing turn, the intervention count and the official verdict. Keep any missing evidence explicit.
