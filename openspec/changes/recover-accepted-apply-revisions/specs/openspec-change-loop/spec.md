# Spec Delta

## ADDED Requirements

### Requirement: Completion-driven revision recovery

After accepting an automatic Apply revision, Loop SHALL let the owning parent advance the bound stock run using its saved decision once writers settle. Each subsequent revision phase SHALL have its own stock run. Replaying a completion SHALL produce at most one successor for that run. Handoffs created under earlier protocols SHALL retain their available inspection and recovery paths.

#### Scenario: An accepted revision loses its stock response
- **WHEN** Apply records a revision within the automatic limit, its final stock response is lost, and the owning parent receives completion
- **THEN** after confirming settlement Loop sends the saved revision to one Revise worker, then an independent Review worker
- **AND** a within-scope revision returns to Apply and independent Verify, reaches one verified native archive and releases the checkout without a human message or approval

#### Scenario: Notices overlap or the submission acknowledgement is lost
- **WHEN** early, simultaneous or repeated notices identify the same completed run, including after the parent's first submission loses its acknowledgement
- **THEN** the outstanding reservation is reused and can bind only to matching stock evidence, with no second dispatch and no advancement of an unrelated or later run

#### Scenario: BB archives the writer in error after it records the revision
- **WHEN** stock reports a failed Apply call and BB archives its worker in error after Loop saved the accepted revision
- **THEN** Loop can use the matching accepted result, terminal failed turn and complete settlement evidence to advance
- **AND** an unresolved foreground operation, outstanding task, pending interaction or unverified process keeps the checkout held

#### Scenario: An independent worker acknowledges its committed verdict
- **WHEN** a new single-phase Review, Revise, Apply or Verify worker submits a verdict and Loop accepts it
- **THEN** the worker may return Loop's compact acknowledgement to stock and the coordinator resolves it to the full saved verdict for that exact handoff, run, attempt, phase, call and worker
- **AND** an acknowledgement without a matching committed result grants no clearance, a changed full verdict must still pass canonical equivalence, and all checks from a clean Verify reach archive
- **AND** earlier full-verdict transports, blocked workers without a saved result, retry limits and Archive observations retain their existing handling

#### Scenario: A worker must return only the issued receipt
- **WHEN** Loop accepts a result on an acknowledgement-based step, including an accepted retryable block
- **THEN** the stock result requires one opaque receipt encoding the bound acceptance and retry decision; an omitted or altered receipt cannot advance the handoff

#### Scenario: The revision would drop an acceptance criterion
- **WHEN** independent Review judges an automatic revision beyond the agreed scope
- **THEN** Loop records one unanswered decision and no implementation proceeds
- **AND** one owner answer permits Revise and fresh independent Review before Apply continues, even when the completion is replayed

#### Scenario: Writers cannot yet be proven settled
- **WHEN** a completion arrives before settlement or a required observation is unavailable
- **THEN** the checkout stays held and no successor starts until settlement is proven
- **AND** if bounded observation ends with the blocker still present, the parent reports the affected run and blocker for inspection

#### Scenario: The owner stops the run
- **WHEN** the owner has stopped an attempt or stock has cancelled it
- **THEN** its completion cannot start a successor automatically

## MODIFIED Requirements

### Requirement: Owner-visible closeout disposition

Loop SHALL lead its status and parent closeout report with the durable closeout disposition and the reason for any required inspection. The report SHALL identify stock execution status and the release of this handoff's checkout claim separately. Only a proven archive SHALL be reported as confirmed delivery.

#### Scenario: Stock finishes with unresolved inspection

- **WHEN** the bound stock run finishes and Loop has an unresolved inspection
- **THEN** status and the parent report identify inspection and its concrete reason prominently, show the stock run status separately and preserve access to the full discrepancies
- **AND** status reports the checkout as held and preserves the archive hold

#### Scenario: A historical Archive result still says it is waiting

- **GIVEN** stock records `awaiting-writer-settlement` or Loop still lists a recorded writer process while the current disposition is `inspection` and current status reports no settlement blocker
- **WHEN** the owning parent reports the outcome or monitors the completed run
- **THEN** the parent reports the current inspection reason and held resources as requiring owner action, and ends automatic settlement polling for that outcome
- **AND** the worker result remains available as historical stock evidence, and a recorded process identifier alone supplies no liveness or settlement conclusion

#### Scenario: Archive proof and owner resolution have distinct results

