# Spec Delta

## MODIFIED Requirements

### Requirement: Parent returns after a bound workflow launch

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. The parent SHALL use the existing status and recovery paths for terminal runs and unproven bindings.

#### Scenario: An active run is bound

- **WHEN** start or owner-authorized resume returns an exactly bound stock run that is queued or running
- **THEN** the parent promptly reports the workflow run ID, stock status and observed phase, or says that the phase is pending when no phase is recorded
- **AND** the receipt says that BB will wake the originating thread when the workflow finishes and that the parent will report archive confirmation and checkout release or the blocker shown by Loop
- **AND** the parent surfaces the stock preview for that run when available
- **AND** by default the parent ends its turn without waiting for a phase or routinely polling while Workflows continues independently

#### Scenario: The owner requests monitoring or status

- **WHEN** the owner explicitly requests ongoing updates in chat while the run is active
- **THEN** the parent posts the current progress in chat before waiting for a later update and continues observing the run using the existing stock status and bounded history interfaces
- **AND** when status shows a phase the owner requested, the parent posts it in chat before another wait, even if the outcome is still pending
- **WHEN** the owner requests status on demand
- **THEN** the owning parent gives one current progress report using the existing run and handoff status

#### Scenario: The owner asks the parent to follow through to the final outcome

- **WHEN** the owner asks to follow the bound active run through archive confirmation and checkout release or asks to hear the final outcome, and makes no explicit request for live chat updates
- **THEN** the parent issues the launch receipt and goes idle while Workflows continues
- **AND** the parent starts no polling loop or blocking wait for that run
- **AND** when BB delivers the matching completion notice, the parent checks current Loop status and reports the archive and checkout outcome or the concrete blocker under the existing closeout rules

#### Scenario: The bound run is already terminal

- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: Submission is still unproven

- **WHEN** start or owner-authorized resume leaves the submission pending, including after a lost acknowledgement
- **THEN** the parent inspects the same handoff using existing recovery and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run
