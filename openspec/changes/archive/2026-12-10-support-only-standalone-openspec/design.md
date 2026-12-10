# Design

## Context

OpenSpec runs in two places today:

- **The BB host** runs read-only commands (`list`, `status`, `show`, `validate`) by the name `openspec`, resolved through the host's PATH. That PATH is fixed when BB starts.
- **The Archive helper** (`skills/openspec-loop/archive.mjs`) runs in the worker's shell. It searches the worker's PATH again and then takes one of two launch paths:
  - **npm:** a version probe with a preload receipt finds Node and the package entry, then `node --import archive.mjs <entry>` authorizes inside the process that runs Archive;
  - **standalone:** copy the binary to a temporary folder, compare it against pinned 2.3.0 release digests, start a waiting process, record its PID, release it, and hand over with `execve`.

Both places also have Windows `cmd.exe` branches. Motivation is in proposal.md.

## Goals / Non-Goals

**Goals:**
- One resolution of the OpenSpec binary on the host, used for host commands and passed to Archive.
- Fail before reservation, with installer guidance, for every unsupported setup.
- Keep the existing guarantee that the process Loop authorizes runs exactly the file it approved.

**Non-Goals:**
- Proving that a binary is an official release build. Without pinned digests the version floor and the "not a script" check are the qualification.
- Installing or upgrading OpenSpec for the user.
- Changes to the archive intent, settlement or reconciliation rules.

## Decisions

### One resolver on the host, passed to Archive

The host finds the first regular executable file named `openspec` on its PATH and resolves its real path. It reads the first bytes to reject scripts (`#!`), and runs `<path> --version` to compare against 2.3.0. Start and submitting resume run this check before reserving. `archive-info` returns the same resolved path, and the helper uses it instead of searching the worker's PATH.

*Alternative:* keep the helper's own PATH lookup. Rejected, because host and worker PATHs can differ. Review and Verify would then validate with one OpenSpec while Archive runs another.

### Qualify by minimum version, keep the private-copy digest

The helper copies the host-resolved binary to a private temporary folder. It checks the copy for the `#!` rejection and the version floor, and records the copy's digest. The waiting process checks that digest again before `execve`, so a swap between approval and launch is still refused. The pinned release digest table is removed, so a newer OpenSpec release qualifies without a plugin update.

*Alternative:* keep the pinned release digests. Rejected by the owner, because every OpenSpec release would block Archive until a plugin update.

### Remove the npm path and Windows branches outright

The npm launch path, the `OPENSPEC_LOOP_PROBE` receipt, the `OPENSPEC_LOOP_NATIVE` in-process authorization and both `cmd.exe` branches are deleted rather than gated. No requirement covers Windows, and the official installer supports only macOS and Linux.

### Installer guidance in one place

One shared message carries the official installer command, the 2.3.0 minimum, and the advice to restart BB when the installer's folder was not on PATH at BB startup. It is used for:
- the start check;
- a host command's `ENOENT`;
- the helper's refusals.

## Risks / Trade-offs

- **[Risk]** A binary that isn't an official build can qualify if it reports 2.3.0 or newer. → Mitigation: this matches the trust Loop already gives the host's PATH for every read-only OpenSpec command, and the private-copy digest still ties the authorized process to the approved file.
- **[Risk]** Users with npm-installed OpenSpec are refused after upgrading the plugin. → Mitigation: the refusal names the path it found and gives the installer command. The README states the breaking change.
- **[Risk]** BB keeps the PATH it started with, so a fresh install into a folder that wasn't on that PATH is invisible until BB restarts. → Mitigation: the error says so.
- **[Trade-off]** Tests can't use npm fixtures any more. Selection checks use a compiled fixture (skipped without a C compiler), as the native-shim tests already do. Launch tests keep passing the selected script directly.

## Migration Plan

Users install the standalone binary with the official installer and remove the npm global package. The plugin update is safe to roll back. Rolling back restores npm support, and the standalone binary remains acceptable to the older helper only at exactly 2.3.0, through its digests.
