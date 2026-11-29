# openspec-change-loop Specification

## Purpose

Let a change owner explore an idea in a BB thread, hand off an agreed scope, and follow one OpenSpec change through independent checks and archive.

## Requirements

### Requirement: Explicit handoff from exploration
The loop SHALL start only on the owner's instruction to run a named change through archive, with its agreed scope and acceptance criteria available to the workers.

#### Scenario: Exploration includes a probe
- **WHEN** a focused probe returns evidence during exploration and the owner continues discussing scope
- **THEN** the parent can use that evidence without the loop creating a change or dispatching a plan author

#### Scenario: Owner starts a run
- **WHEN** the owner starts a new named change from a parent thread with a usable OpenSpec environment
- **THEN** the parent skill invokes the trusted BB CLI and returns a run identifier without requesting a second confirmation
- **AND** the parent can inspect progress while the plan author begins in that environment

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open
- **THEN** the plugin returns the existing run without starting another writer
- **AND** a conflicting request for the same parent, checkout, or named change in the same planning root identifies the conflict and preserves existing work

### Requirement: Supported planning and implementation locations
The loop SHALL operate on a pinned implementation checkout and a writable OpenSpec planning root using the built-in `spec-driven` schema contract.

#### Scenario: A store has no declared implementation repository
- **WHEN** the planning root is a store and OpenSpec cannot identify its implementation repository
- **THEN** the owner explicitly selects the pinned checkout before a worker can make workspace edits
- **AND** the loop checks the store's write access separately from the checkout's

#### Scenario: A root or schema is unusable
- **WHEN** the declared implementation repository differs from the pinned checkout, a required root is outside the worker's writable scope, or the schema does not support the expected task or delta layout
- **THEN** the loop reports the blocker before making workspace edits

### Requirement: Worker permissions
The loop SHALL use BB's inherited effective permission policy and give each assignment only the work authorized for that phase. It SHALL reject a checker verdict when the check changes its recorded inputs.

#### Scenario: The parent uses auto
- **WHEN** the owner starts from a Codex parent using `auto`
- **THEN** ordinary worker turns and retries use BB's inherited `auto` policy

#### Scenario: An action is outside the assignment
- **WHEN** a worker needs an action outside its authorized scope
- **THEN** the worker reports it to the parent before attempting it, even when the effective permission policy would allow it

#### Scenario: A checker may have modified its inputs
- **WHEN** a read-only checker returns and its recorded inputs have changed during its turn
- **THEN** the loop discards the verdict, surfaces the unexpected changes, and pauses if the checker may have made them

### Requirement: Independent plan review
The loop SHALL give the plan author and read-only reviewer distinct child threads in the parent's workspace and reuse each across revision rounds. Review SHALL accept a clean verdict only with zero findings, including when consuming a saved result.

#### Scenario: Plan requires revision
- **WHEN** the reviewer reports actionable findings against the current artifacts
- **THEN** the original author receives the findings and the original reviewer reads the revised artifacts
- **AND** Apply begins only after the schema prerequisites are satisfied, the change validates, and the reviewer explicitly clears that version

#### Scenario: Propose is interrupted after creating the change
- **WHEN** a stopped or interrupted Propose attempt has created the change directory and the loop can verify that the directory belongs to that attempt
- **THEN** the original author completes the remaining planning artifacts from the existing work before Review

#### Scenario: Ownership of an existing proposal is uncertain
- **WHEN** the loop cannot verify that an existing change directory belongs to the interrupted proposal attempt
- **THEN** the loop pauses and asks the owner to resolve the discrepancy before editing the directory

#### Scenario: The target checkout changes during Review or before Apply starts
- **WHEN** the checkout, reviewed plan, or relevant main-spec baseline changes during Review or before the initial Apply receives writer clearance, including after BB admits the queued turn
- **THEN** the reviewer checks the current inputs before Apply can edit the workspace

#### Scenario: Review reports clean with a finding

- **WHEN** the reviewer submits a clean verdict with a finding, or the coordinator encounters that combination in an unconsumed saved Review result after restart
- **THEN** Apply remains ineligible and the reviewer can correct the result for the current inputs
- **AND** a clean Review with zero findings can clear the plan without a verification check list

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct child threads in the parent's workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered. A clean Verify SHALL have zero findings and at least one check containing a non-whitespace character, both at submission and when a saved verdict is consumed.

#### Scenario: Tests pass with an unresolved defect
- **WHEN** tasks are checked and tests pass but the verifier finds an unmet requirement
- **THEN** the original implementer receives the finding and the original verifier checks the resulting work before sync can begin

#### Scenario: Inputs change after a verdict
- **WHEN** reviewed plan content or verified implementation content changes before its verdict is consumed, including staged, unstaged, or relevant untracked files
- **THEN** the affected independent check runs again on the current inputs before the loop advances

#### Scenario: The plan changes after implementation starts
- **WHEN** a requirement, design decision, or task meaning changes after Apply starts, even if the affected tasks are already checked
- **THEN** the loop returns material scope changes to the owner and reopens plan review
- **AND** the implementer revisits the affected completed tasks under the revised and independently cleared plan before the verifier checks the result

#### Scenario: Verify submits an invalid clean verdict

- **WHEN** the verifier reports clean with a finding, an empty checks list, or only whitespace in the checks
- **THEN** the loop explains the invalid result and the verifier can correct it before Sync becomes eligible

#### Scenario: An invalid saved Verify verdict survives restart

- **WHEN** the coordinator recovers a pending clean Verify result with findings or without a nonblank check
- **THEN** the loop withholds Sync and returns the verdict to the verifier for correction
- **AND** a corrected findings result enters the existing repair round, while a corrected clean result with a nonblank check can advance once the freshness checks pass

### Requirement: Decisions in the change thread
The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption.

#### Scenario: Worker needs fresh authorization
- **WHEN** a worker needs a new external write, additional permission, or a material scope decision
- **THEN** the parent identifies the requested action, why it is needed, and how the owner can answer
- **AND** a scope answer applies only to the exact pending run, attempt, and decision

#### Scenario: BB presents a native question
- **WHEN** a worker is waiting on a question presented through BB's native interaction flow
- **THEN** the parent links to the original interaction and the loop waits for BB's recorded resolution
- **AND** BB delivers the owner's answer to the waiting worker turn

#### Scenario: BB presents a permission interaction
- **WHEN** BB presents a native approval for a worker action
- **THEN** the parent links to that original approval and the loop waits for BB's resolution

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** successive attempts return the same unresolved finding against unchanged inputs, or the bounded review budget is exhausted
- **THEN** the parent receives the outstanding findings and can decide whether to continue, change direction, or stop

### Requirement: Run control and recovery
The owner SHALL be able to inspect, stop, and explicitly resume their run through the trusted BB CLI in the parent thread. The parent skill SHALL invoke mutating controls on the owner's instruction. Recovering a run SHALL preserve accepted results, outstanding decisions, and worker assignments.

#### Scenario: Inspect a running or paused change
- **WHEN** the owner requests status
- **THEN** the result identifies the change, phase, attempt, responsible child, latest outcome, and any blocker or pending decision

#### Scenario: Stop while work is active
- **WHEN** the owner stops a run
- **THEN** the plugin fences new dispatch, reconciles in-flight sends and spawns, cancels loop-owned queued assignments and retries, and requests worker interruption
- **AND** the workspace remains claimed until all loop-owned work is confirmed quiescent, after which an authorized resume can reacquire ownership and reconcile partial work and outstanding decisions

#### Scenario: A worker or another parent attempts to control the run
- **WHEN** a mutating command comes from a registered role worker or targets a run owned by another parent
- **THEN** the existing run and workspace are unaffected

#### Scenario: Reload or duplicate completion
- **WHEN** the plugin reloads with an active child, or a delayed or duplicate result arrives
- **THEN** the plugin reconciles the recorded attempt with the child and workspace and consumes only the expected outcome once
- **AND** uncertain execution is surfaced before retrying a write or starting a second worker for it

#### Scenario: A writer turn is delivered again or out of order
- **WHEN** a queued, resent, or retried writer turn begins
- **THEN** it obtains clearance for the current assignment and current workspace inputs before editing
- **AND** if a retry's lineage cannot be established, the loop reconciles the earlier work before issuing a fresh assignment

#### Scenario: A writer reports while background work is active
- **WHEN** a writer reports completion and its turn settles while a known write-capable subprocess remains live or uncertain
- **THEN** the loop retains the workspace claim and waits for the work to settle before advancing or releasing ownership

### Requirement: Verified sync and archive
The loop SHALL complete only after it confirms the named archive and rechecks that the implementation and main specs still match the verification and Sync evidence. The original instruction authorizes ordinary sync and archive within scope. Verify SHALL bind the named change’s staged entries in a separate Git planning store through delivery. Immediately before recording completion and releasing claims, the loop SHALL reconfirm the move for every supported evidence version.

#### Scenario: Sync then archive
- **WHEN** the verified change has complete tasks and applicable deltas
- **THEN** the implementer syncs them, confirms their effects while the change is active, and archives once
- **AND** the parent receives the archive path, verification evidence, main-spec outcome, and Git status, including any uncommitted work

#### Scenario: The plugin reloads before the final report reaches the parent
- **WHEN** completion is recorded and the plugin reloads before final report delivery, including while the report is queued behind an active parent turn
- **THEN** the loop recovers the saved report and reconciles its original delivery in the parent thread
- **AND** an already queued or delivered report is reused and its status remains inspectable

#### Scenario: Already synced or no delta
- **WHEN** all expected delta effects already exist or OpenSpec recognizes an explicit spec omission with no delta files
- **THEN** closeout records that evidence and proceeds to archive without requesting a routine confirmation

#### Scenario: The archive destination is occupied before Sync
- **WHEN** the host-resolved archive destination already exists before Sync
- **THEN** the loop reports the collision and performs no main-spec writes

#### Scenario: Sync is interrupted across multiple capabilities
- **WHEN** a Sync attempt writes only some of its expected capability updates before interruption
- **THEN** recovery verifies complete effects and unrelated content against the original baseline and continues only unapplied, unchanged capabilities
- **AND** an unexpected file state blocks further writes until reconciled

#### Scenario: Main specs change after Sync
- **WHEN** main specs change between the recorded Sync result and Archive, including in a separate store
- **THEN** the loop blocks Archive until the changes have been reconciled against the current verification and Sync evidence

#### Scenario: Delivery evidence drifts after the archive move
- **WHEN** the archive is confirmed but the implementation or main specs have changed before completion, including during lost-response recovery
- **THEN** the parent receives the archive path and the evidence discrepancy
- **AND** the loop leaves the archive in place and keeps delivery pending reconciliation

#### Scenario: Archive cannot safely complete
- **WHEN** a delta set is unresolved, required tracking inputs are unavailable, work is incomplete, or a conflicting archive destination remains
- **THEN** the loop reports the discrepancy and keeps the active change available for correction

#### Scenario: Delivery ends at archive
- **WHEN** the owner authorized the ordinary run through archive
- **THEN** the loop leaves Git commits, pushes, merges, and BB child-thread archival to separate instructions

#### Scenario: Only the staged tasks change before Sync

- **GIVEN** Verify cleared a change in a separate Git planning store
- **WHEN** the staged copy of its `tasks.md` changes before Sync while its working copy stays byte-identical
- **THEN** the coordinator requires fresh Verify before Sync can proceed

#### Scenario: A staged-only edit occurs after a worker receives clearance

- **WHEN** staged entries for the verified change drift after Sync write or Archive launch clearance and before the worker executes the granted command
- **THEN** the stale Sync command leaves the main spec untouched and the stale Archive launcher starts zero OpenSpec archive processes

#### Scenario: Staged plan evidence changes after the move

- **WHEN** the move is confirmed and staged entries for this change differ from Verify in the separate store at delivery
- **THEN** the parent receives the archive path and index discrepancy, the claims remain held, and completion stays pending

#### Scenario: An independently claimed sibling stages its own plan

- **WHEN** a peer stages a change under its own claimed directory in the same store while this change's verified inputs remain stable
- **THEN** this change's Verify receipt remains valid through Sync, Archive and final delivery under the existing shared-store coordination rules

#### Scenario: Move evidence changes during final validation

- **WHEN** the active path reappears, even as an empty directory, or the recorded archive no longer matches the verified artifacts after initial move confirmation and during final validation
- **THEN** the final check detects the discrepancy under every supported evidence version
- **AND** the loop retains the recorded archive path and claims, reports the discrepancy to the parent, and withholds completion and further archive moves

#### Scenario: Delivery resumes from an older receipt

- **WHEN** an interrupted closeout uses an older evidence format
- **THEN** the existing rules for fresh Verify, safe Sync recovery, historical proof and post-move reconciliation apply to its original receipts
- **AND** delivery can complete once when those rules pass and the final check confirms the active path is absent and the same archive matches the verified artifacts

### Requirement: Archive destination across worker calendars

The loop SHALL use the workspace host's calendar for host and worker Sync destination checks and new Archive invocations. Each new invocation SHALL claim its live grant once through the native BB worker tool, use the pinned planning root, and require quiescence and move evidence tied to that grant before delivery.

#### Scenario: Worker shell and workspace host have different local dates

- **WHEN** the worker's default time zone shows a different date and only that default-zone destination is occupied
- **THEN** Sync checks use the host calendar through the final write check and Archive runs with that calendar under normal worker permissions and OpenSpec validation, skipping spec updates and moving the change once
- **AND** the parent receives the confirmed destination after delivery checks succeed

#### Scenario: Destination collision before Sync

- **WHEN** the host-calendar destination already exists before Sync
- **THEN** the loop reports the collision before writing any main spec

#### Scenario: Midnight rollover

- **WHEN** the host date changes during closeout
- **THEN** the loop and OpenSpec check the applicable destinations in the pinned zone and refuse a collision detected by the launcher or OpenSpec's final collision check
- **AND** after a successful move and loss of the worker response, retained proof of the original invocation lets recovery credit its destination and complete delivery once

#### Scenario: A registered store changes during launch

- **WHEN** the shared registration is remapped after the final worker-side root check
- **THEN** Archive uses the validated mapping and leaves the change at the other root untouched

#### Scenario: Store identity disappears during setup

- **WHEN** the registered store loses its identity during private registry setup
- **THEN** the setup does not recreate it, no planning-root write occurs, and the missing identity is reported

#### Scenario: Worker shell loopback is blocked

- **WHEN** a worker can use the native BB tool and run OpenSpec under inherited permissions but its shell cannot reach the BB CLI
- **THEN** the worker obtains the one-time launch command through the native tool and runs Archive without additional permissions

#### Scenario: Native approval delays the shell launch

- **WHEN** BB holds the claimed command for permission approval and admits it later, including on a later host date
- **THEN** the loop waits under the existing permission policy without expiring the grant or issuing a replacement
- **AND** the launcher rechecks the pinned root, original Verify and Sync evidence, and the current host-calendar destination before starting OpenSpec
- **AND** a collision at that destination or changed inputs blocks launch

#### Scenario: BB refuses admission of the exact shell command

- **WHEN** BB evidence proves the original shell submission was denied or cancelled before admission
- **THEN** the loop preserves the native permission outcome and retires the unused launch permit before releasing either claim or issuing a fresh grant
- **AND** replay of the old launcher starts no Archive process even with its prepared scratch still present
- **AND** the loop holds both claims if invalidation cannot be confirmed
- **AND** a denial or cancellation that cannot be tied to pre-admission leaves settlement unresolved

#### Scenario: Replayed setup recreates the retired launch paths

- **WHEN** replayed setup after cleanup reuses a scratch or permit path or filesystem ID
- **THEN** the replacement has a fresh setup identity and the old launcher starts zero Archive processes
- **AND** a valid launcher must verify the scratch and permit from its claim through the one-use consumption step before it starts OpenSpec

#### Scenario: Stop races the claim or a delayed shell

- **WHEN** Stop fences the assignment while a claim or shell launch is still pending
- **THEN** any unconsumed grant is revoked and its claim yields no command
- **AND** if a native claim already reserved a command, the loop requests interruption through BB and holds both claims until the shell submission and any child are accounted for, including when approval is pending
- **AND** the command is issued for one foreground launch in its assigned turn and the launcher refuses replay

#### Scenario: An interrupted child may still be running

- **WHEN** Stop interrupts a consumed grant and the launcher exits before the child can be accounted for
- **THEN** Stop retains both claims across reload and keeps competing closeout blocked until positive child settlement
- **AND** the parent can record verified quiescence through the existing process settlement operation

#### Scenario: A proven non-launch or pre-move refusal leaves the original change intact

- **WHEN** settled evidence proves non-launch or a supported pre-move validation, incomplete-task, or collision refusal, and the correction restores or preserves the original approved active change and post-Sync evidence
- **THEN** the loop accepts fresh clearance on authorized Resume after the existing checks and pending decisions are resolved

