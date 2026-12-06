# Spec Delta

## MODIFIED Requirements

### Requirement: Native verified archive

Loop SHALL authorize native OpenSpec to merge deltas and archive the named change in one live command only after all tracked tasks are complete and independent Verify has cleared current inputs. Before invocation it SHALL record the verification checks, verified inputs, expected archive path and expected main-spec result. Loop SHALL support standalone OpenSpec on macOS and Linux and npm-installed OpenSpec through the existing supported paths.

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

- **WHEN** the Archive worker selects a supported standalone OpenSpec executable on macOS or Linux and all native archive gates pass
- **THEN** Loop records the archive intent, planning-root hold and PID of the process that will run OpenSpec before it can modify specs or move the change
- **AND** the recorded process runs the exact authorized command once, with the same closeout and checkout-release proof as the npm installation

#### Scenario: The standalone launcher is interrupted before release

- **WHEN** the standalone launcher exits or loses its authorization response before releasing the process to run the archive command
- **THEN** the waiting process exits without modifying specs or moving the change
- **AND** if clearance was already recorded, Loop retains the intent and follows the existing observation and settlement rules

#### Scenario: The standalone launcher is interrupted after release

- **WHEN** the standalone launcher exits after releasing the authorized archive process
- **THEN** Loop continues tracking that process and holds the checkout and planning root while its settlement is unproven
- **AND** after settlement, Loop reconciles the recorded intent against the actual archive and specs without launching Archive a second time

#### Scenario: The selected CLI cannot be launched safely

- **WHEN** the Archive worker cannot select a supported authorization path for the discovered CLI and platform
- **THEN** Loop withholds the live archive command and reports the executable or resolution failure and the available supported setup
