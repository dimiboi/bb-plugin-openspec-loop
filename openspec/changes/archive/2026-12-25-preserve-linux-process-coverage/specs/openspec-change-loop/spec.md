# Spec Delta

## MODIFIED Requirements

### Requirement: Detached process detection in settlement

Every settlement proof that releases a checkout SHALL also look for a detached process on the pinned host: one adopted by the host's init process or session manager after its parent exited, that started after the handoff was reserved, and whose working directory or an open file is inside the pinned checkout or the handoff's change directory. A detached process SHALL block release until it exits.

#### Scenario: A worker left a process running

- **GIVEN** a worker started a command with nohup or disown inside the checkout and the worker has since gone idle
- **WHEN** the owner closes the handoff or a start tries to release it as stale
- **THEN** Loop keeps the claim and reports the process ID, its command and the path that ties it to the checkout
- **AND** once that process exits, a repeated close or start can release the claim

#### Scenario: An unrelated process is ignored

- **WHEN** a process started before the reservation, or outside the checkout and change directory, or still has its original parent
- **THEN** the scan does not report it

#### Scenario: The scan cannot complete

- **WHEN** the pinned host cannot list processes or determine a candidate's working directory or open files
- **THEN** Loop denies the clearance or settlement that requires the scan, keeps the claim and reports a process coverage blocker

#### Scenario: A Linux process is confirmed gone during the scan

- **WHEN** a Linux observation of a candidate's working directory or descriptors indicates absence and a bounded host check confirms the candidate PID is gone
- **THEN** Loop continues scanning the other candidates
- **AND** the host check accepts process absence only when procfs and the signal check use the same PID namespace

#### Scenario: A descriptor closes during the Linux scan

- **WHEN** a listed Linux descriptor disappears but the host can still establish coverage of the candidate's descriptor table
- **THEN** Loop skips that descriptor and checks the remaining entries
- **AND** a readable descriptor under either pinned root still ties the candidate to the checkout or change

#### Scenario: The Linux thread-group leader exits after the working directory is read

- **WHEN** a Linux candidate's descriptor listing is empty or a listed descriptor disappears and the candidate's descriptor table is unavailable while its PID remains present
- **THEN** Loop reports a coverage blocker

#### Scenario: Linux process coverage remains uncertain

- **WHEN** a Linux working-directory or descriptor observation is denied, fails unexpectedly, or is missing without enough evidence to classify the absence
- **THEN** Loop reports `Linux process coverage incomplete: pid=<n> operation=<cwd|fd-list|fd-link|fd-table> code=<errno|unknown>` with the observed values
- **AND** the coverage diagnostic omits the candidate's command, environment and file targets
