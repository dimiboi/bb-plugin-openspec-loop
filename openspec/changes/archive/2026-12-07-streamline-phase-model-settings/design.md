# Design

## Context

- The settings section in `app.tsx` is a plain list of six rows. Each row toggles between a summary and an Edit mode that contains `experimental_ProviderModelPicker` plus Save and Cancel. On an empty row, Edit first scans every provider's catalog to seed the picker.
- `src/phase-preferences.ts` stores one key per phase, `phase-worker:<phase>`, as a strict `{ provider, model, reasoningLevel }` record. `readPreferences` throws when any stored value is invalid. `savePreference` writes or deletes one phase.
- At handoff start, `src/loop.ts` passes `choices.readPreferences()` to `resolveWorkerPreferences`, which fills missing phases from the starting thread, checks each tuple against the pinned environment and stock, and freezes the result. `src/workflow.ts` reads only `provider`, `model` and `reasoningLevel` from each frozen phase when it calls stock `agent()`.
- Stock BB 0.51.0 Workflows rejects any `agent()` option it does not know (`Unknown agent option`), and its selection schema is a strict three-field object. A speed tier therefore cannot reach a worker.
- In the installed BB 0.51.0 bundle, the picker calls `onChange` from an effect once its catalog is verified, but only when its reconciled value differs from the `value` prop. Comparison covers provider, model, reasoning level and service tier. It therefore emits on load only for an out-of-date value, and emits nothing when the user re-picks the value already shown.
- Plugin storage offers `kv.list(prefix)`. The frontend SDK exposes `projects.list`, and BB ships `@bb/settings-section` (`SettingsList`, `SettingsListItem`, `SettingsListMessage`) for plugin settings sections.

## Goals / Non-Goals

**Goals:**

- One storage format and one resolution order shared by settings and handoff start.
- Keep handoff admission, freezing, retries and resumes exactly as they are. Only the input preference map changes.

**Non-Goals:**

- Showing frozen phase selections in `loop status`.
- Routing the picker by host or environment. Admission already rejects a selection the pinned environment lacks and names the phase.
- Cleaning up overrides for deleted projects. They are ignored.
- Passing the speed tier to workers. That waits for a BB release that accepts it.

## Decisions

### Storage keys and record shape

- Keep `phase-worker:<phase>` for All projects. Add `phase-worker:project:<projectId>:<phase>` for project overrides. Phase names contain no colon, so the two forms cannot collide, and one `kv.list("phase-worker:")` returns every scope.
- Add `savedPreference = workerPreference.extend({ serviceTier: label.optional() })` for stored values. Keep `workerPreference` and `phasePreferences` as the strict three-field dispatch shapes, so freezing, history recovery and `workflow.ts` are untouched.
- Alternative considered: a single JSON document per scope. Rejected because it changes the existing keys and needs a migration for no gain.

### RPC contract

- Replace `readPreferences` and `savePreference` with:
  - `readSettings()` returns `{ all, projects }`. `all` maps phases to saved records. `projects` maps each project id to its phase map. Invalid stored values come back as row errors, so the user can clear one row without the whole section failing.
  - `savePreferences({ projectId, phases, selection })`. `projectId` is `null` for All projects. `phases` is one phase or all six. `selection` is a saved record or `null` to clear. A project id must appear in the server's `sdk.projects.list({ includePersonal: true })`, which task 1.2 confirms returns the same projects as the frontend list, personal projects included.
