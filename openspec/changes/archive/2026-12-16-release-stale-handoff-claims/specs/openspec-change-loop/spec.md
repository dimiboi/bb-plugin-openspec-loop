## ADDED Requirements

### Requirement: Release of stale claims at start

When another open handoff's claim refuses a start or preparation, Loop SHALL first check whether that blocker is stale. A blocker is stale only when Workflows reports a run in its resume chain as unknown in the handoff's project, or when its owning parent thread has been deleted. Loop SHALL release a stale blocker only when the history-free settlement proof passes, and SHALL then continue the request. No other operation SHALL release another parent's handoff.

#### Scenario: The blocker's run expired from Workflows

- **GIVEN** an open handoff claims a checkout, its bound run finished, and Workflows has since deleted that run
- **WHEN** another parent starts a change in that checkout and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released`, releases its claims, and the start proceeds under its usual checks

#### Scenario: The blocker's owner was deleted

- **GIVEN** an open handoff whose owning parent thread has been deleted, so that every worker it owned is deleted or settled; its runs may still exist
- **WHEN** any parent starts a change that the handoff's claim refuses and the history-free settlement proof passes
- **THEN** Loop closes the blocker as `stale-released` and the start proceeds

#### Scenario: The caller's own handoff is stale

- **GIVEN** the starting parent's own open handoff has a run that Workflows reports as unknown
- **WHEN** that parent starts a different change and the history-free settlement proof passes
- **THEN** Loop releases its earlier handoff as `stale-released` and the new start proceeds

#### Scenario: A blocker with an archived owner is not stale

- **GIVEN** an open handoff whose owning parent is archived and whose runs Workflows still reports
- **WHEN** another parent starts a change that the handoff's claim refuses
- **THEN** Loop refuses the start, keeps the claim, and tells the caller to unarchive that parent and close or resume the handoff there

#### Scenario: A stale blocker cannot be proven settled

- **WHEN** a blocker is stale but the history-free settlement proof fails
- **THEN** Loop refuses the start, names the blocking worker, terminal, process or coverage gap, and keeps the blocker and its claims unchanged

#### Scenario: A stale blocker has an archive intent

- **WHEN** a stale blocker has a recorded archive intent or holds a spec root
- **THEN** Loop does not release it, keeps the claim and hold, and directs the caller to the archive inspection route

#### Scenario: Only a definite unknown-run answer makes a run stale

- **WHEN** reading a run's stock history fails for any reason other than Workflows reporting that run as unknown, such as a timeout or an unavailable server
- **THEN** Loop treats the blocker as not stale and refuses the start with the ordinary conflict

#### Scenario: The blocker changes while the proof runs

- **WHEN** the blocker is resumed, bound, closed or given an archive intent after the proof starts and before the release commits
- **THEN** the release fails, the blocker keeps its newer state, and the start reports the current conflict

#### Scenario: Several stale blockers

- **WHEN** releasing one stale blocker reveals another stale blocker for the same start
- **THEN** Loop applies the same rule to each blocker in turn and stops at the first one it cannot release

### Requirement: Release of stale preparations

When an unpromoted brief preparation refuses a start or preparation, Loop SHALL treat it as stale only when its owning parent thread has been deleted. Loop SHALL release a stale preparation only after the detached-process scan finds nothing for its checkout and change directory, and SHALL then continue the request. Releasing it SHALL leave plan files in place and SHALL never close an admitted handoff.

#### Scenario: The preparing parent was deleted

- **GIVEN** an unpromoted preparation whose owning parent thread has been deleted
- **WHEN** another parent starts or prepares work that the preparation's claim refuses, and the detached-process scan finds nothing
- **THEN** Loop records the preparation as released with the stale reason, keeps its plan files, and the request proceeds

#### Scenario: A preparation with an archived or live owner

- **WHEN** the refusing preparation's owner still exists, archived or not
- **THEN** Loop refuses the request, keeps the preparation, and tells the caller to release it from its owning parent, unarchiving that parent first if needed

#### Scenario: A detached process is still working on the prepared change

- **WHEN** the preparation's owner was deleted but the detached-process scan reports a process or cannot complete
- **THEN** Loop keeps the preparation and refuses the request with the process or coverage blocker

### Requirement: Scope of history-based settlement coverage

The settlement requirements for the shared proof, including writer settlement and stock dispatch, corrective-send, automatic-retry and restart-continuation coverage, SHALL apply to every run Loop reaches by following `resumedFromRunId` from the bound run, up to the first run Workflows reports as unknown. The history-free settlement proof SHALL exempt only that run, the runs behind it, and every run of a handoff whose owner was deleted.

#### Scenario: Stock history no longer exists for a run

- **WHEN** Workflows reports one run in the handoff's resume chain as unknown, or the owner was deleted, and the history-free settlement proof passes
- **THEN** checkout release does not require stock dispatch, corrective-send, retry or restart-continuation evidence for that run, for any run behind it, or for the runs of a deleted owner, because their history cannot be read or reached and their pending work was removed, handed to a successor, or can no longer dispatch because its owner was deleted

#### Scenario: A run behind an unknown middle run is exempt because it has a successor

- **GIVEN** the owner exists, the chain is A <- B <- C with C bound, B is unknown, and A's history can still be read because Workflows pruned B before A
- **WHEN** the history-free settlement proof runs
- **THEN** C passes its history-based checks, B and A are exempt because A cannot be reached through B and a run that has a successor holds no corrective send, automatic retry or restart continuation that can still dispatch, and every worker the owner owns must still be settled

#### Scenario: An expired predecessor does not exempt a readable run

- **GIVEN** the owner exists, a predecessor run is unknown, and the bound run's history, or that of a run between the bound run and the unknown one, can still be read
- **WHEN** the history-free settlement proof runs
- **THEN** the bound run must still pass writer settlement and dispatch, corrective-send, retry and restart-continuation coverage from its history, and a gap there fails the proof

### Requirement: History-free settlement proof

For a handoff with an unknown run in its chain or a deleted owner, Loop SHALL prove settlement from current state instead of stock history. The proof SHALL cover every Workflows worker the owner owns, hidden and archived included, their terminals and recorded processes, and SHALL keep every claim when any check fails. It SHALL apply the history-based checks to each run reached before the first unknown run, and SHALL NOT read runs for a deleted owner.

#### Scenario: Every worker is settled

- **WHEN** each listed worker is idle, or ended its turn in error, with no queued work, pending interaction or active background task, every terminal on those workers has exited, no recorded process is live, and the detached-process scan finds nothing
- **THEN** the proof passes

#### Scenario: A deleted worker counts as finished

- **WHEN** a worker recorded for the handoff can no longer be found because its thread was deleted
- **THEN** the proof treats that worker as finished and checks the remaining workers

#### Scenario: A worker is still working

- **WHEN** any listed worker is running, starting, stopping, has queued work, a pending interaction or an active background task, or reports an uncertain status
- **THEN** the proof fails and names that worker and its state

#### Scenario: The owner was deleted

- **WHEN** the handoff's owner has been deleted and no worker listing, terminal or process check fails
- **THEN** the proof passes without reading any run, because a run can outlive its deleted owner but no such run, finished or non-terminal, can dispatch a corrective send, retry or restart continuation once the owner is deleted (confirmed on a stock server), so a failure to read a run cannot block it

#### Scenario: A run Workflows still knows is not settled

- **WHEN** the owner exists and any run the walk reaches before the first unknown run is not terminal or fails the history-based settlement checks
- **THEN** the proof fails and names that run and the unmet check

#### Scenario: Worker discovery is incomplete

- **WHEN** Loop cannot list every worker the owner owns, including archived workers, or the listing changes in a way that could hide a worker
- **THEN** the proof fails with a coverage blocker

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

- **WHEN** the pinned host cannot list processes or their open files
- **THEN** Loop keeps the claim and reports a process coverage blocker

### Requirement: Durable stale-released reporting

Loop SHALL report `stale-released` as a distinct closeout disposition for a handoff that a start released as stale, together with the reason, the releasing parent and the time. The handoff that start creates SHALL record each release as an automatic step. Retention of closed handoffs SHALL apply to a stale-released handoff.

#### Scenario: Inspect a stale-released handoff

- **WHEN** a parent that may inspect the released handoff asks for its status
- **THEN** status leads with `stale-released`, distinguishes it from `owner-closed`, `owner-resolved` and `confirmed-archive`, and keeps the original change, attempt, last recorded phase and evidence for 30 days after release

#### Scenario: The new handoff explains the release

- **WHEN** a start released one or more stale blockers before creating its handoff
- **THEN** the new handoff's automatic steps name each released handoff and the reason it was stale

#### Scenario: Late work for a released handoff

- **WHEN** a launch acknowledgement, assignment, clearance request, worker result, answer, resume or archive authorization arrives for a stale-released handoff
- **THEN** none can obtain write authority, change the handoff or submit work

## MODIFIED Requirements

### Requirement: Owner closure of a settled handoff

The owning parent SHALL be able to issue `bb openspec-loop close <handoff-or-run>` on explicit owner instruction. Loop SHALL release the parent and workspace claims only for an open handoff whose exactly bound attempt and every predecessor in its stock resume chain are proven settled before archive intent is recorded. This operation SHALL write only handoff metadata and SHALL never release an archive hold.

#### Scenario: Assessed Archive stopped before authorization

- **GIVEN** stock succeeded with a blocked Archive verdict after assessment, all work settled, no intent exists, and the change has since been directly archived and merged
- **WHEN** the owner closes by bound run ID
- **THEN** the same parent can start a different change in the same checkout and close issues zero workspace or spec writes
- **AND** the old handoff records the owner's choice, preserves the assessment and blocked result, and makes no archive confirmation

#### Scenario: Owner moves on from an unanswered decision

- **GIVEN** stock succeeded with a blocked Apply verdict and an unanswered authentication design decision, all work settled, and the checkout contains partial edits
- **WHEN** the owner closes by handoff ID
- **THEN** the same parent can start a different change in the same checkout with the partial edits intact
- **AND** the original decision remains unanswered and the Apply evidence and blocker remain accessible

#### Scenario: Stop and duplicate start while open

- **WHEN** the owner stops an eligible run and its execution settles
- **THEN** the handoff stays open, duplicate start returns the existing handoff, conflicting starts are refused, and the owner can explicitly resume under the existing resume rules

#### Scenario: Settlement cannot be established

- **WHEN** close encounters a pending or unbound submission or resume, a nonterminal or mismatched run, incomplete or conflicting execution history, or insufficient proof for a call, child, replacement worker or retry
- **THEN** it identifies the failed check and relevant run, call or worker, preserves ownership, and neither binds nor submits work
- **WHEN** any worker is active, pending, starting, stopping, queued for delivery or retry, or of uncertain status, or a known write-capable subprocess is live or cannot be verified settled on the pinned host
- **THEN** the owner receives the specific worker, queue or process blocker and conflicting starts still fail

#### Scenario: A competing control wins

- **WHEN** another parent or a worker attempts close
- **THEN** Loop denies the operation and preserves the handoff
- **WHEN** the owning parent requests close and resume reserves a replacement attempt or native authorization records intent first
- **THEN** the stale close fails and preserves the winning claim
- **AND** an unresolved intent continues to hold the physical spec root across checkouts and reload until ordinary archive proof or exact inspected owner resolution releases it

#### Scenario: A settled handoff shares a root with an intent holder

- **GIVEN** two owners have open handoffs for different changes in separate checkouts sharing one physical planning root, the first handoff settles without intent, and the second then records archive intent
- **WHEN** the first owner closes the settled handoff
- **THEN** its claims are released and its owner can start a different change on a different root
- **AND** after reload the first handoff reports `owner-closed`, close is refused for the second owner’s intent-holding handoff, and that hold blocks a fresh start targeting the shared root from the released checkout

#### Scenario: Late work after close

- **WHEN** close wins and an old stock launch, bind hint, assignment, provider retry, repeated clearance request, worker result, decision answer, resume, archive authorization or release arrives
- **THEN** none can obtain write authority, change either handoff, issue an archive command or submit a replacement

#### Scenario: An earlier worker still has pending work

- **GIVEN** the bound attempt is settled and a worker from any predecessor, including an attributed replacement, has a queued retry or active background work
- **WHEN** the owner requests close
- **THEN** close identifies the blocking run, call, worker, and activity when known and retains the claims
- **AND** a conflicting start is refused
- **WHEN** all relevant workers and previously authorized commands settle and the owner successfully closes the handoff
- **THEN** the same parent can start a different change in the same checkout

#### Scenario: Predecessor settlement evidence is unavailable or conflicts

- **WHEN** close encounters a missing, incomplete, nonterminal, cyclic, or conflicting predecessor chain or insufficient predecessor worker evidence, other than a run that Workflows reports as unknown
- **THEN** close identifies the unavailable or conflicting evidence and relevant run, call, or worker when known and retains the claims

#### Scenario: A run in the chain expired from Workflows

- **GIVEN** the bound run or a predecessor finished and Workflows now reports it as unknown in the handoff's project
- **WHEN** the owning parent requests close
- **THEN** close uses the history-free settlement proof in place of stock history and, if it passes, records `owner-closed` and releases the claims
- **AND** if the proof fails, close names the blocker and retains the claims

#### Scenario: An unresolved archive intent requires inspection

- **WHEN** the owner requests close for a handoff with an unresolved archive intent
- **THEN** close directs the owner to the existing archive inspection route and retains the claims and archive hold

#### Scenario: Terminal work has unconventional historical results
- **WHEN** all current and predecessor executions are positively accounted for and settled, but a historical verdict or phase route would fail a live transition check
- **THEN** ordinary close can release the claim and preserve the original results as evidence

