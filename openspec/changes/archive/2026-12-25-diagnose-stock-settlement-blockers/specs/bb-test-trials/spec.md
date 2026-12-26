# Stock settlement diagnostics delta

## ADDED Requirements

### Requirement: Settlement blockers in focused stock cases
The stock runner SHALL end the Archive waits in `archive-dispatch` and `apply-drift` when a genuine report shows an unresolved hard settlement blocker on the current run in the case's verified lineage. The runner SHALL preserve each case's expected outcome and SHALL issue no corrective command in response to a blocker.

#### Scenario: Verify cannot dispatch Archive
- **WHEN** `archive-dispatch` expects failed Archive dispatch and its linked Verify succeeds in stock but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Verify and retains failed Archive dispatch as the expected outcome

#### Scenario: The resumed attempt cannot progress past Revise
- **WHEN** `apply-drift` resumes the answered Apply run and its linked Revise succeeds in stock but reports `settlement` with the checkout held and no proven successor
- **THEN** the wait fails promptly as blocked at Revise and retains confirmed Archive with checkout release as the expected outcome

#### Scenario: Progress or an unrelated report appears during a wait
- **WHEN** the runner observes `settling` progress, a transient worker gate error, an injected or unrelated report, or a blocker superseded by a proven successor in the expected lineage
- **THEN** those observations alone neither fail nor satisfy the wait, and the original deadline remains in effect
- **AND** a successor can supersede a blocker only with a matching Loop binding, its own attempt and the exact stock predecessor
- **AND** incomplete or conflicting lineage cannot satisfy the wait, and optional evidence failure cannot replace a known blocker
- **AND** a partial trace can establish a blocker, but success requires a complete read within the trace size limit

#### Scenario: The focused stock controls reach their expected outcomes
- **WHEN** the case reaches its expected outcome on the verified run chain
- **THEN** `archive-dispatch` requires `failedDispatch` with zero Archive calls and a held checkout
- **AND** `apply-drift` requires a genuine successful Archive report after the explicit resume with archive confirmation, checkout release and one native archive invocation
- **AND** a held Archive reporting `settling` can reach success through a later release report for the same run and attempt
- **AND** `close-archive` requires the saved Archive escalation for the current accepted call and bound run before the fixture move, then successful owner closure and release before any idempotent close control

### Requirement: Focused stock failure evidence
For a failed focused stock case, the runner SHALL preserve the first failure and emit a compact, allowlisted summary with the cleanup result. Evidence collection SHALL use bounded, passive observations and keep evidence at failure distinct from later observations.

#### Scenario: Explicit close encounters a process scan denial
- **WHEN** `close-archive` records the expected Archive escalation and its explicit close fails with an `EACCES` denial reading a Linux process's working-directory link during settlement
- **THEN** the runner reports the command failure with the checkout held and the Archive escalation as prior progress
- **AND** it preserves the nonzero result and never repeats close in response to the failure

#### Scenario: A stock case fails with incomplete evidence
- **WHEN** a focused case fails and some trace or history observations are incomplete, unavailable or arrive after failure
- **THEN** the summary gives the case, wait or command, expected result, last attributable phase and stock status, checkout release state, failure category and cleanup status
- **AND** an unreadable poll preserves the last verified progress and marks the current trace unavailable
- **AND** a timeout names the wait that expired, and a fixture move failure retains the preceding Archive escalation
- **AND** it reports absence only where coverage is complete and keeps secondary collection and teardown errors from replacing the first failure
- **AND** legacy procfs denials and structured Linux process coverage errors supply only optional allowlisted operation and error-code context
- **AND** neither output stream contains raw diagnostics, transcripts, credentials, local paths, PIDs or private identifiers, including when a setup subprocess fails