- Task 1.2 result, observed on a disposable stock BB 0.51.0 server with its own data dir and ports. `ProjectListArgs.includePersonal?: boolean` is declared in both `bb-plugin-sdk-app.d.ts` (frontend `projects.list`) and `bb-plugin-sdk.d.ts` (server `projects.list`). A live frontend `projects.list({ includePersonal: true })` from a scratch plugin and a live server RPC `projects.list({ includePersonal: true })` both returned `proj_personal` (kind `personal`) and the standard project, in the same order.
- Add a server-only `resolvedPreferences(projectId)` for handoff start. For each phase it returns the project record, else the All projects record, with `serviceTier` dropped. Phases with neither are omitted, so `resolveWorkerPreferences` keeps inheriting the starting thread as today. An invalid stored value in either scope still throws and names the phase and scope.
- `loop.ts` changes one call to `choices.resolvedPreferences(parent.projectId)`.
- Alternative considered: resolving scopes inside `resolveWorkerPreferences`. Rejected because that function owns admission policy, and scope lookup is a storage concern.

### Settings section layout

- Build on BB's `@bb/settings-section` rows, vendored into the plugin, and on its inline `Select` for the Scope list. Scope options are All projects followed by projects from `useSdk().projects.list({ includePersonal: true })`. Each project label carries its override count, for example `openspec-loop (2)`.
- Rows: All phases, then the six phases nested under it. Every row's control is the picker plus an "x" that clears that row in the current scope.
- What a row shows:

| Scope | Row state | Shows |
|---|---|---|
| All projects | Saved | Picker with the saved record |
| All projects | Empty | "Starting thread" and a Choose button |
| Project | Override saved | Picker with the override |
| Project | No override, All projects saved | Picker with the All projects record, dimmed, meta "from All projects" |
| Project | No override, All projects empty | "Starting thread" and a Choose button |

- Choose fetches BB's default selection the way the current Edit seeding does, saves it as an override in the current scope, then shows the picker. This is needed because re-picking the value already shown emits nothing.
- All phases shows the shared record when all six effective values match. Otherwise it shows Propose's effective record with the meta "Phases differ". A pick writes all six phases in the scope.
- The section description says the speed tier is saved but not yet used by Loop workers.

### Saving only after user interaction

- Wrap each row's picker in an element with `onPointerDownCapture` and `onKeyDownCapture` handlers that arm that row. React passes events from portals up its own tree, so clicks inside the picker's popover reach the wrapper.
- `onChange` on an armed row saves and disarms it.
- `onChange` on an unarmed row that shows a saved record keeps the saved value and records a pending replacement. The row shows a warning naming the saved and replacement selections until the user picks.
- `onChange` on an unarmed row that shows an inherited record is ignored, because the saved value lives in another scope and that scope's row shows the warning.

## Risks / Trade-offs

- [Portal events reaching the wrapper in BB's mounting setup] → Checked in task 1.1 on a disposable stock BB 0.51.0 server (own data dir and ports) with a scratch plugin mounting `experimental_ProviderModelPicker` in a wrapper with `onPointerDownCapture` and `onKeyDownCapture`, driven by a headless browser. Clicking the Haiku 5.5 option inside the picker popover logged two `onPointerDownCapture` events on the row wrapper, then `onChange` with the row armed (`armed=true`). A row given the unavailable model `no-such-model-xyz` received `onChange` on load with `armed=false` and no pointer or key event. Both checks pass, so the saving design stands.
- [`kv` has no transactions, so an All phases write can stop part-way] → Write the phases in order. On error, report it and re-read settings so the rows show what was actually saved.
- [Rolling back to an older Loop version fails to parse an All projects record that includes `serviceTier`] → The older version already reports "Invalid saved OpenSpec Loop choice" for that phase and offers Clear. Note this in the release notes.
- [When phases differ, re-picking the value All phases shows writes nothing] → The meta "Phases differ" makes the state visible. The user can pick another value and then the intended one.
- [`experimental_ProviderModelPicker` may change between BB releases] → Loop already requires exact stock BB 0.51.0 for submissions, so a BB upgrade re-qualifies this section too.

## Migration Plan

- No data migration. Existing `phase-worker:<phase>` records become All projects records without being rewritten.
- Rollback: project overrides are ignored by older versions. An All projects record saved with a speed tier must be cleared or re-saved after rolling back.
