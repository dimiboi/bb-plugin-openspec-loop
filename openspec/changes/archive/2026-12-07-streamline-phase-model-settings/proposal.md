# Proposal

## Why

Setting a model for every Loop phase takes about 36 clicks. Each phase row wraps BB's provider and model picker in its own Edit, Save and Cancel mode, and only one row can be edited at a time. Preferences also apply to every project on the BB server, so a project that needs different models for one phase cannot have them.

## What Changes

- Remove the per-row Edit, Save and Cancel controls. Each phase row shows BB's picker directly and saves the user's pick as soon as it is made. An "x" control returns the phase to inheritance.
- Add an "All phases" row that writes one selection to all six phases in the current scope, and whose "x" clears all six in that scope.
- Add a Scope dropdown at the top of the Phase models section. It offers "All projects" and every BB project, personal projects included. Each project shows its override count.
- Resolve each phase separately at handoff start in this order: the project's override, then the All projects override, then the starting thread's effective selection.
- Show where each row's value comes from. A row with no value in the All projects scope shows "Starting thread" and a Choose button. Choose immediately saves BB's default model as an override. A row with no project override shows the All projects value, dimmed and labeled as inherited.
- Save only picker changes that follow the user's interaction with that row. When the picker swaps an out-of-date saved value for a replacement on load, show a warning on that row instead of overwriting the saved value.
- Save the picker's speed tier with each choice and show it. Stock BB 0.51.0 workers accept only a provider, model and reasoning level, so Loop leaves the tier out at dispatch. The section says so.
- Keep existing saved choices as the All projects values. No migration is needed.

## Capabilities

### New Capabilities

### Modified Capabilities

- `openspec-change-loop`: replace the user-wide phase model preferences requirement with per-project preferences. The new requirement covers the All phases shortcut, the change-after-interaction saving rule and the saved speed tier.

## Impact

- `app.tsx`: rewrite the Phase models settings section with BB's settings rows, the Scope dropdown and inline pickers.
- `src/phase-preferences.ts`: add project-scoped storage keys, an optional saved speed tier, a settings read that covers all scopes, and a resolved read for one project.
- `src/loop.ts`: read preferences for the starting thread's project at handoff start. The rest of selection, freezing and dispatch is unchanged.
- `tests/phase-preferences.test.ts`: cover the scope order, bulk writes and clears, and tier stripping.
- `docs/guides/start.md` and `skills/openspec-loop/SKILL.md`: describe the new settings flow and per-project resolution.
- No new dependencies. Uses BB's `experimental_ProviderModelPicker`, the `@bb/settings-section` primitives, `sdk.projects.list` and `storage.kv.list`.
