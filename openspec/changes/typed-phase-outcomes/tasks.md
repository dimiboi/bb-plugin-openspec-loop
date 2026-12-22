# Tasks

## 1. Typed phase outcome and fixed transition table

- [ ] 1.1 Replace `verdict` in `src/loop.ts` with `{ destination, reason, findings?, checks? }` and make `checkVerdict()` phase-aware: checkers allow `next`/`iterate`/`escalate`, writers allow only `next`/`escalate`, `next` has zero findings and `iterate` has one or more, and Archive cannot confirm success. Verify with focused tests for every allowed/forbidden destination and verify the payload is stored verbatim.
- [ ] 1.2 Implement the fixed transition function for Review `next`→Apply, Review `iterate`→Revise, Revise `next`→Review, Apply `next`→Verify, Verify `next`→Archive, Verify `iterate`→Apply, and Archive closeout, with `escalate` ending the run. Verify every table cell and the invalid writer-`iterate` cell in unit tests.
- [ ] 1.3 Reduce `src/workflow.ts` to one phase assignment and one `agent()` call for the phase named in `args`, deleting receipt schema/pattern/decoding/routing and Archive result forwarding. Verify the workflow source contains no receipt copy or model-provided route and that the phase prompt still carries the fixed assignment and schema.

## 2. Loop-owned continuation from saved acceptance

- [ ] 2.1 Extend `Submission.entry` and `historicalArgs` to the five fixed phases and update `resume()`/`advanceRun()` so `advance <completed-run-id>` reads Loop's saved acceptance destination and starts the fixed next phase after the existing settlement and input gates. Verify tests for every transition, repeated `advance`, stale/unrelated run IDs, and escalation with zero successors.
- [ ] 2.2 Remove receipt/Archive-result equality as successor-clearance authority (`phaseReceipt`, `routingFields`, `acceptanceMismatch`, predecessor result comparison in `live`, and Archive forwarding), while retaining `assertLive()` and `matches()` identity checks. Verify a missing, altered or paraphrased stock result neither grants nor blocks a transition from a saved acceptance, and a forged call or wrong worker is still refused.
- [ ] 2.3 Preserve checker progress and the eight-round cap across Loop-owned successor attempts, including the unchanged-fingerprint-after-repair stop, and delete progress only on explicit owner resume. Verify with coordinator tests that reworded repeat findings on the same fingerprint stop and changed fingerprints continue.
- [ ] 2.4 Update the Archive flow so helper execution and `observe` end the run without a model-forwarded `workflowResult`; Loop status/advance remains the only confirmation path from disk observation and settlement. Verify an archive succeeds with an altered/missing model stock result and that holds are released only after settlement.

## 3. Delete the automatic-behavior layer

- [ ] 3.1 Delete automatic infrastructure recovery and deferrals: remove `recoveryDelays`, scheduled/exhausted recovery summary state, `Submission.recovery`, `Record.recoveryBudget`, `recoveryEligibility`, `recover`, `recoveryRefusal`, `refuseRecovery`, `syncDeferral`, recovery branches in `report`/`advanceRun`, and recovery status/closeout lines. Verify with tests that plugin load, elapsed time and completion never launch a recovery successor and explicit `resume` still works.
- [ ] 3.2 Delete background mutation: remove `registerBackground()` from `server.ts`, `reconcile()`, `reconcilePass()`, `reconcileOne()`, `noteReconciliation()` and the `Record.reconciliation` field and report branches. Verify `tests/background-registration.test.ts` is replaced/updated to assert no background dispatch or record mutation, while explicit `status`, `advance`, `stop`, `resume`, `close` still pass their safety tests.
- [ ] 3.3 Delete retryable-block replacements: remove `verdict.retryable`, `retryWindow`, `retryGate`, `recordFailedRetry`, retry recognition in `live`/`retriedCall`, retry dispatch steps and the one-fresh-replacement branch in `src/workflow.ts`. Verify a blocked worker ends the run, preserves its payload, starts no replacement, and explicit owner resume follows the fixed table.
- [ ] 3.4 Delete automatic plan revisions and reroute: remove `autoRevisionLimit`, `Record.autoRevisions`, `OwnerDecision.automatic`, automatic `recordRevision`, `reroutedStop`, automatic `requireScopeAnswer`, receipt reroute flags and `rerouted()`. Keep `scopeChange()` as a code-owned veto that records a parent/owner decision and blocks progress. Verify observed plan drift starts no Revise or Verify automatically and no implementation/archive proceeds without a fresh Review.
- [ ] 3.5 Delete the missing-exit exception: remove `MissingExitException`, `missingExitWitness`, `checkExceptionHistory`, `missingExitEvidence`, `recordableMissingExit`, CLI approval flags and exception branches in `checkCommands`/`releaseProof`. Verify a missing exit keeps holds and no risk-acceptance path can release them.
- [ ] 3.6 Simplify `src/closeout.ts`, `src/recovery-summary.ts`, `status`/`report`, `docs/reference/status.md`, `docs/reference/phases.md`, `docs/guides/*` and the canonical spec references to the remaining owner-driven states. Verify the docs drift test and `openspec validate --all --strict` pass.

