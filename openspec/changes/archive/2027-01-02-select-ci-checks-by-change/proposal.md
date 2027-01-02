# Select CI checks by change

## Why

Every pull request and push to `main` runs all 25 verification jobs. A documentation edit starts disposable BB servers and browser trials even though the documentation checks can verify it directly.

## What Changes

- Select checks from the complete set of changed paths on both events. Combine the checks for mixed changes.
- Run documentation checks and strict OpenSpec validation for documentation alone. Run the corresponding suite for edits confined to TypeScript or Python unit tests.
- Run the existing checklist, `stock-fresh`, `harness` and `trial-greeting` for package manifests and lockfiles, so every script that `package.json` defines is exercised. Treat all changes to those files alike.
- Keep the full suite for product code, skills, shared test infrastructure, CI, unknown paths and incomplete comparisons.
- Preserve the required check names and branch protection. Require successful selection and every selected check to pass.

## Capabilities

### New Capabilities

None. This change covers repository tooling.

### Modified Capabilities

None. Loop's delivery rules and the behavior of individual trials stay unchanged.

## Impact

The Verify workflow, its job runner, focused tests and contributor documentation change. The plugin, package version, dependencies and GitHub protection settings stay unchanged.
