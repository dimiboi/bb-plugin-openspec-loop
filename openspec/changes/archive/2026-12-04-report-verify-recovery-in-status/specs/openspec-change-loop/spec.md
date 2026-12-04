# Spec Delta

## ADDED Requirements

### Requirement: Owner-visible recovery action after a failed Verify

For an open, bound handoff before archive with a failed live Verify and no accepted Verify verdict, owner status SHALL report the strict recovery action supported by current evidence or the blocker that prevents it. Assessing recovery SHALL preserve the handoff, claim, failure history and audit, and SHALL never submit work or accept risk.

#### Scenario: Proven settlement and matching Apply

- **WHEN** the owner requests status and the shared settlement proof and strict Verify-only checkpoint checks pass
- **THEN** status identifies the matching accepted Apply and shows `bb openspec-loop resume <handoff> --verify-only --json` with the actual handoff ID
- **AND** the checkout remains held pending owner action

#### Scenario: One missing exit requires the owner's decision

- **WHEN** one exact interrupted local command in the bound failed Verify meets the existing exception criteria and every other settlement and strict checkpoint check passes
- **THEN** status identifies the failed run, call, archived worker, pinned host, command ID, command line, cwd, linked stopped task and execution family
- **AND** it says termination of the full process family and the end of write activity remain unproven
- **AND** it shows the existing Verify-only command with the actual handoff, failed-run and command IDs and an empty `--risk-acceptance ''` value, with instructions for the owner to supply their own rationale
- **AND** running the displayed template unchanged is rejected without recording an audit or submitting work
- **AND** the original missing exit and stock errors remain visible, with no acceptance recorded

#### Scenario: Another blocker takes precedence

- **WHEN** a known writer or retry remains, evidence is incomplete or ambiguous, or the accepted checkpoint no longer matches
- **THEN** status reports the relevant blocker and withholds both strict recovery actions
- **AND** a known writer retains its available run, call, worker and task or process details so the owner can settle it and recheck
- **AND** a settled input mismatch directs the owner to the applicable ordinary resume or decision path

#### Scenario: Known writer and unavailable exception witness

- **WHEN** a known writer remains and the interrupted command witness is absent or ambiguous
- **THEN** status identifies the implicated run, call, worker and available task, terminal session or process details even if ordinary settlement stops at a worker state error
- **AND** status withholds both strict recovery actions

#### Scenario: Inspection preserves the decision boundary

- **WHEN** the owner inspects an eligible handoff repeatedly with unchanged evidence
- **THEN** status reports the same action and leaves the attempt, claims, recorded exception and submission count unchanged
- **AND** any later resume checks the evidence again and requires the owner's explicit text for a new exception

#### Scenario: Durable handoff evidence changes during inspection

- **WHEN** the durable handoff evidence changes during assessment, including closure, intent, decisions or audit, while the bound run and attempt remain the same
- **THEN** status withholds the recovery advice computed from the earlier evidence and shows recovery advice only if a fresh assessment supports it

#### Scenario: Existing handoffs use retained evidence

- **WHEN** the owner inspects a handoff created before this status feature
- **THEN** the same criteria apply to its retained evidence, with a specific blocker when coverage cannot be established
- **AND** any existing acceptance continues to appear as its original audit without prompting for a second exception
