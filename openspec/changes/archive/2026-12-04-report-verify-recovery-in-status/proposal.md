# Proposal

## Why

After a failed live Verify, the owning thread has to try a resume or inspect worker history to learn whether it can recover. Before this change, the disposable settled control omitted `settlement`, while the control eligible for one missing-exit exception reported only `error/error`. Both subsequently recovered through existing commands.

## What Changes

- Show the owning thread the strict Verify-only resume command when the prior work has settled and the accepted Apply checkpoint still qualifies.
- When the sole remaining gap is one eligible missing command exit, identify the command and its evidence, explain the residual risk, and show how the owner can explicitly accept it. A known writer, another gap, or changed inputs must withhold that action.
- Derive the assessment during status inspection for existing and new handoffs. Preserve the failure diagnostics, checkout claim and audit history.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains owner-visible recovery guidance for a failed live Verify.

## Impact

Loop owns the status response, owning-parent skill guidance and corresponding regression coverage. The existing CLI commands and handoff format support the change. Fixture cleanup and host enforcement of checkout write access are separate work.
