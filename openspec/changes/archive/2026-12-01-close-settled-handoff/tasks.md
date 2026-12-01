# Tasks

## 1. Prove settlement of the bound attempt

- [x] 1.1 Extend the stock history reader and close eligibility check to verify the bound ID, stored submission identity, terminal run and every call across pages. Test valid paginated history, a mismatched attempt or predecessor, missing or conflicting rows, inconsistent counts and an unsettled call.
- [x] 1.2 Reconcile each live call, retry, clearance and child with BB worker and queue evidence. Test an idle worker with a queued retry, active/pending/starting/stopping workers, a missing replacement or lookup failure, and positive settlement. Check each failure identifies the missing proof.
- [x] 1.3 Reuse pinned-host checks for known write-capable subprocesses. Test a settled PID, a live PID, unparseable process evidence and an unreachable host. Assert a failed check preserves the claim.

## 2. Close and fence the handoff

- [x] 2.1 Register the owner-only CLI command and implement close using the original record's compare-and-update transaction. Exercise both identifiers, pending initial submission, unbound resume, nonowner rejection, duplicate start and conflicting starts before close. Confirm plain stop can still resume.
- [x] 2.2 Persist the owner closure and only the additional reporting evidence needed alongside the original record. Test both synthetic stock-success/Loop-blocked examples, including an absent active directory in Archive and a dirty checkout with an unanswered Apply decision. In each case assert zero workspace/spec writes, allow the same parent to start a different change in the same checkout and query the old identity afterwards.
- [x] 2.3 Fence late clearance (including repeated begin), skill opening, results, decision answers, retries, resume and authorization. Force close versus resume and close versus intent reservation in both orders. Assert that only the winner keeps authority, and a late delivery cannot mutate either record or start native archive.
- [x] 2.4 Open A and B for different parents and changes in two synthetic checkouts sharing one physical planning root. Settle A without intent, then reserve archive intent on B. Assert A's owner can close A and start on a different root. Reload and verify A reports `owner-closed`, B's owner is refused close, and a fresh start in A's released checkout targeting the shared root is blocked by B's hold. Only ordinary archive proof or exact inspected owner resolution may release it.

## 3. Report the owner's choice

- [x] 3.1 Expose the durable disposition and original IDs, phase, result or blocker and decision in status, repeat close and closed resume. Reopen persisted records and test both old identifiers, missing stock history, separate stock status, zero submissions and compatibility with confirmed-archive and owner-resolved records.
- [x] 3.2 Document the exact command and parent reporting in README.md and the packaged Loop skill. Check CLI help and documentation against the registration. Include explicit owner instruction, resumable stop, refusal reasons and the distinct outcomes for pre-intent close and inspected intent resolution.

## 4. Check the integrated change

- [x] 4.1 Exercise close through the packaged CLI against disposable stock workflow history. Run `npm run typecheck`, `npm test`, `npm run test:stock` and strict OpenSpec validation. Record the results for independent Verify.

## Workflow follow-up

- Independently verify the implementation and synthetic acceptance evidence in this worktree.
- After clean Verify and completed tracked work, use the normal native archive flow in this worktree and confirm its archive and canonical spec result.
