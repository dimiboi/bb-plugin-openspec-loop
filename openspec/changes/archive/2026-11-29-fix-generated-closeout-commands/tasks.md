# Tasks

## 1. Package shared worker helpers

- [x] 1.1 Isolate archive naming and filesystem identity alongside the evidence reader behind a worker entry point. Use the same implementations in host callers. Run the existing calendar, evidence and archive-binding tests.
- [x] 1.2 Generate and check in a deterministic JavaScript text module from that entry point. Document regeneration in the README development section. Add a freshness check that passes on a clean checkout and detects stale output. Exercise the embedded library in a fresh Node process with only its built-in module dependencies.

## 2. Issue self-contained closeout commands

- [x] 2.1 Add a disposable fixture that builds the plugin with `bb plugin build` and requests a real `sync_file` command from its registered worker tool. Reproduce the failure on the original generator, then replace function serialization in Sync with the embedded library. Run the exact grant in a fresh shell and assert the expected file contents and mode and preservation of an unrelated spec.
- [x] 2.2 Use the embedded library in the Archive setup and claimed launch generators. Extend the packaged fixture through `archive_ready`, setup execution, `archive_claim`, launch and settlement. Assert the coordinator confirms the expected dated archive and the active change is gone. Replay the same launch and assert refusal with zero additional archive invocations.
- [x] 2.3 Verify POSIX command generation, literal grant data and the existing delayed-launch, midnight collision, evidence drift, permit replay and saved-command recovery cases, including a saved pre-upgrade command. Staged transport and portable acceptance are tracked below.

## 3. Verify the initial packaged build

- [x] 3.1 On the repository's pinned Node version, run the full test suite including the packaged fixture, the type check and a clean `bb plugin build`. Run `openspec validate fix-generated-closeout-commands --strict` and record the outcomes.

## 4. Deliver Windows grants through a short launcher

- [x] 4.1 Preserve private staging for Sync, Archive setup and claimed launch on the pinned workspace host. Remove the PowerShell dependency from host directory protection and all three newly issued launchers. Verify private directory creation or fail-closed behavior, and preserve recovery of saved grants. With a spec larger than 32,767 UTF-16 code units, assert that increasing its size does not grow the launcher and that the entire Windows invocation fits with headroom. Cover quoting and exit codes.
- [x] 4.2 Bind each launcher to the staged bytes and run the verified buffer. Test missing and modified payloads before Sync writes, setup effects or launch permit consumption. Assert that no Archive process starts on refusal.
- [x] 4.3 Track and clean staging across issuance, interrupted preparation, delayed approval, Stop, reload and settlement. Test that another grant survives cleanup, revoked launches cannot run, and the exact saved launcher is used for recovery, including older inline claims.

## 5. Verify the repaired package

- [x] 5.1 Use a cross-platform Python 3 standard-library harness to execute all three actual packaged staged grants on macOS. Exercise an oversized spec, preservation of an unrelated spec, missing or altered payloads, the confirmed dated move and one-use replay. Record the tested revision, actual OS, bounded launcher lengths, exits and archive invocation count. Document the portable test entry point.
- [x] 5.2 Re-run the packaged POSIX regression, portable transport and integrity checks, the full suite on the pinned Node version, type checking, the clean plugin build, helper freshness and strict OpenSpec validation. Record results for the revised implementation and identify any platform-specific behavior assessed by inspection.

## Verification results for the initial implementation at `5ba3029`

- Node 24.22.1 passed all 351 tests. The final packaged fixture and pre-upgrade recovery test also passed in a focused rerun.
- The original packaged Sync command failed with `a is not defined`. The fixed grant wrote the expected contents and mode and preserved the unrelated spec. The coordinator confirmed the dated archive. Replaying the launch left the archive invocation count at one.
- The freshness check passed on a clean export and rejected stale output. `npm run typecheck`, a clean `bb plugin build`, and `openspec validate fix-generated-closeout-commands --strict` passed.
- The packaged commands ran in fresh POSIX shells. Tests checked PowerShell wrapper syntax and literal grant serialization for drive and UNC paths.

## Windows repair verification

Tested revision `ec7f8efd0686a09e62d0b0ab29bade9979ddea23` on Darwin 25.6.0 with Node 24.22.1.

