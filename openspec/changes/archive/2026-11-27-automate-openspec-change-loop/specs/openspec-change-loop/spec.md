# Spec Delta

## Purpose

Let a change owner explore an idea in a BB thread, hand off an agreed scope, and follow one OpenSpec change through independent checks and archive.

## ADDED Requirements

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
The loop SHALL give the plan author and read-only reviewer distinct child threads in the parent's workspace and reuse each across revision rounds.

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

### Requirement: Independent implementation verification
The loop SHALL assign Apply and Verify to distinct child threads in the parent's workspace. Each verification SHALL assess the agreed scope, the plan, implementation, and check evidence for the work being delivered.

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
The loop SHALL complete only after it confirms the named archive and rechecks that the implementation and main specs still match the verification and Sync evidence. The original instruction authorizes ordinary sync and archive within scope.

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
