# Proposal

## Why

Loop accepts two OpenSpec installs: the npm package and the standalone binary. An npm global install lives inside one Node version's folder. Changing the default Node version made `openspec` disappear from the BB host's PATH, and `bb openspec-loop start` failed with `spawn openspec ENOENT` and no hint about the fix. The npm path also has its own launch mechanism, and Windows branches that no requirement covers. Supporting only the standalone binary from the official installer removes that complexity. That binary doesn't depend on any Node version.

## What Changes

- **BREAKING:** Loop supports only the standalone OpenSpec binary from the official installer (`curl -fsSL https://openspec.dev/cli/install.sh | sh`) on macOS and Linux. npm-installed OpenSpec is no longer supported.
- **BREAKING:** The minimum supported OpenSpec version becomes 2.3.0, replacing the npm qualification of 2.1.1.
- Before reserving a handoff, start and resume submission check the `openspec` that the BB host's PATH resolves: it must be a binary, not a script or npm shim, and report version 2.3.0 or newer. A missing or unsupported CLI fails with a message pointing to the official installer, and no handoff is reserved.
- When a host OpenSpec command can't find `openspec`, it reports the same installer guidance instead of a bare `ENOENT`.
- The Archive helper runs the OpenSpec binary that the host resolved, instead of searching the worker's own PATH. It rechecks the binary and version on its private copy, and records that copy's digest before handing over, so the authorized process runs exactly the approved file.
- Archive no longer pins official release digests. Any standalone binary at or above the minimum version qualifies, so OpenSpec upgrades no longer block Archive.
- Removed:
  - the npm launch path (version probe, preload receipt, `node --import` launch with in-process authorization);
  - the pinned release digest table;
  - the Windows `cmd.exe` branches in the host command runner and the Archive helper.
- README, start and close-out guides describe the single install path and the minimum version.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`:
  - adds a "Supported OpenSpec CLI" requirement: the standalone-only install, the minimum version, the host check at start and resume submission, and the installer guidance on failure;
  - modifies "Native verified archive" to drop npm support and pinned release digests, and to run the host-resolved binary.

## Impact

- `skills/openspec-loop/archive.mjs`: drop the npm probe and launch, the digest table and the Windows branch; select the host-resolved binary; check the binary and version on the staged copy.
- `src/host-workspace.ts`: drop the Windows shim; map a missing `openspec` to installer guidance; add the CLI check used before reservation.
- `src/loop.ts`: call the CLI check before reserving or submitting; return the resolved OpenSpec path from `archive-info`.
- Tests: `tests/native-closeout.test.ts`, `tests/fixtures/count-native.mjs`, `tests/stock-integration.py`, and the start-path tests for the new refusal.
- Docs: `README.md`, `docs/guides/start.md`, `docs/guides/close-out.md`.
- This is separate from the planned `count-worker-folder-as-writable` change, and the two edit different requirements.
