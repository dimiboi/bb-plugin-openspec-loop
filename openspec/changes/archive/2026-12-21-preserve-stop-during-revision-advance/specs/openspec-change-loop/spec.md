## MODIFIED Requirements

### Requirement: Completion-driven revision recovery

When an accepted automatic Apply or Repair revision cannot continue because its reply was lost or direct Verify cannot run Revise, Loop SHALL reuse settled completion from the owning parent or server coordinator to start one full workflow at Revise. Replays and overlapping triggers SHALL produce at most one successor per completed run. Discretionary choices SHALL return to the owning parent.

#### Scenario: An accepted revision loses its stock response
- **WHEN** Apply records a revision within the automatic limit, its final stock response is lost, and the owning parent receives completion or the coordinator observes the completed run
- **THEN** after confirming settlement Loop sends the saved revision to one Revise worker, then an independent Review worker
- **AND** a within-scope revision returns to Apply and independent Verify, reaches one verified native archive and releases the checkout without a human message or approval

#### Scenario: Notices overlap or the submission acknowledgement is lost
- **WHEN** early, simultaneous or repeated notices identify the same completed run, including after the parent's first submission loses its acknowledgement
- **THEN** the outstanding reservation is reused and can bind only to matching stock evidence, with no second dispatch and no advancement of an unrelated or later run
- **AND** if a concurrent callback reserves or binds a successor while the original notice is being checked, the delayed notice cannot resume that successor

#### Scenario: BB archives the writer in error after it records the revision
- **WHEN** stock reports a failed Apply call and BB archives its worker in error after Loop saved the accepted revision
- **THEN** Loop can use the matching accepted result, terminal failed turn and complete settlement evidence to advance
- **AND** an unresolved foreground operation, outstanding task, pending interaction or unverified process keeps the checkout held

#### Scenario: The revision would drop an acceptance criterion
- **WHEN** independent Review judges an automatic revision beyond the agreed scope
- **THEN** Loop records one unanswered decision and no implementation proceeds
- **AND** one owner answer permits Revise and fresh independent Review before Apply continues, even when the completion is replayed

#### Scenario: Writers cannot yet be proven settled
- **WHEN** a completion arrives before settlement or a required observation is unavailable
- **THEN** the checkout stays held and no successor starts until settlement is proven
- **AND** if bounded observation ends with the blocker still present, the blocker appears in status, and the parent reports the affected run and blocker for inspection whenever it next acts

#### Scenario: The owner stops the run
- **WHEN** the owner has stopped an attempt or stock has cancelled it
- **THEN** its completion cannot start a successor automatically
- **AND** a stop recorded during a workspace check before reservation stays in force through completion and replay, with no automatic Revise reservation or dispatch
- **AND** only an eligible explicit owner resume can restart the stopped delivery

#### Scenario: The coordinator advances without a parent completion
- **WHEN** an accepted revision's run has completed, writers are proven settled and no parent has handled the completion, including after sleep or restart
- **THEN** the server coordinator advances the saved revision with the same transition, keyed by the completed run, and records at most one successor
- **AND** a parent completion that arrives later recognizes the saved successor and starts nothing more
- **AND** a settlement blocker found during background observation leaves the claims held and is shown in status by its live settlement inspection with no parent report required

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** Loop accepts a verdict in the revision workflow
- **THEN** the worker returns the full workflow receipt and typed routing fields for the exact acceptance
- **AND** all checks from a clean Verify reach archive and existing blocked, retry and Archive observation rules apply

#### Scenario: A worker must return only the issued receipt
- **WHEN** a completed call supplies a copied verdict or omits or alters required receipt data
- **THEN** the result grants no clearance

#### Scenario: A full workflow hands off to single-phase recovery
- **WHEN** an accepted revision would previously have required single-phase recovery
- **THEN** a capable run continues internally or an eligible settled completion starts one full run at Revise without per-phase runs

#### Scenario: Clearance for a revision and its retry
- **WHEN** a revision continues within a run or after settlement
- **THEN** Loop preserves the saved proposal, outstanding findings, repair history and checker progress
- **AND** an absent or invalid required predecessor, receipt or routing field grants no clearance, including on retry
- **AND** a failed call with a genuinely lost response still requires the existing exact saved acceptance and settlement proof
