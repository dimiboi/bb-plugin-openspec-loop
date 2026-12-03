# Design

## Context

Loop stores the owner decision on the handoff and pins each stock submission to its attempt arguments. An owner answer updates the handoff immediately. The owning parent's resume command delivers those answers in a fresh submission after the existing resume checks pass.

## Goals / Non-Goals

Keep the Apply decision and evidence stable using the existing handoff and writer grant. The workflow dispatch guarantee applies when the worker forwards Loop's accepted verdict. Stock-only result conflicts are handled at the existing Loop clearance check.

## Decisions

1. **Use the bound attempt's answers to determine whether Apply can proceed.** Match the exact decision ID against the answers in the submission arguments, including the legacy single-answer field. The mutable handoff answer can change during the current worker turn. Combine the delivery check with the existing pending-revision check so an answer that requires a material plan change still needs accepted Revise work and an independent clean Review for the decision.
2. **Use the same decision check in Apply and Repair.** Check it at `begin` before detecting fresh drift and at `opened` before recording that Apply work can start under a previous clearance. At `result`, give a pending decision precedence over fresh drift and worker-supplied decisions. For valid submissions under an existing clearance, record and return a blocked verdict through the normal guarded transaction. Use the original decision evidence in the blocker and keep the latest checkout fingerprint separate. The transaction continues to accumulate valid process reports on the existing writer grant and updates the applied snapshot only for an accepted `done`.
3. **Use the existing stock branch and evidence comparison.** Both the initial Apply branch and the verification repair branch stop when the worker forwards the accepted blocked result. Loop's next-phase clearance also compares the preceding stock result with the independently accepted evidence. This comparison rejects a mismatched stock-only completion if a Verify worker requests clearance.

## Risks / Trade-offs

- An owner's answer can arrive during an asynchronous input check. Keep the existing live-call checks and compare-and-update transaction so a stale request cannot overwrite the answer. A retry in the same attempt still uses its original bound arguments.
- Restoring the checkout changes the observed fingerprint while the decision remains outstanding. Regression tests should compare the decision fields and confirm that the blocked submission allocates no new applied snapshot.

## Migration Plan

The guard uses the current handoff format and both supported answer argument shapes, so it applies to retained handoffs when the updated plugin loads.
