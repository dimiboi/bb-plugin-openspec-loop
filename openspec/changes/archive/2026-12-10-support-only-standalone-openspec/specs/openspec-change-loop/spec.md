## ADDED Requirements

### Requirement: Supported OpenSpec CLI

Loop SHALL support only the standalone OpenSpec binary from the official installer on macOS and Linux, at version 2.3.0 or newer. Before any reservation, submission or resume mutation, Loop SHALL check that the `openspec` on the BB host's PATH is a binary, not a script, with a supported version. A refused start or resume SHALL create zero reservations, submissions, scope decisions or changes to the saved handoff and its claims.

#### Scenario: The host resolves a supported binary

- **WHEN** a fresh start or an owner resume on the submission path finds a standalone OpenSpec binary reporting 2.3.0 or newer on the BB host's PATH
- **THEN** Loop proceeds through its existing checks

#### Scenario: OpenSpec is missing from the host's PATH

- **WHEN** a fresh start or an owner resume on the submission path finds no `openspec` on the BB host's PATH
- **THEN** the check runs before any resume scope decision or other resume mutation, and Loop creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims
- **AND** the error names the PATH it searched, gives the official installer command `curl -fsSL https://openspec.dev/cli/install.sh | sh`, and says to restart BB when the installer's folder was not on PATH when BB started

#### Scenario: The resolved OpenSpec is not a supported binary

- **WHEN** the resolved `openspec` is a script, such as an npm-installed command, or reports a version below 2.3.0 or one Loop cannot read
- **THEN** the check runs before any resume scope decision or other resume mutation, and Loop creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims
- **AND** the error names the resolved path and the version it found, states the 2.3.0 minimum and gives the official installer command

#### Scenario: OpenSpec disappears during a run

- **WHEN** a host OpenSpec command for an open handoff cannot find `openspec`
- **THEN** the command fails with the same installer guidance instead of a bare spawn error
- **AND** the handoff stays held and resumable under the existing recovery rules

## MODIFIED Requirements

### Requirement: Native verified archive

Loop SHALL authorize native OpenSpec to merge deltas and archive the named change in one live command only after all tracked tasks are complete and independent Verify has cleared current inputs. Before invocation it SHALL record the verification checks, verified inputs, expected archive path and expected main-spec result. Loop SHALL run the standalone OpenSpec binary resolved by the BB host from a private copy whose digest it records before the authorized process runs it.

#### Scenario: Successful native closeout

- **WHEN** the current task tracker is complete, the clean verdict and baseline still match, and the destination is free
- **THEN** native Archive runs once with validation and spec updates enabled at the pinned root, including for a valid change with an explicit spec omission
- **AND** after confirming the resulting archive and specs, the parent receives the archive path, checks, main-spec outcome and outstanding Git edits

#### Scenario: A task remains unchecked

- **WHEN** the tracker contains an incomplete task even if Verify reports clean
- **THEN** Loop identifies the task, withholds the live Archive command and returns the work for completion and independent verification

#### Scenario: Verification evidence is stale or incomplete

- **WHEN** required evidence is unavailable, verified inputs have changed, or the expected destination already exists before first invocation
- **THEN** Loop reports the discrepancy and withholds Archive

#### Scenario: Shared registration changes before native Archive

- **WHEN** a store ID is remapped to a different root with a same-named change after the final root check and before native Archive resolves its target
- **THEN** the native process can merge and move only the change under the verified physical root and the other tree remains byte-identical
- **AND** a missing required store identity at setup blocks invocation without recreating that identity

#### Scenario: Archive uses a standalone executable

- **WHEN** the Archive worker runs on macOS or Linux and all native archive gates pass
- **THEN** the helper uses the OpenSpec binary path the BB host resolved, regardless of the worker's own PATH
- **AND** Loop records the archive intent, planning-root hold and PID of the process that will run OpenSpec before it can modify specs or move the change
- **AND** the recorded process runs the exact authorized command once from the private copy whose digest was recorded

#### Scenario: A newer OpenSpec release is installed

- **WHEN** the host-resolved binary reports a version newer than 2.3.0
- **THEN** Archive qualifies it without a plugin update

#### Scenario: The standalone launcher is interrupted before release

- **WHEN** the standalone launcher exits or loses its authorization response before releasing the process to run the archive command
- **THEN** the waiting process exits without modifying specs or moving the change
- **AND** if clearance was already recorded, Loop retains the intent and follows the existing observation and settlement rules

#### Scenario: The standalone launcher is interrupted after release

- **WHEN** the standalone launcher exits after releasing the authorized archive process
- **THEN** Loop continues tracking that process and holds the checkout and planning root while its settlement is unproven
- **AND** after settlement, Loop reconciles the recorded intent against the actual archive and specs without launching Archive a second time

#### Scenario: The selected CLI cannot be launched safely

- **WHEN** the host-resolved OpenSpec is missing, is a script, reports an unsupported version, changes before the authorized process runs it, or its private copy cannot run
- **THEN** Loop withholds the live archive command and reports the executable or resolution failure with the official installer command
