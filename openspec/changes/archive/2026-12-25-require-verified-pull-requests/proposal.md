# Require verified pull requests

## Why

Local checks depend on the machine and a direct push can land before review. Contributors need a reproducible hosted run and a merge policy that applies to everyone.

## What Changes

- Verify drafts, other pull requests and pushes to main on clean hosted Linux runners.
- Exercise the full checklist, disposable stock cases, harness and credential-free contributor trials.
- Require a descriptive branch, independent review, passing checks and a GitHub pull request for delivery.

## Capabilities

### New Capabilities

None. This change covers repository verification and governance.

### Modified Capabilities

None. The plugin and trial contracts stay unchanged.

## Impact

Contributors use GitHub Actions and protected merges. The workflows need read access to repository contents and no model accounts.
