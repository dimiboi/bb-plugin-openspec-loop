# Tasks

## 1. Host resolution and the start check

- [x] 1.1 In `src/host-workspace.ts`:
  - remove the Windows `cmd.exe` shim from `command`;
  - map an `openspec` `ENOENT` to the shared installer guidance (official installer command, 2.3.0 minimum, restart BB when the installer's folder was not on PATH at startup).

  Verify with a test in `tests/preflight.test.ts` that runs with an empty PATH and asserts the guidance replaces the spawn error.
- [x] 1.2 Add the host OpenSpec check:
  - resolve the first regular executable `openspec` on the host's PATH to its real path;
  - reject a file starting with `#!`;
  - require `--version` at or above 2.3.0.

  Verify with `tests/preflight.test.ts` cases for a missing CLI, a script, a version below 2.3.0, an unreadable version, and a supported compiled fixture (skipped without a C compiler). Assert the message content: for a missing CLI, the searched PATH, the official installer command and the restart-BB advice; for a script, a below-floor version or an unreadable version, the resolved path, the version found (or that it was unreadable), the 2.3.0 minimum and the installer command.
- [x] 1.3 Run the check in `src/loop.ts` before reservation on fresh start and on the resume submission path. Run it before any resume scope decision or other resume mutation. Verify with tests asserting that each refusal creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims, that a refused resume leaves the saved handoff and its claims byte-identical, and that a supported CLI proceeds.
- [x] 1.4 Return the resolved OpenSpec path from `archive-info`. Verify with a test asserting the field matches the host resolution.
- [x] 1.5 Update `README.md` (requirements line) and `docs/guides/start.md` (host qualification) to describe the standalone-only install, the installer command and the 2.3.0 minimum. Verify with the docs test: `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.

## 2. Archive helper

- [x] 2.1 In `skills/openspec-loop/archive.mjs`, remove:
  - the npm path: `probeNpm`, the `OPENSPEC_LOOP_PROBE` receipt, the `OPENSPEC_LOOP_NATIVE` launch and authorization, and the npm branch of the entry point;
  - the Windows branch in `invoke`;
  - the `standaloneDigests` table.

  Verify that `grep -nE 'probeNpm|OPENSPEC_LOOP_(PROBE|NATIVE)|standaloneDigests|cmd\.exe|win32' skills/openspec-loop/archive.mjs` prints nothing.
- [x] 2.2 Make the helper:
  - use the host-resolved path from `archive-info` instead of `selectOpenSpec` on the worker's PATH;
  - check the staged copy for the `#!` rejection and the 2.3.0 floor;
  - keep the recorded copy digest that the waiting process checks before `execve`;
  - use the shared installer guidance in every refusal.

  Verify with `tests/native-closeout.test.ts` cases for a worker PATH without `openspec`, a newer version, a script refusal, a host-resolved binary that reports a version below 2.3.0, a host-resolved path that no longer exists, and a copy swapped before release. Assert that every helper refusal includes the official installer command.
- [x] 2.3 Remove or convert the npm-path tests in `tests/native-closeout.test.ts` (the npm fixture, compiled npm shim, npm launcher interruption and npm error-text cases). Drop the npm branch from `tests/fixtures/count-native.mjs`. Verify with `npm test`, and confirm that no test references `npm-installed` or `@fission-ai/openspec`.
- [x] 2.4 Update `docs/guides/close-out.md` to describe the host-resolved binary, the private copy and the version floor, without release digests. Verify with the docs test.

## 3. Integration

- [x] 3.1 Run `npm run typecheck`, `npm test`, and the plugin type and build checks from the CONTRIBUTING verification checklist, on the pinned Node. Record the results.
- [x] 3.2 With the standalone OpenSpec 2.3.0 on PATH, run `npm run test:stock -- --case fresh`. Confirm a confirmed archive through the standalone path, and remove any npm-only setup from `tests/stock-integration.py`.
- [x] 3.3 Run `openspec validate support-only-standalone-openspec --strict` and confirm it passes.

## Workflow follow-up

- Archive the change, then merge the branch into `main` in the main checkout and push `main`.
- Update the installed plugin with `bb plugin update openspec-loop --yes`, then start a Loop run to confirm the start check passes on this host.
