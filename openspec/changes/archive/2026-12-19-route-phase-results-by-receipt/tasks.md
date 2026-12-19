# Tasks

## 1. Commit and relay phase results

- [x] 1.1 Reproduce the full-run failure in the workflow harness with long repair evidence, checks and findings. Show that a paraphrased second copy can block legacy forwarding. Add a failing test that the new worker only needs the issued compact result, with no copied verdict text.
- [x] 1.2 Pin a distinct full-run protocol at submission. Save the complete per-call acceptance and issue the bound receipt with typed routing fields. Adapt the bundled workflow, worker assignments and result schema for Review, Revise, Apply, Repair and Verify. Test routing on clean, findings, done, blocked, retry and revision outcomes and preserve the older protocols.
- [x] 1.3 Authenticate the entire issued result and exact call identity before successor clearance. Test missing, altered, extra, replayed and substituted data, a full-verdict fallback attempt, a refused clearance followed by retry and a forged correction or retry. Confirm none grants authority. Document the wire formats and refusal behavior in the phase reference.

## 2. Carry saved evidence and detect progress

- [x] 2.1 Deliver the accepted evidence and outstanding rechecks at clearance and reconstruct them from durable records. Test earlier calls after reload and retry, scope decisions, an automatic revision during repair, and a fresh independent Verify and Archive with the original checks. Update status guidance and test that stock results remain distinct from accepted verdicts.
- [x] 2.2 Use the checked workspace fingerprint for each checker's progress across full runs, direct Verify and revision continuations. Test reworded findings after an unchanged repair stopping before another writer, changed inputs with identical findings continuing, clean recheck and round limits. Document the stopping rule.
- [x] 2.3 Exercise direct Verify checkpoint proof and revalidation, matching and conflicting prior receipts, failed calls, accepted lost returns, mixed legacy ancestry, single-phase acknowledgements, settlement and archive holds. Keep the existing safety checks and regression coverage.

## 3. Exercise packaged delivery

- [x] 3.1 Adapt the scripted worker, stock assertions, harness and trial readers that consume verdicts. Verify original evidence through Loop and the compact result through stock. Exercise a focused packaged success and recovery case first, including receipt forwarding and native archive. Update affected contributor guidance.
- [x] 3.2 With the pinned Node version on the final candidate, run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test, strict validation of this change and the packaged stock matrix. Run cases individually in the foreground as needed. Check spec links and strict spec validation on an isolated archived copy as well. Use disposable BB instances for all live checks. Report results in phase evidence.

## Workflow follow-up

- After independent verification, confirm the native archive and checkout release. Report verification timing from the run record as described in CONTRIBUTING.md.
