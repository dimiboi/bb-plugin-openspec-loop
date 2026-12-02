# Spec Delta

## ADDED Requirements

### Requirement: Parent returns after a bound workflow launch

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and end the turn by default. The parent SHALL use the existing status and recovery paths for terminal runs and unproven bindings.

#### Scenario: An active run is bound

- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the parent surfaces the stock preview for that run when available
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while Workflows continues independently

#### Scenario: The owner requests monitoring or status

- **WHEN** the owner explicitly requests continuous monitoring of the run
- **THEN** the parent continues observing it using the existing stock status and bounded history interfaces
- **WHEN** the owner requests status on demand
- **THEN** existing run and handoff status remain available in the owning parent

#### Scenario: The bound run is already terminal

- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: Submission is still unproven

- **WHEN** start or owner-authorized resume leaves the submission pending, including after a lost acknowledgement
- **THEN** the parent inspects the same handoff using existing recovery and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run

## MODIFIED Requirements

### Requirement: Owner-visible closeout disposition

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify stock execution status separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: Stock finishes with unresolved inspection

- **WHEN** the bound stock run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the stock run status separately and preserve access to the full discrepancies

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the stock execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the stock execution status, with no confirmed archive outcome

#### Scenario: Archive is confirmed before checkout release
- **WHEN** the owning parent inspects and the native invocation, the run, all its predecessors and their work are proven fully settled
- **THEN** Loop takes a fresh disk observation and immediately records the confirmed outcome if it proves the archive, before reporting it or attempting release
- **AND** Loop withholds further workspace write authority and releases the exact checkout claim and archive hold only after full settlement, so the checkout can be reused while the old outcome remains inspectable

#### Scenario: Archive confirmation overlaps a read-only reporting operation
- **WHEN** the native invocation has settled and the only unsettled operation is an active read-only reporting operation that BB can positively identify and fence
- **THEN** before observing and again before committing, Loop verifies authoritative evidence tying that exact operation to the run, attempt, call and worker, positive settlement of earlier foreground work in that worker, and an enforced fence against other write-capable activity through the commit
- **AND** if the fresh observation proves the archive and the same operation and fence still hold, Loop immediately records the confirmed outcome before reporting it
- **AND** the operation can finish reporting while status shows the durable outcome and the settlement blocker, the checkout claim and archive hold remain in place, and further workspace write authority is withheld
- **AND** Loop releases the exact checkout claim and archive hold only after full settlement, including settlement of the reporting operation

#### Scenario: Stock completion wakes the origin

- **WHEN** BB delivers a completion notice for the bound run to its idle originating parent
- **THEN** the parent reads Loop status for the matching handoff and reports the recorded disposition, any inspection reason and stock execution status separately
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same bound run
- **THEN** the parent may repeat the report from status and performs no additional submission or archive invocation
- **WHEN** a completion notice cannot be matched to the currently bound run of a Loop handoff owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice
