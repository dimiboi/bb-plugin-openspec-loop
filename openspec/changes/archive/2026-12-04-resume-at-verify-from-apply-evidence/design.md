# Design

## Context

Loop stores its accepted phase result and full applied snapshot separately from the result that BB Workflows accepts. Ordinary resume already shares its settlement proof with checkout release. Keep both evidence sources and the shared proof. The packaged BB 0.51.0 receipt from archived change 5 at `74797f0` demonstrates ordinary settlement, native archive confirmation, release, and checkout reuse after a real failed Verify.

The rebased recovery patch, `change-6-rebased-verify-recovery.patch`, applies to that commit. Its disposable packaged missing-exit case exercised the exception through replay, archive and release. The incident receipt separately demonstrates a fresh Verify returning actionable findings. These provide starting coverage. Ordinary fallback, first-clearance stock Apply revalidation, and the final candidate's checks still need their own evidence.

## Goals / Non-Goals

- Reuse a completed Apply only for recovery of its interrupted independent Verify, under the same owner answers and full pinned inputs.
- Preserve the stock predecessor chain, accepted findings, recorded owner decisions, original failures, and physical checkout and archive holds.
- Keep the recovery scope at Verify. Revise reuse, general settlement overrides, and changes to stock Workflows are outside this change.

## Decisions

### Select the route after settlement

Keep the trusted CLI, owner check, BB qualification, and existing status and archive-intent paths. Reuse the complete settlement traversal of the bound run and every stock predecessor before any ordinary resume mutation. In particular, keep the qualified stock retention and dispatch proof, background and terminal rechecks, and accounting for reported writer processes.

On the settled evidence, evaluate direct entry before reserving the attempt. Confirm a pending exactly bound failure in a live Verify with zero accepted Verify verdicts for that call, including an accepted result whose stock forwarding was lost. Locate the successful live Apply immediately before the failed Verify in the Apply attempt. Require exact agreement with Loop's accepted Apply attempt, call, worker, result and fingerprint. On another interruption following a direct entry, establish the exact intervening Verify-only ancestry for the same Apply checkpoint. Carry the accepted checkpoint identity into the reservation so the new attempt can prove the same origin. Check the physical planning root, pinned checkout and change directory identity, and current full snapshot, which covers staged, unstaged and relevant untracked inputs. Verify that the reviewed plan remains applicable and owner answers match those already delivered, with no pending approval, revision or Review finding.

Ordinary resume uses its current routing and owner decision handling on an ineligible checkpoint after settlement. Explicit `--verify-only` reports ineligibility without falling back or recording a scope decision. Settlement failures retain the handoff and claims. Reuse the existing one-winner reservation, exact stock binding and predecessor, unknown-launch inspection, and definitive moved-environment rejection handling.

### Revalidate at the live Verify call

Add a `verify` workflow entry with a fresh live Verify as the first call. Bind it under the same live-worker, attempt, source, argument, owner, project, environment and predecessor checks as existing submissions. At the first Verify clearance, re-read exact stock predecessor and Apply evidence, revalidate the accepted Loop checkpoint captured at resume, and recheck pinned inputs, owner answers, and the full snapshot. This closes the gap between reservation and clearance. Keep the existing Verify result-time checks for changes during verification.

Pass the accepted Apply result and outstanding accepted Verify findings and repair evidence into the normal independent Verify assignment. Return a findings or blocked verdict to the owner with its evidence intact. Later owner-authorized ordinary continuation carries findings into the established repair and independent Verify sequence. Only a fresh accepted clean Verify can invoke the existing native Archive path. The historical entry parser and settlement traversal must account for the Verify entry across later ordinary attempts and validated stock replay. Track stock corrections and retries under change 5's existing proof.

### Record the exception through the owner CLI

Keep the tested command shape `resume <handoff> --verify-only --failed-run <run-id> --accept-missing-exit <command-id> --risk-acceptance <text>`. A new decision requires the owning parent, the current exact failed Verify run and call, its archived attached worker, the pinned active local host and environment, and stock evidence of the exact interrupted local execution and its link to the failed turn. Correlate the command start, the matching interrupted completion with an absent exit, and the linked local task and process family. Persist the observed facts, the owner's exact one-command acceptance and rationale, the explicit limits of the observations, the exact witness, and the original errors. Record the residual uncertainty about full process-family termination and the end of write activity. Preserve the existing incident record and its audit data.

Use the decision only for the identified archived worker and missing exit in the shared proof. The failed archived state is admissible for evaluating that exact witness. Stock must still account for its dispatch, terminal turn, retries, corrective sends, restart continuations, other operations, background work, terminal sessions, and reported processes, along with all other workers in the ancestry. Revalidate the exact historical witness, its material event contents, the archive identity, and other settlement evidence at first clearance and on later reliance, including normal archive confirmation and release. Review compatibility with the earlier recorded witness format using fresh stock evidence. An absent, changed or conflicting witness holds claims. Keep the incident as an owner acceptance of residual uncertainty.

Record a new decision and its reservation through the same optimistic handoff update. Exact approved request replay uses owner status before any submission path, including during pending binding, after reload, after native archive confirmation, and after release of both holds. Status and exact replay return the same durable audit at those stages. Conflicting requests leave the saved record intact. A status replay never authorizes fresh execution. An existing exact decision remains attributable to its recorded predecessor as the handoff proceeds through later ordinary attempts.

## Risks / Trade-offs

- Stock and host reads can change between observations. Repeat the evidence checks at the live clearance and retain the handoff's stale-update checks, result-time validation, and native closeout gates.
- A provider failure, archived worker, stop receipt, or later idle state can leave an interrupted operation unresolved. Keep the ordinary proof fail-closed and use only the separately recorded, exact one-command decision where it applies.
- Older stock history can lack the checkpoint details needed for direct entry. Once shared settlement succeeds, ordinary resume can take the existing route through the normal owner gates.

## Migration Plan

Keep older submission and witness formats readable alongside the new entry. Use each run's recorded identity and actual stock history in ancestry checks. Keep the original incident decision and the accepted evidence on its handoff through upgrade and later release.