#### Scenario: A correction changes the originally approved evidence

- **WHEN** the worker's previous invocation has settled without moving the change but a correction leaves verified artifacts, implementation, or post-Sync evidence changed
- **THEN** Archive stays pending and reports the mismatch against the original receipts without granting another launch

#### Scenario: The host confirms the move after loss of a worker response

- **WHEN** a settled invocation leaves the active path absent and the host finds the original directory and verified artifacts at a unique destination within the invocation's saved bounds that was absent at claim
- **THEN** recovery confirms the move and completes delivery once after the existing checks pass, even with incomplete command telemetry and no assignment result

#### Scenario: An occupied destination is cleared before delayed launch

- **WHEN** the current destination was occupied at claim, clears before launch, and the settled invocation's complete success record names it
- **THEN** recovery checks that the original active path is absent and the named canonical archive matches the verified artifacts before crediting the move
- **AND** if the exact success proof is missing, the occupancy recorded at claim keeps delivery pending even if the destination now matches

#### Scenario: Identity proof is missing

- **WHEN** the archived directory does not retain a reliable source identity and retained exact-command evidence cannot establish the move
- **THEN** delivery remains pending even if a well-formed worker-writable outcome file claims success

#### Scenario: Earlier worker moved under a different date

- **WHEN** retained command evidence links a successful OpenSpec result naming a different dated destination to the exact granted earlier invocation
- **THEN** the loop checks that the active change is absent and that the named directory belongs to the pinned archive layout and contains the verified artifacts
- **AND** finalization, Stop, and shared-store lookup reuse the persisted proof, with delivery proceeding only after the remaining checks pass

#### Scenario: An older v5 or v6 run has its original checked destination

- **WHEN** a settled pre-upgrade v5 or v6 attempt has a matching archive at the exact recorded destination and complete delivery evidence, with no usable command event
- **THEN** recovery uses the existing saved-destination checks and completes delivery once
- **AND** that compatibility path supplies no authority for a different dated destination

#### Scenario: Only an identical candidate or incomplete command evidence remains

- **WHEN** the outcome is uncertain, including an interrupted launch without sufficient move or safe-retry evidence, or a legacy move with only a pre-existing or later identical directory as a lead
- **THEN** delivery stays pending, the parent receives the missing or conflicting evidence, and recovery issues zero Archive commands
- **AND** for a legacy grant, the owning parent can submit a reference to a retained command record with the destination still unknown

### Requirement: Post-move delivery from version 3 evidence

The loop SHALL reconcile an already-moved version 3 run using its saved Verify and Sync records and independently checkable evidence for any required historical fact missing from them. It SHALL persist reconciliation gaps across interruptions, preserve owner decisions, and use the existing completion report.

#### Scenario: Original evidence covers the pinned layout

- **WHEN** the exact move, archived plan, implementation, expected Sync effects, and applicable index state match the original records and the live spec tree matches the saved version 3 post-Sync tree including modes
- **THEN** recovery records the evidence used and completes delivery once, including after Stop, reload and Resume
- **AND** an unchanged rewrite can pass using the saved mode-bearing tree without per-file expected modes, with zero Sync writes and zero additional Archive moves

#### Scenario: Stock v3 evidence leaves historical ownership unknown

- **WHEN** an unchanged run has ordinary stock v3 records and the live specs belong to the implementation worktree, but the historical owner is unproven
- **THEN** recovery reports the missing ownership proof and keeps delivery pending even when the recorded implementation index and post-Sync tree match

#### Scenario: Specs belong to a separate Git worktree

- **WHEN** the actual worktree owning the specs has an index outside the v3 implementation index, including a nested worktree at the specs path
- **THEN** the loop requires its staged entries at both Verify and post-Sync to match each other and the live entries
- **AND** matching post-Sync and live entries leave delivery pending if Verify proof is missing or records different staged entries

#### Scenario: A required fact cannot be established

- **WHEN** proof of historical Git ownership or absence, staged entries, or an explicitly required intended permission mode is unavailable or the live evidence conflicts, including a mode-only change
- **THEN** recovery preserves the archive and reports the fact and checkpoint, the accepted source if one could exist, and that delivery remains pending

#### Scenario: Parent supplies evidence after Stop and reload