- **WHEN** Loop proves the archive from settled evidence
- **THEN** the owner sees a confirmed archive, its location and verification checks alongside the stock execution status
- **WHEN** the owner instead explicitly resolves an inspected intent after settlement and rechecking the exact observation
- **THEN** the owner sees explicit owner resolution and the stock execution status, with no confirmed archive outcome

#### Scenario: Archive is confirmed before checkout release

- **WHEN** the owning parent inspects and the native invocation, the run, all its predecessors and their work are proven fully settled
- **THEN** Loop takes a fresh disk observation and immediately records the confirmed outcome if it proves the archive, before reporting it or attempting release
- **AND** Loop withholds further workspace write authority and releases the exact checkout claim and archive hold only after full settlement, so the checkout can be reused while the old outcome remains inspectable

#### Scenario: A writer becomes active after confirmation

- **WHEN** the second settlement check finds new writer activity after a matching observation has confirmed the archive
- **THEN** status and the parent report show the durable confirmation, the unreleased checkout and the concrete settlement blocker, and both claims remain held
- **WHEN** a later status check proves settlement and releases both claims
- **THEN** status and the parent report show the same confirmation and the released checkout, with zero further native archive invocations

#### Scenario: Archive confirmation overlaps a read-only reporting operation

- **WHEN** the native invocation has settled and the only unsettled operation is an active read-only reporting operation that BB can positively identify and fence
- **THEN** before observing and again before committing, Loop verifies authoritative evidence tying that exact operation to the run, attempt, call and worker, positive settlement of earlier foreground work in that worker, and an enforced fence against other write-capable activity through the commit
- **AND** if the fresh observation proves the archive and the same operation and fence still hold, Loop immediately records the confirmed outcome before reporting it
- **AND** the operation can finish reporting while status shows the durable outcome and the settlement blocker, the checkout claim and archive hold remain in place, and further workspace write authority is withheld
- **AND** Loop releases the exact checkout claim and archive hold only after full settlement, including settlement of the reporting operation

#### Scenario: Archive awaits writer settlement

- **WHEN** the Archive call returns `awaiting-writer-settlement` and the owning parent cannot yet prove full settlement for the recorded intent
- **THEN** status and the parent report show the pending disposition, the settlement blocker when available, the held checkout and the separate stock execution status
- **AND** after settlement, a fresh observation determines whether the archive is confirmed or inspection is required

#### Scenario: Stock completion wakes the origin

- **WHEN** BB delivers a completion notice for the bound run to its idle originating parent
- **THEN** the parent asks Loop to advance the completed run when an accepted revision is eligible, and reports any launched successor or the recorded disposition, inspection reason and stock execution status separately
- **AND** existing archive proof, owner decision and inspection rules govern the report

#### Scenario: A completion notice is repeated or refers to another run

- **WHEN** BB repeats a completion notice for the same bound run
- **THEN** the parent can replay the completed run ID and obtains the existing reservation or its recorded outcome, with no second submission or archive invocation for that completion
- **WHEN** a completion notice cannot be matched to the currently bound run of a Loop handoff owned by that parent
- **THEN** the parent performs no mutating control and does not attribute another run's outcome to that notice

### Requirement: Parent returns after a bound workflow launch

After start or owner-authorized resume returns a bound active run, the originating parent SHALL report its launch and explain the BB completion wake-up. The parent SHALL end the turn by default, including when the owner asks for the final outcome. On completion the parent SHALL advance an eligible accepted revision and report its successor. Other terminal runs and unproven bindings use existing status and recovery paths.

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
- **AND** when BB delivers the matching completion notice, the parent advances any eligible accepted revision using the completed run ID and yields again after a successor launch, or reports the archive and checkout outcome or concrete blocker

#### Scenario: The bound run is already terminal

- **WHEN** start or owner-authorized resume returns a bound run that has already succeeded, failed or been cancelled
- **THEN** the parent reports the recorded outcome using Loop status and the existing rules for closeout and inspection

#### Scenario: Submission is still unproven

- **WHEN** start or owner-authorized resume leaves the submission pending, including after a lost acknowledgement
- **THEN** the parent inspects the same handoff using existing recovery and reports its concrete binding blocker if it remains unproven
- **AND** the parent performs no resubmission or launch receipt for an unbound run

