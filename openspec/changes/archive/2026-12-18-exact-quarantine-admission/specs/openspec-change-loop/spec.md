## MODIFIED Requirements

### Requirement: Worktree ownership boundary
Within a single BB plugin database and host, Loop SHALL use its durable handoff as its checkout claim and allow at most one open claim per canonical Git worktree root. Separate plugin databases and separate hosts are independent. Ownership coordinates canonical path identities within that boundary.

#### Scenario: Planning roots and checkout roots have different scopes
- **WHEN** separate linked worktrees target different active changes in one supported physical planning store
- **THEN** the worktree claims can coexist, and the shared physical main-spec hold still serializes native Archive authorization and protects a partial baseline
- **AND** if a peer completes a closeout during the final archive gate, the stale gate cannot authorize a native invocation

#### Scenario: A handoff is quarantined
- **WHEN** a dispatched submission still lacks a trusted acknowledgement and exact completion evidence after its lease expired and a reconciliation recheck found none, or an acknowledged run's verification finds a conflicting identity
- **THEN** Loop records a quarantine naming the reason, the missing evidence and the recheck route, withholds further clearance and automatic submissions, and preserves the handoff, checkout, change and any archive hold across restart
- **AND** exact evidence that arrives later binds or restores through the existing reconciliation and is recorded as restored proof without reactivating delivery, and only an explicit owner resume with restored proof reactivates it
- **AND** every exact restoration records restored proof and keeps the quarantine, whether a verified late acknowledgement or exact completion notice binds the run or a definitive stock rejection restores the predecessor
- **AND** the quarantine stays through failed or ineligible explicit resumes and is removed only in the transaction that commits an eligible explicit resume
- **AND** the same parent can prepare or start one unrelated delivery only on a proven independent canonical checkout, change directory and physical planning root
- **AND** aliasing, nesting, overlap or missing identity denies the new admission, and an exact replay still identifies the quarantined handoff
- **AND** independence compares whole path segments in both directions and requires every compared path to be absolute, nonblank and canonical, so a name that only begins with two dots is not outside and a blank or relative path denies
- **AND** an exact prepare replay of the quarantined handoff's promoted request and agreed brief identifies it even while the same parent has an unrelated active preparation, which stays unchanged and still refuses a different brief

#### Scenario: The parent has multiple open records
- **WHEN** the parent requests status without an identifier and multiple records are open, counting an active preparation
- **THEN** Loop identifies each record and its state without rechecking or selecting an arbitrary recovery target
- **AND** controls require the exact target, rechecking cannot itself submit, and explicit resume of a quarantined handoff requires restored proof and no competing active delivery or preparation by the same parent
