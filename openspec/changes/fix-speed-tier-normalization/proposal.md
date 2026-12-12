# Proposal

## Why

A saved phase-model selection without a speed tier (the shape persisted before BB normalized records, and still written by the Choose button) triggers a false "no longer available" warning: BB reconciles the missing tier to `"default"` and the settings comparison treats `undefined !== "default"` as a replacement, even though only the trailing `· default` differs and the tier changes nothing Loop does.

## What Changes

- Normalize a missing speed tier to BB's default (`"default"`) when comparing saved records in the Phase models settings, so a tier-less saved selection and its BB-reconciled form are recognized as the same choice and no warning or `Phases differ` label appears.
- Keep a real tier downgrade (e.g. a saved `"fast"` receding to `"default"`) warned exactly as today.
- Pin the normalization with regression tests covering the false-positive case, the real-downgrade case, and the all-phases sameness check.

## Capabilities

### New Capabilities

None. No new capability is introduced; this change adjusts existing behavior.

### Modified Capabilities

- `openspec-change-loop`: extend the out-of-date-selection requirement so that a selection differing from its BB-reconciled form only by a missing-versus-default speed tier is not treated as out of date, while a saved non-default tier receding to the default still is.

## Impact

- Affected code: `app.tsx` (record comparison and warning), plus a small testable seam under `src/` and its regression tests.
- Affected docs: owner-facing settings behavior documented in `docs/` if it states how tier-less records compare; the settings description already says the tier is saved and shown but unused.
- No storage-format or API change: tier-less records remain valid as stored.
