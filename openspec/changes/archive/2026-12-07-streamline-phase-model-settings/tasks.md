# Tasks

## 1. Confirm BB behavior the design relies on

- [x] 1.1 In BB 0.51.0, mount `experimental_ProviderModelPicker` inside a wrapper with `onPointerDownCapture` and `onKeyDownCapture` in a scratch build of the settings section. Confirm that a pick inside the popover arms the row and that a load-time replacement of an out-of-date value arrives with the row unarmed. Record the outcome of each check in design.md under Risks / Trade-offs, replacing the unresolved Portal-events risk, with how it was observed (BB version, scratch build or live row, what was clicked, whether `onChange` fired and whether the row was armed). A claim without that observation does not satisfy this task. If either check fails, stop, record the result and ask the owner before changing the "Saving only after user interaction" decision or building tasks 3.x.
- [x] 1.2 Confirm from the BB 0.51.0 SDK declarations (`bb plugin types`) and a live call that the frontend `useSdk().projects.list({ includePersonal: true })` returns personal projects, and that the server-side `sdk.projects.list({ includePersonal: true })` that `savePreferences` uses returns the same projects, personal projects included. Record the result in design.md next to the RPC contract: the declaration for each `projects.list` and the live-call observation for the frontend list and the server list. The `phase-models` stock case in task 2.5 may be cited for the server side only.

## 2. Storage and handoff resolution

- [x] 2.1 In `src/phase-preferences.ts`, add `savedPreference` with an optional `serviceTier`, the `phase-worker:project:<projectId>:<phase>` keys and `readSettings()` returning `{ all, projects }` with per-row errors. Verify with new cases in `tests/phase-preferences.test.ts`: a legacy `phase-worker:<phase>` record reads as All projects, and an invalid record is reported on its row without failing other rows.
- [x] 2.2 Replace `savePreference` with `savePreferences({ projectId, phases, selection })`, which checks project ids against `sdk.projects.list({ includePersonal: true })`, and register the new contract in `server.ts`. Verify in `tests/phase-preferences.test.ts` that an All phases write and clear touches only its scope, and that an unknown phase or project or a partial or malformed selection is rejected with the saved values unchanged.
- [x] 2.3 Add `resolvedPreferences(projectId)` (project record, else All projects record, tier dropped, invalid record throws naming phase and scope) and use it at `src/loop.ts:511`. Update the `savePreference` calls in `tests/workflow.test.ts` and add cases showing that a project override wins in its project, another project uses All projects, and a saved tier never reaches the stock `agent()` options. Verify with `npm test`.
- [x] 2.4 Update `skills/openspec-loop/SKILL.md` to describe the project, then All projects, then starting thread order, and verify with the docs test command from AGENTS.md.
- [x] 2.5 Move the `phase-models` case in `tests/stock-integration.py` to the new RPCs and add a project override checked in the second project. Also save and resolve an override for a personal project, so the server is shown to accept every project the Scope list offers. Verify with `npm run test:stock -- --case phase-models`.

## 3. Settings section

- [x] 3.1 Vendor `@bb/settings-section` into the plugin and rebuild the section in `app.tsx` around `SettingsList` with the Scope `Select` (All projects plus every project with its override count). Verify with `npm run typecheck` and `bb plugin build`.
- [x] 3.2 Render the All phases row and the six nested phase rows as the table in design.md specifies: picker, "x", Choose with an immediate default save, dimmed inherited values and the "Phases differ" meta. Verify live in BB: setting all phases plus one Review override takes about 6 clicks, and the values survive a settings reload.
- [x] 3.3 Add the interaction guard and the out-of-date warning from design.md. Verify live by saving a record with a model BB no longer offers: the row shows the warning and storage is unchanged after reload, and a pick saves and clears the warning.
- [x] 3.4 Add the speed tier note to the section description, and verify live that a saved tier is shown on its row.
- [x] 3.5 Rewrite "Choose phase models" in `docs/guides/start.md` for the new flow and per-project scopes, and point its spec link at `#requirement-per-project-phase-model-preferences`. The docs test checks spec links against the canonical spec, which is renamed only at archive, so before archive it is expected to fail on exactly two messages: the invalid anchor `#requirement-per-project-phase-model-preferences` and the unlinked `User-wide phase model preferences`. Verify the rest of the guide by reading it, and run the docs test after archive (see Workflow follow-up).

## 4. Integration checks

- [x] 4.1 On the final candidate, run `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, `npm run test:stock -- --case fresh` and `npm run test:stock -- --case phase-models`, and record the results. Before archive, `npm test` is expected to report exactly two failures, both in `tests/docs.test.ts` ("documentation links resolve and cover every canonical requirement" and "spec links require exact path spelling and a valid fragment"), with only the two messages named in task 3.5. Any other failure is a real failure. All other commands must pass.

## Workflow follow-up

- Archive the change after review and verification, then confirm the main spec carries the renamed "Per-project phase model preferences" requirement.
- After archive, run a full `npm test` and require it to pass, including the docs test with the retargeted link.
