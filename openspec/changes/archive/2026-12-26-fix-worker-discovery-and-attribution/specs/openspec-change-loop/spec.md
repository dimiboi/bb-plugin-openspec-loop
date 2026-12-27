# Spec Delta

## MODIFIED Requirements

### Requirement: Complete worker discovery for checkout release

Loop SHALL establish complete worker coverage across the bound run and its resume ancestry before any operation releases the checkout. Loop SHALL discover live and archived Workflows workers, including hidden workers, through one project-wide inventory. When paged discovery leaves coverage uncertain, Loop SHALL identify the inventory gap and retain the checkout claim and any archive hold.

#### Scenario: A replacement worker appears after the first page

- **GIVEN** a settled run has a predecessor with a hidden, archived replacement worker on a later page of a multi-page inventory
- **WHEN** the owner requests release while that worker has a running command
- **THEN** Loop identifies the blocking predecessor, call and worker and retains the claim
- **WHEN** discovery accounts for every worker and all settlement and operation-specific checks subsequently pass
- **THEN** the requested release can complete

#### Scenario: An earlier worker changes archive state during close

- **GIVEN** a hidden earlier Workflows worker for the bound run or a predecessor has unresolved retry work and is absent from the attached worker and saved writer records
- **WHEN** the owner requests close while that worker is live, while it is archived, or across either archive transition during discovery
- **THEN** with complete inventory coverage, Loop accounts for the same worker and reports its unresolved work
- **AND** the durable checkout claim remains held and a conflicting start is refused

#### Scenario: A page boundary moves during discovery

- **WHEN** an unrelated thread changes position between page reads and a relevant worker can be skipped, even if the returned IDs are distinct
- **THEN** Loop independently accounts for the complete inventory before proceeding or reports a coverage blocker and retains ownership
- **AND** ordinary close, confirmed archive release and inspected resolution all require that proof

#### Scenario: An effective page limit can hide workers

- **WHEN** a capped first page appears short relative to the requested limit, or a capped membership witness returns the same distinct IDs as a scan that skipped a worker
- **THEN** Loop accepts completeness only if the response is below an established effective limit or independent evidence proves complete membership
- **AND** without that proof Loop reports a coverage blocker and retains the checkout claim and any archive hold

#### Scenario: Worker inventory cannot qualify the server version

- **WHEN** settlement reaches worker inventory proof and the detected BB server version is below 0.52.0 or a prerelease, so the stock list contract is unsupported, or the version cannot be read
- **THEN** Loop reports the inventory blocker with the detected version or an explicit unavailable lookup, the verified version, the handoff, the held checkout and any archive hold
- **AND** it preserves the claims and any already recorded outcome

### Requirement: Worker stops on refused clearance

Loop SHALL record a begin refusal at its source. A refused worker SHALL stop without edits or copying the error to stock. The refusal SHALL confer no authority. Before granting clearance, Loop SHALL use complete worker discovery and require sufficient stock evidence to rule out another worker for the bound run.

#### Scenario: Refused begin ends the call

- **WHEN** a worker's `begin` is refused
- **THEN** the original error remains available without a worker transcription, the worker stops without writing and without submitting a stock result, and no clearance, writer grant or accepted outcome follows from the refusal

#### Scenario: An earlier worker lacks attribution at replacement clearance

- **GIVEN** the replacement is the attached live Apply worker, the call reports zero provider retries, and the project inventory contains an earlier worker of the same owner
- **WHEN** the metadata response for the replacement check omits the earlier worker's row even though its ID was requested and complete metadata is available to the later predecessor settlement check
- **THEN** Loop records the refusal with the implicated worker and any known run or call, preserves the checkout claim and existing grants, and records no new clearance or grant
- **AND** Loop also refuses if stock attributes the earlier worker to the same run or supplies invalid or conflicting evidence that leaves attribution uncertain

#### Scenario: Worker attribution permits an ordinary Apply grant

- **GIVEN** the exact live Apply caller is established and the settled predecessor worker is still listed with complete attribution
- **AND** the inventory also includes a worker with a verified distinct lifecycle owner and no contradictory stock link
- **WHEN** the Apply worker requests clearance, the metadata response omits that worker's row, and the predecessor settlement and other clearance checks pass
- **THEN** Loop saves exactly one new grant for the exact run, attempt, call and worker