- The full suite passed 354 tests with zero failures. The sole skipped test was the native Windows fixture.
- The packaged POSIX fixture and the portable staged fixture each synchronized two files, preserved the unrelated spec and confirmed the dated archive. Sync, setup and launch exited 0. Replay exited 1 and the archive invocation count stayed at one.
- In the portable fixture, the short and oversized Sync launchers both measured 724 UTF-16 code units. Archive setup measured 724 and the claimed launch measured 830. The fixture checked a bound that includes the PowerShell executable, argument quoting and terminating null.
- The packaged host retained the exact staged launcher across reload and cleaned its files after settlement. Missing or modified payloads failed before the Sync write, setup or permit consumption. The suite also covered interrupted issuance, Stop, a concurrent grant's files, inline claim recovery and execution of the verified buffer after a path replacement.
- Type checking, helper freshness, a clean plugin build from a Git export and strict OpenSpec validation passed.
- At this revision, the native Windows fixture was skipped. The revised acceptance criteria above use portable execution on macOS.

## Portable repair verification

Tested implementation `16be1630f67ebad418b237166316c11aed115645` on macOS (Darwin 25.6.0), with Node 24.22.1 and Python 3.15.0.

- `npm run test:staged-closeout` passed. The Python standard-library harness passed each packaged grant verbatim to a fresh shell in the disposable checkout. Sync updated a previously tracked 50,836-UTF-16-unit spec, preserved its mode, and left the unrelated spec intact. Small and oversized Sync commands were both 931 units. Setup was 931 and claimed launch was 968. Including the representative Windows command processor, switches, quotes and terminating null gave 973, 973, 973 and 1,010 units.
- The two Sync commands, setup and launch exited 0. The coordinator confirmed `2026-11-28-peer` from its saved claim, the recorded wrapped shell command, the process output and the filesystem. Replay exited 1 and the invocation log contained one Archive call.
- The host staged directories with mode 0700 and files with mode 0600. The child ran with the test account's inherited permissions. Denying the child read access, removing the payload, and altering its bytes each produced exit 1 before the corresponding write, setup or permit consumption. A path-replacement test propagated exit 37 from the originally verified bytes.
- A Git regression used Windows-form exclusions with real Git on macOS. The authorized tracked edit stayed outside the implementation digest and an implementation edit remained visible. Wrapped-command tests rejected unrelated command text. Recovery used saved grants from both `52274ab` and `ec7f8ef`.
- Windows behavior was assessed by inspection. Staging requires native Python 3.13+ and persistent filesystem ACLs. The host requests a private directory at creation. Worker readability depends on its existing account and sandbox access. The macOS fixture exercises the allowed and denied read paths under one account. The Windows ACL, distinct worker identities and command processor were not exercised.
- Running the committed directory-creation script on macOS with a simulated native Python 3.12 version returned the 3.13 prerequisite, exited 1 and created no directory.
- The pinned full suite passed all 356 tests in 817.36 seconds with zero failures, skips or cancellations, including packaged POSIX and staged closeout. Type checking and BB SDK declaration checks passed. A clean Git export passed worker freshness and built both plugin entry points. Strict OpenSpec validation passed.

## Codex Archive recovery regression

- With the implementation from `16be1630f67ebad418b237166316c11aed115645`, the isolated macOS fixture ran the packaged Archive once, omitted both worker reports, and reloaded with a Codex-format Windows command event. The saved observation path was absent and the coordinator requested manual process settlement.
- With the matcher repair, the same fixture recovered the dated path, marked the foreground child and attempt processes settled, and produced one completion report with zero additional dispatches. The archive invocation count stayed at one. The Python harness executed the grant on macOS and modeled the Windows argv display for the event.
- Exact-command tests rejected extra arguments, changed argument boundaries, a different executable or switch, and changes to the saved program, staging reference, digest or grant ID. The earlier command representations continue to match.

### Bare fallback and pinned host system path

The isolated `171ac739e43b2555e0221ee0073b8b956cd2aef1` package missed both a bare Codex `cmd.exe /c` event and an event for a system installation outside the default C-drive location. Both moves occurred once and both claims lacked the saved observation after reload.

The portable fixtures now cover a bare executable, a system executable verified by the pinned host, and an unrelated executable with the same basename. The first two settle the original claim without either worker report, with zero additional dispatches. The third leaves the claim unsettled. The bare form requires one complete launcher argument and makes zero host path lookups. Windows system directory discovery uses the pinned host's GetSystemDirectoryW result. The macOS fixtures supply a modeled alternate Windows system directory and exercise the real grant, RPC routing and reconciliation.

Release verification on `93757935fb1b3117ad233a33e0ad7df3538a59b2` used a detached macOS checkout (Darwin 25.6.0), Node 24.22.1 and Python 3.15.0. The full suite passed 359/359 with zero skips, failures or cancellations. The focused recovery run passed 9/9. Bare and alternate-path recoveries both saved the dated observation, settled processes and recorded one archive invocation, replay exit 1 and zero extra dispatches. They made zero and one host system-path lookups respectively. The different-executable fixture retained the unsettled claim. Type checking, SDK declarations, worker freshness, a clean plugin build and strict OpenSpec validation passed. Windows system-directory discovery was assessed by inspection.
