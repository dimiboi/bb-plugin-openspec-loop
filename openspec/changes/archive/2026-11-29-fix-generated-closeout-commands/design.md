# Design

## Context

`syncFileProgram` and the Archive command builder assemble Node scripts that run in a different process from the plugin. An earlier commit replaced function serialization with a self-contained worker library. POSIX workers execute the packaged grants successfully. The initial Windows wrapper exceeded the process command-line limit. The subsequent staged implementation shortened the grant, but both the host directory protection and the worker launcher depended on PowerShell.

## Goals / Non-Goals

Make the code shipped to the shell complete at build time. The coordinator grants clearance, the workspace host stages Windows payloads, and the worker performs final checks and closeout effects under inherited permissions. Any additional persisted staging metadata must support existing runs.

## Decisions

1. **Bundle the shared functions as one standalone worker library.** Give the library a small entry point exposing archive naming, evidence reading and filesystem identity. Import their canonical implementations on the host as well. Isolate the small pure helpers from host modules that pull in YAML, Zod or host RPC. Keep Node built-ins available through the worker's existing Node runtime. Rewriting the local callback in `archiveName` would fix today's error while leaving both command generators dependent on future bundler transformations.
2. **Embed the complete library as text.** Generate a deterministic source module containing the standalone JavaScript and import that text in the two command builders. Ship the generated module in the checkout so a clean, direct `bb plugin build` includes it. Provide a regeneration command and a test that compares regenerated output with the checked-in version. This costs one generated file and keeps ordinary installs independent of a custom build hook. Loading a helper file by path on the worker would couple the granted command to the plugin installation.
3. **Choose delivery by worker platform.** Serialize the existing inputs as JSON in the standalone program. Retain the POSIX wrapper. For Windows Sync, Archive setup and claimed launch, have the pinned workspace host stage the complete program, including its inputs, in private per-grant storage outside both the checkout and planning root. Allocate staging separately from the Archive permit directory, which setup creates. Use Node and Python 3 standard-library facilities to prepare private staging and to launch the granted program independently of PowerShell. Preserve Windows directory access restrictions and fail before writing a payload if private staging cannot be established. Limit host writes to plugin-owned staging. The worker performs the per-file checks, setup, one-use permit consumption and foreground launch in their existing order. Evaluate the host-calendar destination at execution time.
4. **Exercise the packaged grant path.** Use a disposable workspace and the built plugin's registered worker tool with the existing coordinator fixture or an equivalent BB harness. Drive `sync_file`, `archive_ready` and `archive_claim`; run the returned commands verbatim in fresh shells. Keep the existing source-level tests for the broader evidence and recovery matrix. Calling the TypeScript generators directly would bypass the transformation that caused this incident.
5. **Bind a short launcher to the issued bytes.** Include a bounded staging reference and the expected SHA-256 digest in the granted launcher. The worker reads once, verifies, and executes those very bytes. A missing or mismatched payload fails before side effects. Keep program contents and variable-sized grant data off the process command line. Check quoting, exit-code propagation and the complete Windows invocation, including its executable, arguments and terminating null.
6. **Retain staging through settlement.** Associate staging with the owning attempt and grant. Preserve the exact Archive launcher used for command evidence. Keep staged bytes available across admission delays and reloads. Clean up after proven settlement and reconcile interrupted staging or issuance without deleting another grant's files or granting a second launch. A timer alone cannot establish settlement.

## Risks / Trade-offs

- A helper could accidentally import plugin-only dependencies. Limit the worker library's dependencies to its shared source and Node built-ins. Run the packaged test from a fixture without plugin files or a local dependency installation.
- A new command body changes the exact text used as evidence. Continue comparing an issued Archive launch against the original command saved with its claim. Reconstructing it from the upgraded generator would invalidate that comparison.
- Acceptance uses a cross-platform Python standard-library harness on macOS to run the actual staged grants issued by the built plugin. Exercise a payload over 32,767 UTF-16 code units, bound the Windows command line, and check digest refusal, closeout effects, cleanup and replay. Record the actual platform and revision. Native Windows execution is outside the acceptance criteria.

## Migration Plan

Use the embedded library when issuing new commands. Reconcile earlier claims and partial Sync writes through the existing settlement and resume paths. The same rule applies on rollback: settle an outstanding claim against its saved evidence before issuing another launch.
