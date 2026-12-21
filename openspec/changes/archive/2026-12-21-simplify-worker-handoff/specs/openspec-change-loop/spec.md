## MODIFIED Requirements

### Requirement: Supported planning and implementation locations
The loop SHALL operate on a pinned implementation checkout and a writable OpenSpec planning root using the built-in `spec-driven` schema contract.

#### Scenario: A store has no declared implementation repository
- **WHEN** the planning root is a store and OpenSpec cannot identify its implementation repository
- **THEN** the owner explicitly selects the pinned checkout before a worker can make workspace edits
- **AND** the loop checks the store's write access separately from the checkout's

#### Scenario: A root or schema is unusable
- **WHEN** the declared implementation repository differs from the pinned checkout, a required root is outside the worker's writable scope, or the schema does not support the expected task or delta layout
- **THEN** the loop reports the blocker before making workspace edits

#### Scenario: A worker reports its writable scope
- **WHEN** a Revise, Apply or Archive assignment directs the worker to request begin clearance
- **THEN** the assignment tells the worker to report its working folder in the pinned environment, which is the pinned checkout, and every additional writable folder it was given, such as a registered store's folder
- **AND** it tells the worker to report an unrestricted policy only when its permission policy has no folder limit
- **AND** reported scope can identify a missing root but cannot grant permissions. Host access alone cannot establish that the worker can write a separate store

#### Scenario: A reported writable scope misses a required root
- **WHEN** a worker requests begin clearance and its reported scope covers neither the pinned checkout nor the planning root, or misses one of them
- **THEN** clearance is refused before any workspace edit
- **AND** the refusal names the first missing root and the folders the worker reported, and says to report the working folder and any additional writable folder that contains the missing root
- **AND** the worker can request clearance again in the same call with a corrected scope

### Requirement: Decisions in the change thread

The loop SHALL resolve routine handoffs within the approved scope and bring decisions requiring new authority or a change in acceptance criteria to the parent. The outstanding decision SHALL survive interruption. An outstanding Apply decision SHALL retain its ID and original evidence and block Apply until a fresh owner-authorized bound attempt receives the answer. Material changes SHALL also require Revise and independent Review.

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
- **THEN** BB presents the approval in the original worker and the operation waits for BB's resolution
- **AND** stock call history identifies that worker. The human uses the original interaction to approve or deny the action, and a Loop scope answer cannot resolve it.

#### Scenario: BB denies an action or escalation is unavailable
- **WHEN** BB denies a worker action or the effective policy makes escalation unavailable
- **THEN** the loop reports the blocker to the parent under the current policy

#### Scenario: A worker or stale answer is submitted
- **WHEN** an answer comes from a worker or refers to a stale, already consumed, or different decision
- **THEN** the loop does not authorize another action or resolve a native permission request

#### Scenario: A revision loop makes no progress
- **WHEN** a checker in a new receipt-based workflow still reports findings after repair against the same checked workspace fingerprint, even with entirely different wording, or the bounded review budget is exhausted
- **THEN** the parent receives the outstanding findings and can decide whether to continue, change direction, or stop

#### Scenario: Apply retries while a decision is outstanding
- **GIVEN** Loop recorded an Apply decision during a clearance request or when accepting a result
- **WHEN** Apply retries clearance or submits another result, including after exact restoration of the reviewed files, repeated drift, or a repeated decision request
- **THEN** Loop keeps the decision's original ID, question, evidence and consequence
- **AND** Loop denies clearance and an earlier skill delivery cannot authorize new Apply work
- **AND** for a valid result submitted under an existing clearance, Loop accepts a blocked verdict, retains valid process reports on the call, and records zero new applied snapshots

#### Scenario: The owner answers before the Apply worker settles
- **WHEN** the owner records the exact scoped answer while the Apply worker is still live
- **THEN** Apply remains blocked in that attempt
- **AND** after the existing resume conditions are satisfied, a fresh owner-authorized bound attempt carrying the clarification can proceed through the normal Apply checks
- **AND** for a material answer, accepted Revise work and an independent clean Review for the decision are required before Apply can proceed

#### Scenario: Stock Workflows receives the accepted Apply block
- **WHEN** an Apply or Repair worker forwards Loop's issued opaque receipt for a blocked verdict and that verdict stops the run (Loop forced it from a pending Apply decision or drift, it requests a plan revision that Loop recorded as an owner decision, or it is the block of a retry call)
- **THEN** the workflow stops at that call and dispatches no subsequent Verify for that attempt
- **AND** a plan-revision block that Loop recorded as an automatic revision does not stop the workflow in an attempt that can run Revise and Review: the workflow reroutes through Revise, independent Review, Apply and Verify in the same attempt, and only a revision past the automatic limit or ruled beyond-scope stops it
- **AND** a first retryable block instead proceeds to the one fresh retry of that step and dispatches no Verify before it