- **WHEN** the owning parent submits checkable historical evidence for a durable pending gap after Stop and reload
- **THEN** the loop records it against the same gap for use on authorized Resume and preserves any unanswered post-move decision or rejection
- **AND** stale or duplicate submissions cannot authorize a move, override a decision, or create a second completion report

### Requirement: OpenSpec skill selection by worker phase

The loop SHALL invoke the installed OpenSpec skill for the assigned phase with the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment assigned by the coordinator.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** the coordinator spawns a child or sends a new assignment to an existing child
- **THEN** the child receives the skill selection and named change specified below
- **AND** each new round carries the findings, decisions and authorized work relevant to its phase

| Phase | Skill |
| --- | --- |
| Propose | `/openspec-propose` |
| Revise | `/openspec-update-change` |
| Apply | `/openspec-apply-change` |
| Verify | `/openspec-verify-change` |
| Sync | `/openspec-sync-specs` |
| Archive | `/openspec-archive-change` |

#### Scenario: Plan review or re-review is due

- **WHEN** an author submits a proposed or revised plan
- **THEN** the independent reviewer receives the brief and a read-only plan review assignment and returns findings or clearance for that version

#### Scenario: A skill is unavailable

- **WHEN** the selected worker environment cannot invoke the required skill
- **THEN** the loop identifies the phase and missing skill before that worker makes changes

#### Scenario: A retry or reload occurs during closeout

- **WHEN** a Sync or Archive assignment is retried or recovered
- **THEN** the coordinator reconciles the original attempt and grants only outstanding work to the cleared worker
- **AND** Sync uses the authorized pending deltas and Archive credits a confirmed move once, including when the earlier response was lost

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the original implementer and then to the original verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Apply may update existing task checkboxes to record completion.

#### Scenario: All tracked tasks are complete when Verify finds defects

- **WHEN** Verify reports in-scope defects with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the original verifier receives the findings to recheck

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds a remaining or new defect
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Sync becomes eligible only after the verifier independently reports a clean result for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer reports the required decision before editing the plan and the coordinator obtains the owner's decision and independent review of any revised plan

### Requirement: Explicit intake of an existing plan

The parent SHALL be able to hand a named active plan to Loop for review through archive with one explicit instruction. Intake SHALL require complete planning artifacts and strict validation of the captured plan using its captured configuration and canonical main specs. Every file in the change tree SHALL be capturable as a regular file. The selected tracking file SHALL contain at least one counted checkbox, each corresponding to a described, unchecked task from that file.

#### Scenario: Owner hands over a ready plan
- **GIVEN** a supported plan prepared using OpenSpec in the parent's checkout or selected planning store
- **WHEN** the owner instructs the parent to run that existing plan through archive
- **THEN** the parent returns a run ID and independent Review is the first worker assignment
- **AND** the assignment identifies the selected artifacts and carries the owner's original instruction, including constraints, as the brief

#### Scenario: Provider has all workflows except Propose
- **WHEN** the provider offers Update Change, Apply, Verify, Sync Specs and Archive but lacks Propose
- **THEN** an eligible existing plan can enter Review, and ordinary start reports the missing Propose workflow

#### Scenario: Plan cannot enter Review
- **WHEN** the selected change is missing, archived or fails an intake requirement, or its resolved location, directory identity, plan digest or main-spec baseline differs at the end of validation
- **THEN** start explains the reason, leaves the workspace untouched, dispatches no worker, and retains no new run claim
- **AND** a capture failure names the offending path, and a mismatch in a readable tracking file reports the file, its counted checkboxes and its number of described tasks

#### Scenario: Ordinary start encounters a plan
- **WHEN** ordinary start encounters an existing change directory without a matching open run
- **THEN** it rejects the request without implicitly taking ownership of that plan

### Requirement: Ownership and review of a handed-off plan

Loop SHALL bind first Review clearance to the plan and canonical main-spec baseline used for strict validation, including across peer Sync waits and resume. Loop SHALL apply the existing exclusivity and review freshness rules before allowing Apply. For an external plan, the first Revise SHALL create the designated Loop author. For an ordinary start, the Propose child SHALL remain the designated author.

#### Scenario: Duplicate or conflicting intake
- **WHEN** the same parent repeats the same instruction and options for its open run, concurrently or after Revise has changed the artifacts
- **THEN** it gets the same run ID and at most one first Review assignment
- **AND** a conflicting request or a competing parent claiming the checkout or change cannot displace the owning run

