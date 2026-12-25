# Tasks

## 1. Reproduce the stalled transition

- [x] 1.1 In `tests/lifecycle.test.ts`, pause both concurrent advances after each captured the live worker. Move that worker to archived before either reads the archived list. Assert both refuse the overlap and retain the claim. With stable evidence, status dispatches nothing and one later explicit same-ID advance dispatches exactly once.
- [x] 1.2 Replay the coordinator responses through the real scripted parent and revision wait. Reproduce two finishing responses followed by no Apply acceptance. Pair the inventory conflict and failed process scan with an idle-worker control that reaches Apply once.

## 2. Bound and reconcile scripted completions

- [x] 2.1 Enable the new behavior only in scripted greeting, brief delivery and revision. Publish the shared cutoff before spawn, hold release or owner input. With controlled clocks, test a notice before the next named wait, settlement just before expiry, both limits, missing timing evidence and no deadline reset. Use a hanging CLI stub to verify bounded termination, cleanup and no resend.
- [x] 2.2 In `tests/fixtures/agent.mjs`, collect every initial outcome and emit one final report per notice. Recheck only unambiguous `settling` on the same ID. Test both orders of finishing plus successor, finishing plus pending binding, held archive plus blocker, and command failure plus valid receipt. Cover malformed output and a nonzero exit during the second settlement check.
- [x] 2.3 Check unresolved upstream failures before each wait in `tests/bb_trial.py` and `tests/bb_scripted_revision.py`. Test a Review blocker while waiting for Apply and the same stale blocker after a proven successor. Reject unrelated bindings. Verify blocked runs issue no automatic advance, resume or release.
- [x] 2.4 In both delivery paths require the expected genuine Archive completion and release. Assert a failed process scan after confirmation ends the trial with the checkout held. Separately, use the coordinator case in `tests/native-closeout.test.ts` to prove a later explicit check with stable evidence releases the claim without repeating native archive.
- [x] 2.5 Give each injected duplicate one batch bounded by its own acknowledgement deadline without polling. Test a finishing response while Apply is held, replay during Revise and replay after the delivery cutoff. A missing or expired replay cutoff must issue no calls. Preserve the stock fixture's untagged replay equality check and existing native-control inputs.
- [x] 2.6 Bind scripted owner input to the genuine request, matching parent report and exact current decision. Cover delivered and lost Apply replies, a stale input after a second decision, a recorded answer with refused resume, and later settling with an answer carried into a fresh attempt. Assert exact answer and intervention counts.

## 3. Preserve actionable failure evidence

- [x] 3.1 Name the waits and freeze the first failure before dropping holds. In `tests/test_bb_scripted_revision.py`, cover injected-only, request without acceptance, acceptance without report, report without proven delivery and successor without receipt. Distinguish complete absence from unavailable history. Assert late events stay separate and collection cannot reconcile or release a claim.
- [x] 3.2 Extend the compact report and emit an allowlisted failure summary from the trial command. In `tests/test_bb_trial.py`, check scenario and variant, wait, last phase, stock status, evidence indicators, category and cleanup. Exercise unknown values and a generic settlement blocker without inferring expiry from free text.
- [x] 3.3 Force a failure through the CI trial command. Capture both streams and check the sanitized summary after teardown and the nonzero exit. Combine a malformed trace tail, a secondary cleanup failure and sensitive sentinels. Assert the original failure survives, secondary errors remain distinct and no private data leaks.
- [x] 3.4 Update `docs/contributor-trials.md` with budget sharing, finishing and blocked outcomes, owner controls, confirmed release and safe evidence interpretation. Compare the documented fields with the forced failure and run pinned documentation tests.

## 4. Verify the integrated behavior

- [x] 4.1 Run the deterministic greeting, scripted brief delivery and all three revision variants on the pinned toolchain. Check phase order, genuine notifications, owner decisions, one archive, release and clean teardown. Run the stock `fresh` replay control and verify unrelated fixture consumers retain their existing behavior.
- [x] 4.2 Run the focused Node and Python regressions, the archived-copy documentation check and `openspec validate --all --strict`. Record results and resolve independent review findings on the final candidate.

## 5. Repair gaps found during review

- [x] 5.1 Recognize a resumed run that fails before clearance. Test direct lineage, unrelated runs, stock lookup failures and separation of predecessor and successor evidence.
- [x] 5.2 Process a complete blocker before a partial trace tail and identify greeting and brief startup failures during submission. Test both with the original deadline.
- [x] 5.3 Preserve uncertainty after a lost answer acknowledgement and keep signal exits intact during revision cleanup. Test the acknowledged path and release of both holds.
- [x] 5.4 Report driver timeouts during parent startup, replay and thread history reads under the affected wait. Preserve other failure categories.

## Verification notes

- Controlled coordinator responses reproduced the original harness stall before the fix. The regression now follows the same Review completion into the scripted parent and Python wait. A finishing worker can settle and dispatch Apply once. Conflicting inventory and a failed process scan leave the checkout held.
- On the pinned toolchain, 41 focused Node tests, the separate native release check, 103 offline Python tests, typecheck, five archived-copy documentation tests and strict validation passed. The forced CI failure exited with code 1 after teardown and kept the primary failure without exposing the private test values.
- Hosted Linux verified the five scripted deliveries, the stock replay control and the Python harness. The local host could not run the process inventory check. In an initial hosted run, a separate Archive dispatch control stopped at Verify after Linux denied a process-directory read. Preserve the refusal. This observation does not identify the earlier revision trial's trigger.
- Independent review identified gaps in deadline coverage, reply attribution and evidence capture. The fixes cover startup, in-delivery stock reads, post-closeout replay, a partial trace, active stock runs and a second input in an accepted turn. Final hosted results belong in the pull request.

## Workflow follow-up

- After verification, archive the completed change and check the synchronized trial requirements.
- Record hosted results in the pull request and hand off the verified candidate for human approval and manual merge.
- A later beyond-scope trial stopped while awaiting Revise clearance. The Apply notice, parent reply and direct successor were observed. This rules out a missing wake-up at that transition. The summary did not establish the worker's failure cause. A regression now checks the linked successor's clearance and the matching owner acknowledgement separately from the intentionally failed Apply run. The historical trigger remains unresolved.
