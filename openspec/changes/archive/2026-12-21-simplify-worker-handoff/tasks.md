# Tasks

Follow docs/design-principles.md. Apply and Repair reproduce and fix defects, run focused regression and relevant success paths plus cheap checks, and report results in the phase result. Reserve the full CONTRIBUTING.md checklist including the packaged deterministic stock matrix for independent Verify alone on the final candidate. Verify builds in scratch to keep the checkout read-only. Use pinned Node including children. Keep commands attached with sufficient foreground timeout, ensure teardown and limit cleanup to specific owned PIDs. No extra runs or model trials.

## 1. Receipt and routing

- [x] 1.1 Start with receipt cases in tests/workflow.test.ts. Use one opaque Loop receipt as the only stock result transport. Test original verdict through reload, settled lost reply, typed routing including revisions, and rejection of altered or replayed receipts, extra fields and copied verdicts.
- [x] 1.2 Verify retries still require actual predecessor proof. Remove a required predecessor between clearance checks and assert no persisted authority. Trace all consumers including stock fixtures before deleting unused transport fields. Recheck worker retryOf, remove the unused receiptTransport argument and tidy the obsolete phaseReceipt comment. Update routing fixtures, instructions and docs alongside the change.

## 2. Context and clearance

- [x] 2.1 Supply assignment, rechecks, original evidence and genuine owner answers once at begin. Keep clearance instructions. Record refusals at source without a worker copy. Test prompts, begin, retries and refusal without authority. Align worker guidance, fixtures and operator docs.
- [x] 2.2 Check and deliver pinned skill content at use without worker digest reporting. Test matching, unavailable and changed sources. Keep worker scope reporting. Limit the BB permission check to testing a separate inaccessible store. Update affected consumers and document residual dependencies in operator guidance and known gaps.

## 3. Archive evidence

- [x] 3.1 Preserve independent process settlement, native proof and available helper diagnostics. Cover interrupted helper and successful closeout in deterministic tests. Align Archive instructions, fixtures, operator docs and known gaps with what Loop can observe.

## Workflow follow-up

- Independent Verify runs the agreed final checks before native archive. Confirm archive and checkout release.
- In ordinary use only, inspect the first disagreement if a delivery stalls. Leave recurrence open until exercised.