#### Scenario: Stock completion conflicts with the accepted Apply block
- **WHEN** a stock-only completion disagrees with Loop's accepted blocked verdict in kind, findings, or evidence and a Verify worker requests clearance
- **THEN** Loop rejects that clearance on the conflicting evidence

#### Scenario: Apply retries a transient block
- **WHEN** Apply reports a transient block that records no owner decision and the blocker clears
- **THEN** Apply can retry and complete under the normal clearance and result checks

#### Scenario: An automatic revision is not an outstanding Apply decision
Loop records automatic revision progress separately from owner decisions.
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** Revise and a fresh independent Review have handled that revision's ID and Review cleared it
- **THEN** Apply clearance and retryability recognize the reviewed revision without any owner answer
- **AND** before that Review, Apply stays blocked on the unreviewed revision

#### Scenario: The rerouted Revise and Review are cleared
- **GIVEN** Loop recorded an automatic plan revision during the current attempt
- **WHEN** the rerouted Revise or Review requests clearance
- **THEN** Loop compares the call against the handoff's current automatic revision ID, not the attempt's `revisionId`, and grants clearance

#### Scenario: Progress follows the checked workspace
- **WHEN** Review after Revise or Verify after Repair reports findings under the new full-run protocol
- **THEN** Loop compares fingerprints from the same checker's accepted rounds, including through a reload or revision continuation
- **AND** unchanged inputs stop the cycle with the current findings before another repair or Archive, even if locations, descriptions, order, checks and expected corrections change
- **AND** changed inputs permit further repair within the existing limit of eight rounds per checker, even with identical findings
- **AND** a valid clean result remains eligible on the same inputs

### Requirement: OpenSpec skill selection by worker phase

At use, Loop SHALL check the selected installed OpenSpec source against its pin and deliver the matching content before phase work. Each skill-backed worker SHALL read it and follow its instructions for the exact change name, pinned workspace and selected store when applicable. Review SHALL be an independent, read-only plan assessment in a separate workflow call. Archive SHALL use the native CLI directly.

#### Scenario: A child receives a skill-backed assignment

- **WHEN** a workflow starts a live Revise, Apply, repair or Verify call
- **THEN** the child receives the selected skill identity and named change, reads the checked source supplied by Loop, and carries out its instructions within the assignment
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

- **WHEN** the selected source is missing, unreadable or changed since admission
- **THEN** Loop blocks phase work before edits and identifies the phase, skill and reason

#### Scenario: A retry or reload occurs during closeout

- **WHEN** an Archive assignment is retried or recovered
- **THEN** the worker inspects verified evidence and disk before any further write
- **AND** the parent receives the classified closeout outcome, including when the earlier response was lost

#### Scenario: The worker opens the skill but omits an identity field
- **WHEN** a worker requests the selected source without supplying a path or digest
- **THEN** Loop checks the identity and digest itself and supplies the checked bytes, without asking for a worker digest or treating an acknowledgment as proof of reading

### Requirement: Verification findings across repair rounds

The loop SHALL carry each round’s actionable findings to the implementation repair call and then to a fresh verifier for an independent check of the repaired checkout. An in-scope repair SHALL record its evidence in the worker result. Every Apply or Repair prompt SHALL direct the worker to preserve reviewed artifacts except for checking off existing tasks, record notes and checks in its result, and request a plan revision through a blocked result before editing the plan.

#### Scenario: All tracked tasks are complete when Verify finds defects

- **WHEN** Verify reports in-scope defects with every tracked task checked
- **THEN** Apply receives the findings as outstanding repair work, fixes them under the reviewed plan and reports the changes and checks in its result
- **AND** the reviewed planning text is preserved and the independent verifier receives the findings to recheck

#### Scenario: A repair resolves only some findings

- **WHEN** the verifier checks a repair and finds a remaining or new defect
- **THEN** the coordinator returns the current findings to the implementer under the existing round and progress limits
- **AND** Archive becomes eligible only after the verifier independently reports a clean result for the current inputs and the existing closeout checks pass

#### Scenario: A repair needs a new acceptance criterion

- **WHEN** addressing a finding would change an approved acceptance criterion
- **THEN** the implementer reports a blocked result requesting the plan revision before editing the plan, and the coordinator routes it to the owner because a changed acceptance criterion is beyond-scope, then obtains independent review of the revised plan

#### Scenario: An implementer receives the reviewed plan

- **WHEN** Loop issues the initial Apply assignment
- **THEN** the prompt identifies marking an existing checkbox complete as the sole permitted edit to the reviewed artifacts, including the proposal, design, spec deltas and tasks
- **AND** it directs the worker to put implementation notes, repair details and test evidence in the phase result
- **AND** it directs the worker to report a blocked result with the proposed revision before editing if the work requires a plan change, for Loop to route