### Requirement: Automatic retry of a failed worker call
For a failed or refused Review, Revise, Apply, Repair or Verify call, Loop SHALL allow one fresh retry of that step per round after writer settlement. A retry following a saved revision or accepted single-phase result SHALL receive no further write clearance for that result. A failed retry SHALL stop the attempt. Archive and reconcile Inspect SHALL have no automatic retry.

#### Scenario: A worker call fails
- **WHEN** a live Review, Revise, Apply, Repair or Verify call ends failed, including a provider refusal, and Loop proves the failed worker settled
- **THEN** a fresh worker receives the same assignment, the same prior evidence and the failure's stock error
- **AND** Loop records the automatic retry in status

#### Scenario: The failed worker is still settling
- **WHEN** the retry worker requests clearance while the failed worker is not yet proven settled and less than 10 minutes have passed since the failed call ended in stock
- **THEN** clearance is pending, the retry worker waits read-only and requests clearance again, and no write starts until settlement is proven

#### Scenario: The failed worker cannot be proven settled
- **WHEN** the failed worker's settlement is not proven 10 minutes after the failed call ended in stock
- **THEN** clearance is denied, no fresh worker starts and the attempt stops with the settlement blocker and the failure

#### Scenario: Archive and Inspect are not retried
- **WHEN** an Archive or reconcile Inspect call fails
- **THEN** Loop starts no automatic retry and the failure follows its existing route

#### Scenario: The retry fails too
- **WHEN** the fresh worker's call also fails
- **THEN** the attempt stops for the owner with both stock errors and any attributed provider causes
- **AND** Loop starts no further automatic retry for that call

### Requirement: Automatic plan revision within the approved scope
When the planning content or relevant main specs differ from the reviewed plan, or Apply reports blocked with a proposed plan revision, Loop SHALL route the change to Revise and a fresh independent Review without recording an owner decision, whoever made the change. Loop SHALL allow at most two automatic plan revisions per handoff.

#### Scenario: Apply proposes a plan revision
- **WHEN** Apply or Repair reports blocked with plan revision and a proposed revision, and the handoff has an automatic revision left
- **THEN** Loop records no owner decision and Revise receives the proposed revision as a finding with the approved plan and recorded owner answers
- **AND** a fresh independent Review checks the revised plan before Apply continues
- **AND** Loop records the automatic revision in status

#### Scenario: The plan changes outside Review
- **WHEN** a clearance or resume observes planning content, other than checkbox state, or relevant main specs that differ from the reviewed plan, whether a Loop worker, the owner or another thread changed them
- **THEN** Revise receives the observed difference as a finding, on resume as well as in an attempt, and keeps, rewrites or undoes the change
- **AND** a fresh independent Review checks the result before any Apply or Verify proceeds

#### Scenario: A proposed revision offers alternatives
- **WHEN** the revision finding offers more than one way to resolve the plan
- **THEN** Revise chooses an alternative that keeps the acceptance criteria named in the approved plan, when one exists

#### Scenario: The automatic revision limit is reached
- **WHEN** a plan revision is needed after the handoff has used two automatic revisions
- **THEN** Loop records an owner decision as today, listing the earlier automatic revisions with their findings and Review verdicts

#### Scenario: Apply proposes a plan revision in a direct Verify attempt
- **WHEN** a Repair call in a direct Verify attempt reports blocked with a plan revision and the handoff has an automatic revision left
- **THEN** Loop records the automatic revision and the attempt stops with no owner decision, since that attempt has no Revise or Review call
- **AND** the owning parent advances a handoff supporting completion-driven recovery on its matching completion notice, and an older handoff can use ordinary resume, with no decision to answer
- **AND** the successor starts with Revise for that revision, with the recorded proposed revision delivered to Revise as its finding, followed by independent Review, Apply and Verify

#### Scenario: Automatic decisions are not owner answers
- **WHEN** Loop records an automatic revision
- **THEN** workers do not receive it in their owner answers, and direct Verify's owner-answer comparisons ignore it
- **AND** Loop still delivers the revision's finding to Revise through a field separate from the owner answers
- **AND** a rerouted attempt whose final Verify fails live still qualifies for direct Verify

#### Scenario: A within-scope revision is cleared
- **WHEN** Review clears the revised plan as within-scope
- **THEN** the implementer revisits the affected completed tasks under the revised plan before Verify checks the result
- **AND** Apply receives that instruction whether the attempt began with or without an owner answer, in the same attempt as the revision or after resume

