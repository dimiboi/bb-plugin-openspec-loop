# Tasks

## 1. Configure the opt-in completion probe

- [x] 1.1 Extend the unpaid driver test in `tests/test_bb_live_probe.py` to capture ordered preference requests and launch events. Show the test fails on the original grouped request. Exercise that request against the real handler and verify rejection with zero writes. Keep this control in existing credential-free checks without duplicating the schema in Python.
- [x] 1.2 In `tests/bb_live_probe.py`, use the existing RPC helper to save Review then Apply individually. Check the disposable project ID and complete `CHILD` selection on each request. Feed the driver's actual requests to the real handler and read back both selections with unrelated phases and global settings unchanged. Assert one simulated parent spawn after both successes. Preserve the parent selection, disabled provider retry, assignment, barrier, deadline, Apply stop and assessor.
- [x] 1.3 Inject failure at each save in turn. Verify exactly the first call or both calls in order, zero parent spawns, no retries, compensation or fallback, sanitized inconclusive `configure-loop` evidence and ordinary disposable cleanup. Keep the authentication and unavailable-model tests passing.
- [x] 1.4 Update `docs/contributor-trials.md` to explain the two project saves and how a setup failure leaves wake-up untested. Check the guide against both failure reports and run the documentation tests.

## 2. Check the repair across the trial harness

- [x] 2.1 Run `sh tests/pinned-node.sh python3 -m unittest discover -s tests -p 'test_bb_live_probe.py'`, the real handler control, `sh tests/pinned-node.sh npm run test:harness` and `openspec validate repair-live-probe-phase-setup --strict`. Verify green results without live trials, provider access or surviving test processes. Report the initial failure and final results in the phase outcome.

## Workflow follow-up

- After independent verification, archive once and confirm the canonical trial scenarios and archived artifacts.