### Requirement: Loop-owned phase transitions
Loop SHALL run one phase assignment per stock Workflows run and SHALL choose the next assignment from its saved acceptance and the fixed transition table. Workers SHALL NOT be required to copy a Loop-generated receipt or observation into stock.

#### Scenario: A saved acceptance advances despite a missing or altered stock result
- **WHEN** Loop has saved a valid phase acceptance for the exact live call, worker and phase, and the model's later stock result is missing, shortened, reworded or altered
- **THEN** Loop still identifies the saved acceptance from the matched run and starts or reports the phase fixed by the transition table after the normal settlement and input checks
- **AND** no authority is derived from the model's stock result

#### Scenario: Entry to each phase is fixed
- **WHEN** Loop reserves the successor of an accepted phase
- **THEN** Review `next` enters Apply, Review `iterate` enters Revise, Revise `next` enters Review, Apply `next` enters Verify, Verify `iterate` enters Apply repair, and Verify `next` enters Archive
- **AND** the worker assignment names only that fixed phase

#### Scenario: Only the current acceptance for the exact call is used
- **WHEN** a call has several saved acceptances, including superseded ones
- **THEN** `advance` selects the current non-superseded acceptance matching the exact run, attempt, phase, call and child
- **AND** it re-validates the selected result with `checkVerdict` and ignores older superseded entries

#### Scenario: The completed run is not the current binding
- **WHEN** `advance` receives a run ID that does not match the handoff's exact reservation, owner, environment, source, attempt and predecessor
- **THEN** Loop starts nothing and preserves the binding and claims

#### Scenario: A repeated or overlapping advance
- **WHEN** completion handling or `advance` is repeated for the same completed run
- **THEN** at most one successor is reserved and dispatched
- **AND** a delayed notice cannot advance a newer run

#### Scenario: A settled Review worker retires during overlapping advances
- **GIVEN** Loop has accepted Review `next`, worker identity and settlement are established, and all other continuation checks pass
- **WHEN** two advances overlap and the Review worker becomes archived during discovery with complete evidence
- **THEN** exactly one Apply successor is reserved and dispatched, and the checkout claim stays with the handoff

#### Scenario: No background mutation
- **WHEN** the plugin loads or a minute passes with an open handoff
- **THEN** Loop does not start, revise, retry, recover, bind or release a handoff in the background
- **AND** status and `advance` remain available when the owning parent invokes them

#### Scenario: Checker progress survives successor attempts
- **WHEN** a checker returns `iterate` and Loop starts the corrective phase as a later attempt
- **THEN** the checker's round count and last checked fingerprint are preserved across that transition
- **AND** eight rounds, or a repeated finding after a repair on the same fingerprint, forces a stop with the findings preserved
#### Scenario: A failed zero-call run does not reuse an earlier acceptance
- **WHEN** a successor stock run fails before creating any call and the handoff still holds an earlier accepted phase from the previous run
- **THEN** `advance` finds no acceptance for that run/attempt/call and starts nothing
- **AND** the owner sees the failure rather than a duplicate dispatch of the earlier destination

#### Scenario: A saved stop or contradictory result cannot advance
- **WHEN** the saved acceptance has a stop, blocker for the proposed destination, pending decision, unchecked revision before Apply, checker-progress stop or invalid destination/findings combination
- **THEN** `advance` reports the blocker and reserves no successor

#### Scenario: A Review finding requires further plan repair
- **WHEN** independent Review returns `iterate` on an owner-authorized revision or a plan with defects reported by native reassessment
- **THEN** after the normal clearance and progress checks Loop routes the finding to Revise and requires independent Review again before Apply
- **AND** an unavailable native reassessment stops the run even on `iterate`

#### Scenario: Archive intent is reconciled before a transition
- **WHEN** the completed run is an Archive run with an existing intent
- **THEN** `advance`/status reconciles the intent from disk observation and settlement before considering any model payload
- **AND** any saved escalation payload remains visible in the report