### Requirement: Review classifies plan revisions against the approved scope
Review of a plan revised after an earlier Review SHALL classify the revision as within-scope or beyond-scope, with a reason. Scope SHALL be the approved proposal's Why and What Changes, the acceptance criteria named in its design or tasks, and the recorded owner answers. Loop SHALL treat a beyond-scope revision that was made automatically as an owner decision that quotes Review's reason.

#### Scenario: The revision stays within scope
- **WHEN** Review clears a revised plan and the revision keeps the approved proposal's Why and What Changes, its named acceptance criteria and its write scope, and contradicts no recorded owner answer
- **THEN** its verdict reports the revision as within-scope, with a reason
- **AND** Apply can proceed under the existing clearance rules

#### Scenario: The revision goes beyond scope
- **WHEN** the revision changes a named acceptance criterion, adds or drops a requirement the approved proposal covers, widens what workers may change beyond the change's scope, or contradicts a recorded owner answer
- **THEN** Review reports the revision as beyond-scope, with a reason
- **AND** for an automatic revision, Loop records an owner decision under a new ID quoting the reason and the proposed revision, and Apply waits for the answer and a fresh independent Review
- **AND** after the owner answers an automatic revision's decision, the owning parent continues with Revise so it receives the answer before that Review

#### Scenario: Review rules an owner-answered revision beyond scope
- **WHEN** Review clears a plan revised after an owner-answered revision decision and reports it beyond-scope
- **THEN** Loop treats the recorded owner answer as the authority, records the revision as reviewed and raises no new decision
- **AND** the verdict's reason is retained in the evidence

#### Scenario: Review cannot tell
- **WHEN** the approved plan and the recorded owner answers do not settle whether the revision is within scope
- **THEN** Review reports the revision as beyond-scope and states what is unclear

#### Scenario: A Review after a revision omits the classification
- **WHEN** a Review verdict for a revised plan reports clean without a scope classification
- **THEN** Loop treats the verdict as invalid and the reviewer can correct it before Apply becomes eligible

### Requirement: Canonical verdict equivalence

A full stock verdict SHALL match Loop's recorded kind, findings and scope exactly. Evidence SHALL match after stripping the exact recorded fingerprint prefix from either copy when present. Any other difference in these fields refuses clearance and names the field. For a compact acknowledgement, Loop SHALL verify its binding to the accepted call and use the saved verdict.

#### Scenario: Evidence forwarded without its prefix clears

- **WHEN** a worker returns its original submission instead of Loop's accepted copy, so stock evidence lacks the fingerprint prefix Loop recorded
- **THEN** the next phase's clearance succeeds

#### Scenario: Changed verdict still refuses

- **WHEN** a full stock verdict differs from Loop's record in kind, findings, evidence wording, or scope
- **THEN** clearance refuses and names the differing field

### Requirement: OpenSpec skill selection by worker phase

After clearance, each live skill-backed worker SHALL resolve and open the selected installed OpenSpec skill itself before phase work and follow its instructions for the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment in a separate workflow call. Archive SHALL use the native CLI directly.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** a workflow starts a live Revise, Apply, repair or Verify call
- **THEN** the child receives the selected skill identity and named change, opens the matching installed source after clearance, and carries out its instructions within the assignment
- **AND** each new round carries the findings, decisions and authorized work relevant to its phase

| Phase | Skill |
| --- | --- |
| Revise | `/openspec-update-change` |
| Apply and repair | `/openspec-apply-change` |
| Verify | `/openspec-verify-change` |

#### Scenario: Plan review or re-review is due

- **WHEN** a plan is handed off or revised
- **THEN** the independent reviewer receives a read-only plan review assignment for the named change and returns findings or clearance for that version

#### Scenario: A skill is unavailable

- **WHEN** the cleared worker cannot resolve or open the required installed source, or its identity differs from the assignment
- **THEN** the worker reports a blocked result identifying the phase, skill and reason before making any edits

#### Scenario: A retry or reload occurs during closeout

- **WHEN** an Archive assignment is retried or recovered
- **THEN** the worker inspects verified evidence and disk before any further write
- **AND** the parent receives the classified closeout outcome, including when the earlier response was lost

#### Scenario: The worker opens the skill but omits an identity field
- **WHEN** a skill-backed worker reports opening the selected installation with the source or its digest omitted
- **THEN** Loop identifies the missing field and instructs the same worker to resubmit after reading the selected source
- **AND** phase work remains gated until both values match, and a conflicting supplied value is refused
