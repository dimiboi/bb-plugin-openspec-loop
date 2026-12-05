# Proposal

## Why

Every Loop worker currently requires Codex `gpt-6.2-sol` with medium reasoning, even when the owner chose another model for the starting thread. Owners want that thread choice to carry through the loop and the option to choose a different worker for an individual phase across their projects.

## What Changes

- **BREAKING** New handoffs default each phase to the effective provider, model and reasoning level that stock BB Workflows would inherit from the starting thread at handoff, subject to stock accepting the full selection explicitly in the pinned environment.
- Add six optional overrides to OpenSpec Loop’s BB settings. Each uses BB’s model picker and applies to all projects on that BB server. Clearing an override restores inheritance for future handoffs.
- Freeze the six effective BB worker preferences on each handoff. Rechecks, repairs, retries and owner-authorized resumes use those preferences even after settings or the parent thread change. BB history alone cannot establish provider-side reasoning effort.
- Validate the selections in the execution environment and resolve required skills for each phase’s provider. Report an unavailable selection before reserving a new submission. Identify every phase whose inherited reasoning level BB could not verify for explicit dispatch and give retry or supported override guidance.
- Preserve the original worker selection for existing handoffs, including handoffs created under the Codex pin. A legacy resume that needs workers requires stock to accept the verified historical selection explicitly. If stock rejects it, report the restriction and retain the predecessor binding with no new reservation or submission.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop` gains user-wide phase preferences and replaces the fixed worker selection with handoff-specific selection and recovery rules.

## Impact

The plugin gains a frontend settings section and a server-side preference API. The coordinator, handoff record and stock workflow arguments carry the effective selections. The phase reference, operator instructions and stock fixtures need to reflect the new default. The change uses the installed BB SDK and stock Workflows APIs.