#### Scenario: Handoff mismatch before first Review dispatch
- **WHEN** Loop detects a mismatch with the accepted handoff before sending the first Review assignment
- **THEN** Loop pauses with the reason and withholds the assignment

#### Scenario: Handoff mismatch after dispatch
- **WHEN** the first reviewer receives the assignment and requests clearance before reading the plan, and the live inputs no longer match the handoff
- **THEN** Loop denies clearance and pauses with the reason, and the reviewer leaves the plan unread

#### Scenario: Review requests edits to an externally authored plan
- **WHEN** the independent reviewer reports actionable findings
- **THEN** the designated Loop author revises the existing artifacts and the same reviewer assesses the revision
- **AND** subsequent rounds reuse both children, and first Apply requires a clean review with tracking still eligible

#### Scenario: A prior review becomes stale
- **WHEN** the plan or other reviewed inputs change after a clean Review and before the first Apply receives write clearance
- **THEN** the changed inputs require fresh independent Review before implementation edits can begin

#### Scenario: Restart after accepting the handoff
- **WHEN** BB restarts after the handoff is recorded but before the first Review settles
- **THEN** Loop reconciles the existing run and its Review assignment using the recorded handoff, preserving the plan and any existing worker

### Requirement: Closeout commands run in the worker environment

The packaged plugin SHALL issue Sync, Archive setup and Archive launch commands that a cleared worker can execute verbatim in a fresh supported shell with its existing permissions, Node, Python 3, Git and OpenSpec. Host staging and worker execution SHALL operate independently of PowerShell. Execution SHALL be independent of the plugin installation and source checkout on the worker.

#### Scenario: A worker receives a pending Sync update

- **WHEN** the worker runs the granted command for one pending main spec and the verified inputs and destinations still pass the closeout checks
- **THEN** the command applies the expected update at the authorized path and preserves the other main specs

#### Scenario: A worker runs Archive setup and the claimed launch

- **WHEN** the worker runs the setup command after verified Sync, claims the resulting permit and runs the issued launch command in a fresh shell with valid inputs
- **THEN** OpenSpec moves the named change once under the pinned planning root to the destination for the current date in the pinned host time zone
- **AND** the coordinator can confirm the move against its saved grant and delivery evidence

#### Scenario: A worker replays a consumed launch command

- **WHEN** the same launch command runs again after its one-use permit has been consumed
- **THEN** it reports refusal and starts zero additional OpenSpec archive processes

#### Scenario: Windows launches a large grant

- **WHEN** a cleared Windows worker executes each packaged grant using its available Node and Python runtimes, including Sync of a spec larger than the Windows process command-line limit
- **THEN** the entire launch command line fits within the platform limit independently of the program and spec size
- **AND** the worker performs the authorized update, setup or one-use launch with its existing permissions against the pinned workspace

#### Scenario: The staged program or inputs change before execution

- **WHEN** a staged Windows grant is missing or its bytes differ from the issued grant
- **THEN** the worker reports failure before any main-spec write, permit consumption or OpenSpec archive invocation

#### Scenario: Approval or reload delays a staged grant

- **WHEN** a valid grant is awaiting admission across a delay or plugin reload
- **THEN** the original launcher and staged bytes remain usable for the original assignment, subject to its existing clearance, evidence, calendar and revocation checks
- **AND** the host cleans up that grant's temporary files after settlement and preserves files needed by other outstanding grants

### Requirement: Worker thread titles at creation

When creating a worker, the loop SHALL set its title to the capitalized role, one space, a middle dot (U+00B7), one space, and the run’s exact change name. This display format SHALL apply only at creation and SHALL preserve lowercase role identifiers and existing worker bindings.

#### Scenario: New workers for a named change

- **WHEN** the loop spawns a worker for the change `add-search`
- **THEN** its title exactly matches the entry for its role in the following table

| Role identifier | Spawn title |
| --- | --- |
| `author` | `Author · add-search` |
| `reviewer` | `Reviewer · add-search` |
| `implementer` | `Implementer · add-search` |
| `verifier` | `Verifier · add-search` |

#### Scenario: Reuse a worker created under the previous format

- **WHEN** the loop dispatches another assignment to a bound reviewer titled `OpenSpec reviewer · add-search`
- **THEN** that same thread receives the assignment and retains its title.
