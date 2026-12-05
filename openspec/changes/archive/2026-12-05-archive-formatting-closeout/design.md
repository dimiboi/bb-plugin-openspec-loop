# Design

## Context

`prepareIntent` records baseline and expected path, mode, and content hashes from a scratch native archive. `reconcile` reads the live tree, compares it with those inventories, and verifies that independent reads agree. The open intent already contains the evidence needed to prove the Purpose blank-line formatting variation. See [the proposal](proposal.md) for the incident and [the spec delta](specs/openspec-change-loop/spec.md) for the behavior.

## Goals / Non-Goals

The scope is post-archive confirmation and owner reporting. Verify continues to bind the raw baseline and archived artifacts. The owner status path continues to require settlement before recording confirmation and again before releasing the checkout and spec-root holds.

## Decisions

### Prove the single formatting variation at reconciliation

Keep the raw inventory match as the first check. On a content mismatch, consider only a regular canonical `spec.md` present in the expected inventory with the expected mode and absent from the verified baseline. Use the existing guarded file reader to capture only the candidate file. Bind its mode and raw digest to the observed inventory entry. A missing, changed, or unreadable candidate leaves an inspection discrepancy.

Decode losslessly as UTF-8. Use the existing Markdown parser to identify the unique top-level `## Purpose` heading and its immediately following top-level paragraph. Qualify only the exact LF gap with zero or one empty line. Form one alternate byte sequence by changing that gap and preserving every other byte. Accept the candidate if its SHA-256 equals the recorded expected content digest.

Deriving the alternate from the observed bytes reuses the saved expected hash, including in older intents. A preflight version gate addresses tool selection, while this check answers whether the actual spec matches the verified result under the allowed variation. The final raw reread and snapshot comparison still bind the actual bytes and modes, and the observation digest still describes the live tree. The check issues zero workspace writes and uses the existing native archive invocation and settlement paths.

### Use current status in the parent's closeout report

Use the existing `disposition`, `inspectionReason`, `inspection`, `settlement`, and `checkoutReleased` fields in the parent skill and operator guides. When status is `inspection` with no current `settlement` blocker, explain what the owner must inspect and end automatic settlement polling. Preserve `callResult`, `runResult`, and recorded `processes` as evidence for attribution. A later real settlement blocker continues to govern release even when confirmation has already been recorded.

## Risks / Trade-offs

- Markdown whitespace can affect meaning. Limit the exception to the proven gap after the structural Purpose heading. A text edit, a change within a literal block, a mode change, or a mismatch on another path still produces inspection.
- A candidate can change during observation. Bind the captured bytes to the first inventory and keep the final raw inventory, archive, and index checks before confirmation.
- Older intents may lack some evidence. Apply the same existing requirements for a complete Verify receipt and a matching verified baseline before the exception can contribute to confirmation.

## Migration Plan

Existing open intents are rechecked through owner status with their existing receipt and inventories. Tests should verify that a previously recorded inspection can transition to confirmed archive with release, without a second native invocation. A rollback observes an open intent under the prior exact-byte rule.