## 4. Typed process and permission evidence

- [ ] 4.1 Change `phaseInput.processes` to typed `{ pid: number, label?: string }` entries, validate them in `phaseStep()` before saving, format them only for status, and keep host-observed process/terminal evidence as settlement authority. Verify malformed natural-language process text is rejected in the same tool call, typed entries are persisted, and host evidence still blocks release when a process is alive.
- [ ] 4.2 Remove worker-declared `roots`/`unrestricted` as permission grants; make `confirmWritable()` use BB/host permission evidence or refuse with a concrete path error. Verify `unrestricted: true` and `roots: ["/"]` grant no permission, and a missing required path returns a same-call correction.
- [ ] 4.3 Update the worker assignment and parent/worker skill instructions to stop asking for `unrestricted` and to describe typed process reports. Verify prompt/doc assertions and the docs test.

## 5. Machine-owned upstream and OpenSpec evidence

- [ ] 5.1 Replace message-regex classification in `src/worker-settlement.ts` with structured BB event fields, error codes and provider metadata; remove consumers that only existed for automatic recovery. Verify reworded corrective/archive/provider messages leave settlement and attribution decisions unchanged and missing structured evidence reports unavailable with holds kept.
- [ ] 5.2 Replace `UnknownRun`, resume-rejection and `ownerState` message matching with machine error codes or SDK state fields in `src/stock.ts` and `src/loop.ts`. Verify reworded errors do not alter ownership, binding or release decisions.
- [ ] 5.3 Use OpenSpec's structured task output for `completedTasks` and plan meaning in `src/host-evidence.ts`, deleting `normalizeCheckboxes()`'s private checkbox grammar. Verify equivalent OpenSpec task markers do not create spurious plan revisions and a real non-checkbox plan change still triggers the scope veto.
- [ ] 5.4 Replace `matchesPurposeSpacing()` in `src/native-closeout.ts` with one documented canonicalization applied to expected and observed content, or an OpenSpec-owned semantic comparison. Verify the known benign formatting case matches and any other content difference remains `inspection` with both holds retained.

## 6. Integration verification

- [ ] 6.1 Update coordinator, fixture and packaged integration cases for the three-destination protocol and removed automatic paths, then run the project's focused tests and the full verification checklist in `CONTRIBUTING.md`. Verify all checks pass and record the exact commands and results.
- [ ] 6.2 Exercise one ordinary delivery through Review, Apply, Verify and Archive on the new protocol and record the observed run, phases, destination outcomes, process evidence and checkout release. If no ordinary delivery exercises a path, leave that observation open rather than claiming it.
- [ ] 6.3 Run `openspec validate --all --strict` and the docs drift test after all edits, and verify the canonical spec has no stale references to removed receipt/retry/recovery/missing-exit behavior.

## Workflow follow-up

- Archive this change only after independent verification and release of the checkout.
- Confirm the archived main spec reflects the three-destination outcome contract and the removed automatic behaviors.