#### Scenario: A repair worker receives findings after all tasks are checked

- **WHEN** Verify returns findings on a fully checked plan
- **THEN** the repair assignment delivers those findings with the same editing, reporting and plan-revision instructions as initial Apply
- **AND** it directs the worker to repair in-scope defects even when every task is already complete

#### Scenario: A resumed repair receives outstanding findings

- **WHEN** a resumed workflow assigns Apply outstanding Verify findings from an earlier attempt
- **THEN** its repair assignment delivers the outstanding findings through authenticated begin clearance with the same editing, reporting and plan-revision instructions as initial Apply

#### Scenario: A long repair report needs no second copy
- **WHEN** an implementer records a long repair explanation and checks after an independent Verify found defects
- **THEN** stock carries only the issued compact result, with no second copy for the worker to abbreviate or paraphrase
- **AND** the fresh verifier receives the original findings, repair evidence and checks from Loop, even after a reload
- **AND** an independent clean Verify on current inputs supplies the original checks for native archive and confirmed closeout

### Requirement: Archive worker's next action

Archive begin clearance SHALL supply exactly one explicit `nextAction` selected from the handoff's persisted intent state. The Archive assignment and installed worker instructions SHALL direct the worker to follow that action and use its assignment's stock result protocol. The existing native authorization, settlement and closeout proof requirements SHALL govern execution and reporting.

#### Scenario: Fresh Archive clearance

- **WHEN** the current live Archive worker receives clearance and the handoff has no recorded archive intent
- **THEN** its sole next action is `run-helper`, with instructions to run the installed Loop skill's `archive.mjs` in the foreground with the current handoff and attempt as its two arguments
- **AND** the helper must obtain native authorization against current verified inputs before any live native archive

#### Scenario: Fresh worker calls observe too early

- **WHEN** the same cleared Archive worker calls `observe` before an intent exists
- **THEN** Loop returns the same `run-helper` action and explains that observation requires a recorded intent
- **AND** this response makes zero writes, preserves clearance and lets that worker continue in the same call
- **AND** when the worker follows the correction on eligible inputs, Loop reports a confirmed archive from a settled matching observation after exactly one live native archive invocation

#### Scenario: Archive intent already exists

- **WHEN** an Archive worker receives begin clearance with a recorded intent, including on an authorized recovery attempt
- **THEN** its sole next action is `observe`, and the worker issues zero additional native archive invocations
- **AND** a live or uncertain earlier process prevents closeout confirmation and retains the hold until settlement can be established

#### Scenario: Report the observed disposition

- **WHEN** an Archive worker calls `observe` with a recorded intent after successful helper execution or on an observe-only assignment
- **THEN** Loop returns a stock-schema-valid `workflowResult` with kind `awaiting-writer-settlement`, and the worker forwards that value verbatim directly to stock Workflows without a Loop phase `result` call
- **AND** the Archive schema also accepts a `blocked` error result, and worker observations convey neither durable confirmation nor durable inspection
- **AND** the owning parent's status uses fresh evidence after writer settlement to determine the closeout disposition

#### Scenario: The Archive helper fails before intent

- **WHEN** the helper exits nonzero before an archive intent is recorded
- **THEN** the worker reports the exact available helper diagnostic and exit status through the Archive error path and the parent attributes it to the Archive call
- **AND** the call ends without a pending-settlement result, another helper launch or archive confirmation, and the checkout claim remains held

#### Scenario: The Archive helper fails after intent

- **WHEN** the helper exits nonzero after an archive intent is recorded
- **THEN** stock and the parent retain the exact available helper diagnostic and exit status as Archive execution evidence
- **AND** recovery observes disk after settlement and performs zero further native archive invocations
- **AND** a fresh discrepancy is reported with its exact evidence and both claims remain held, or a fresh matching observation confirms the archive subject to the existing release proof

#### Scenario: The helper cannot report an exit
- **WHEN** an Archive helper is interrupted and its exit is unknown
- **THEN** Loop preserves available diagnostics and requires independent process settlement and native archive proof before confirmation
- **AND** uncertainty retains the applicable holds and an existing intent permits observation only

### Requirement: Accepted evidence across steps and attempts
Loop SHALL keep the latest accepted result of each phase across all attempts of a handoff and give that record to every later worker call, including calls in the same attempt that follow an accepted result, alongside the immediate prior evidence. Each entry SHALL identify its phase, attempt and whether the inputs it was accepted on still match the current inputs.

#### Scenario: Context arrives at begin
- **WHEN** a worker requests clearance
- **THEN** its prompt retains the instructions and identifiers needed to reach clearance, without duplicating assignment data, rechecks, prior evidence or owner answers
- **AND** successful begin supplies that context once for the call, preserving the order of actual owner answers and distinguishing automatic revisions

