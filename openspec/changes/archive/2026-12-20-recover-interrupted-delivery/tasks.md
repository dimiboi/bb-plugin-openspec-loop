# Tasks

## Delivered by archived increments

The settlement, submission, retry, reconciliation, archive-hold and quarantine work was delivered and independently verified by the archived changes below. The final integration checks cover them again.

- worker settlement without another turn: `settle-interrupted-workers` and `settle-replaced-retry-workers`.
- submission and retry evidence: `journal-stock-submissions`, `reconcile-stock-dispatches` and `settle-reserved-launches`.
- recovery policy and checkpoints: `classify-infrastructure-failures`, `bound-infrastructure-recovery`, `hold-rejected-recoveries`, `reassess-partial-work`, `reassess-repeated-interruptions` and `preserve-retry-baselines`.
- reconciliation independent of the parent: `reconcile-in-background`, `guard-background-dispatch`, `durable-owner-stop`, `reconcile-pending-cancellation` and `guide-parent-automatic-recovery`.
- archive holds and uncertain work: `preserve-archive-gate-evidence`, `inspect-expired-archive`, `scope-expired-archive-inspection`, `quarantine-uncertain-delivery`, `keep-quarantine-until-reactivation`, `admit-beside-quarantine` and `exact-quarantine-admission`.


The current baseline also covers concurrent inspections, missing dispatch identifiers, verified receipts and stock stop replies. Keep these protections. Build the summary, card detail, guidance and trials below from this plan's design decisions alone; they need no earlier branch or planning files.

## 6. Explain what happens next

- [x] 6.1 Reproduce the missing summary in focused tests and implement the saved projection and live status advice. Check legacy and unavailable evidence, stopped, rejected, running, scheduled, exhausted and restored quarantine states, stale deferral advice and repeated reads without dispatch or budget use. Update the status reference with examples.
- [x] 6.2 Add saved recovery detail to the read-only composer card and update the progress guide. Exercise owner filtering, hold precedence, multiple rows, offline reads, redaction, invalidation, quarantine, budget exhaustion and disappearance on release in closeout tests.
- [x] 6.3 Align the parent skill and operator guides with scheduled and due recovery, explicit resume and offline limitations. Run the direct docs test on the working tree and on a disposable copy with the change archived.
- [x] 6.4 Add the two packaged interruption cases and fixture controls in design decision 4. Run both against isolated BB instances and check the original evidence, independent Verify, single successor, single archive and release after restart, plus no successor or clearance after stop. Preserve existing assertions including content and node-free-path.

## 7. Verify the combined candidate

- [x] 7.1 With the pinned Node version run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:harness`, the direct docs test and `openspec validate --all --strict`. Verify dispatch and archive race protections remain covered.
- [x] 7.2 Run the full packaged stock matrix including both new cases and the separately selectable `node-free-path` case. Count passing cases from 6.4 on identical candidate bytes. Run cases individually in the foreground as needed. Record concise results in phase evidence and keep all trials isolated from the installed plugin.

## Workflow follow-up

- Confirm native archive and checkout release after independent verification.
