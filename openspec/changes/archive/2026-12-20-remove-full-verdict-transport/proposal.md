# Proposal

## Why

Every new full run already routes by receipt. The coordinator still keeps the earlier full-verdict contract, in which a worker copies its whole verdict back to stock and Loop compares the two copies. That contract caused the repeated evidence-mismatch blocks that the receipt protocol replaced. It also keeps routing on model prose alive in the code: the workflow script judges checker progress by the first word of the evidence plus the findings, and the coordinator tolerates "benign drift" through substring checks on `checks` and `scopeReason`. The plugin has never been released, so nothing outside this repository depends on the old contract. While it stays in the code, contributors and agents read it as a supported pattern and copy it.

## What Changes

- **BREAKING** Remove the full-verdict result contract for Review, Revise, Apply (including Repair) and Verify. A full run relays only Loop's receipt and typed routing fields. A single-phase run relays only Loop's acknowledgement.
- **BREAKING** Loop no longer accepts a stock result that is a copied verdict for those phases. A submission without a receipt-based transport cannot clear a successor, and the run blocks with the existing refusal.
- Remove the canonical-equivalence comparison, the abbreviation rules for `checks` and `scopeReason`, and the annotation-invention rules. Each of these exists only to compare two copies written by a model.
- Remove the prose-keyed progress check from the workflow script. Checker progress comes only from Loop's typed `stop` decision.
- Derive the transport from the run shape: a full run uses receipts and a single-phase run uses acknowledgements. Remove the pinned `resultTransport` field and the coordinator switch that turned receipts off.
- Make the test harness use the receipt protocol by default. Convert coordinator tests that relied on full-verdict forwarding, and delete tests that only covered full-verdict comparison.
- Update the contributor and phase reference docs that describe the earlier contract.

Out of scope: Archive still forwards Loop's `workflowResult` from `observe` unchanged. That is the same pattern, but it touches the native closeout path and gets its own change. The legacy `coordinatorVersion` marker is also left for a separate change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: Result transport for non-Archive phases becomes receipt- or acknowledgement-only. The requirements for canonical verdict equivalence, abbreviation equivalence and invented annotations are removed. Scenarios that mention full-verdict runs or legacy canonical equivalence are narrowed to the receipt and acknowledgement protocols.

## Impact

- Code: `src/loop.ts` (transport selection, `acceptanceMismatch`, `canonicalMismatch`, `stripFingerprint`, the `receipts` parameter), `src/workflow.ts` (full-verdict schema branch, `valid`, the `assess` progress key, prompt text), `src/handoffs.ts` (`resultTransport` on `Submission`).
- Tests: `tests/fixtures/workflow-harness.ts` defaults to receipts. Coordinator tests in `tests/workflow.test.ts` that assume full-verdict forwarding are converted or removed.
- Docs: `CONTRIBUTING.md` (harness note), `docs/reference/phases.md` (Result transport), `docs/reference/status.md` (stock result fields), `docs/guides/start.md` (verdict-drift recovery).
- Operations: none. Handoffs started by earlier versions are abandoned, not migrated. Watch the first real delivery after installing, which is the receipt path's first live run.