#### Scenario: A later attempt follows an Apply block
- **GIVEN** an earlier attempt's accepted Apply result records checks that passed
- **WHEN** a later attempt runs Review, Revise, Apply or Verify
- **THEN** each call receives that result with its phase, attempt and input match
- **AND** the call does not treat the absence of that evidence from planning artifacts as missing evidence

#### Scenario: A later call in the same attempt follows an accepted result
- **GIVEN** Apply result was accepted earlier in the current attempt
- **WHEN** a Repair, Verify or retry call in that attempt requests clearance
- **THEN** the call receives that Apply result in the evidence record with its input match

#### Scenario: Loop restarts between attempts
- **WHEN** Loop reloads a pending handoff
- **THEN** the evidence record is intact and the next attempt receives it

#### Scenario: A retry or continuation needs earlier calls
- **WHEN** Loop reconstructs a retry, owner decision, repair, resume or revision continuation on a receipt-based run after later calls have replaced the latest result
- **THEN** Loop supplies the relevant saved structured verdicts, including scope, reasons, findings and checks, with the original call identities and input matches
- **AND** only a matching committed result supplies accepted evidence, including when a later attempt uses a different transport
- **AND** status distinguishes the raw stock result from the full accepted evidence

### Requirement: Worker stops on refused clearance

Loop SHALL record a begin refusal at its source. A refused worker SHALL stop without edits or copying the error to stock. The refusal SHALL confer no authority.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops blocked and no clearance, writer grant or accepted verdict follows from the refusal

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
- **THEN** the worker returns only the opaque receipt for the exact acceptance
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
- **AND** an absent or invalid required predecessor, receipt or bound route grants no clearance, including on retry
- **AND** a failed call with a genuinely lost response still requires the existing exact saved acceptance and settlement proof

### Requirement: Receipt-only result transport

For Review, Revise, Apply including Repair, and Verify, a stock result SHALL clear a successor only as the receipt Loop issued for the exact saved acceptance. Loop SHALL use its saved verdict, never a copy from stock, and SHALL NOT compare, normalise or accept a copied verdict.

#### Scenario: A copied verdict refuses

- **WHEN** a worker returns a full verdict to stock instead of Loop's receipt, even one identical to Loop's record
- **THEN** clearance refuses with the existing evidence-mismatch error and no write, archive or release follows

#### Scenario: Full runs route on the committed verdict
- **WHEN** Loop accepts a Review, Revise, Apply including Repair, or Verify result on a newly submitted full workflow
- **THEN** Loop validates and saves the full structured verdict once before issuing a compact receipt bound to its version, handoff, attempt, run, phase, call, worker, checked workspace fingerprint, verdict and routing decisions
- **AND** the worker returns only that single opaque receipt unchanged to stock, without evidence, findings, checks or scope prose
- **AND** decisions about the next phase, retry, revision or checker progress use structured facts, never parsing, comparing or regenerating evidence prose
- **AND** decoding a route grants no authority. The full saved verdict remains authoritative after reload and a lost reply remains recoverable under existing settlement rules

#### Scenario: A receipt or routing field does not match
- **WHEN** a result is missing, altered, substituted from another acceptance, replayed against a different identity, carries altered routing or supplies extra fields
- **THEN** Loop refuses successor clearance on that result, including after reload and a retry of the refused clearance
- **AND** neither a full verdict nor checker correction can replace the missing proof, and no such result enables a write, archive or release

#### Scenario: A worker fails before it can return a receipt refusal

- **GIVEN** a full receipt run where a successor fails after clearance refusal without a stock result
- **WHEN** its retry requests clearance
- **THEN** Loop SHALL check the actual predecessor's identity, entire receipt and bound routing against the durable acceptance again, including after reload
- **AND** a missing or mismatched proof leaves the handoff and grants unchanged and cannot authorize a write, Verify, Archive or release
- **AND** a valid predecessor allows the ordinary settled retry, preserving the existing rules for a first call without a predecessor and for a result already accepted before its return was lost

#### Scenario: Required history is missing before a receipt grant

- **GIVEN** a receipt run whose current attempt has an accepted predecessor required for clearance
- **WHEN** the worker or a replacement requests clearance and the required call or result is missing at the initial or final live check, or the required evidence for the clearance response cannot be prepared
- **THEN** Loop SHALL refuse before recording authority and leave the handoff, clearance, automatic steps and writer grants unchanged
- **AND** a failed worker cannot turn an incomplete history into proof of a first call
- **AND** valid first calls, existing clearances, settled retries after an accepted result with a lost return and direct Verify keep their existing evidence and settlement rules
