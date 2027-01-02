# Spec Delta

## MODIFIED Requirements

### Requirement: Opt-in live completion probe

A contributor SHALL be able to request a bounded trial with an explicitly selected economical parent and two real Loop phase workers. A positive result SHALL require that BB woke the original parent after its first turn ended, and that the parent used the exact completion to dispatch the next authorized phase without a nudge.

Launch SHALL require verified project-local phase skills, successful separate project saves for Review and Apply, and time remaining before the original probe deadline.

#### Scenario: A clean checkout supplies all skills required at admission
- **GIVEN** the stock `--live` probe has no user-installed OpenSpec skills
- **WHEN** it prepares the disposable Codex checkout
- **THEN** it generates native OpenSpec skills for Revise (`openspec-update-change`), Apply (`openspec-apply-change`) and Verify (`openspec-verify-change`) and verifies that Codex can resolve and read all three from that checkout before parent launch
- **AND** provisioning leaves the greeting plan, operator settings and installed user skills unchanged
- **AND** the single parent assignment still authorizes only Review and its first Apply successor, with the same Review barrier and wake-up evidence requirements

#### Scenario: Native skill setup fails
- **WHEN** generation fails or any required skill is missing or unreadable in the disposable checkout, even if a user copy exists
- **THEN** the probe starts no parent or workers and uses no substitute skill or provider
- **AND** the report identifies the failed setup step and the affected phase and skill when known, records zero parent turns and child dispatches, and leaves wake-up untested with an inconclusive outcome
- **AND** ordinary teardown removes temporary generation output and the checkout, and the report excludes raw diagnostics, private paths and identifiers

#### Scenario: Both worker preferences are saved
- **GIVEN** preflight succeeds and the disposable fixture is ready
- **WHEN** the probe configures the project
- **THEN** it saves the selected provider, model and reasoning level once for Review and then once for Apply
- **AND** other phase preferences and all-project settings remain unchanged
- **AND** when the remaining setup succeeds and time remains at launch, the probe launches the parent once after both saves succeed

#### Scenario: Setup consumes the observation window
- **GIVEN** skill checks, both preference saves and environment creation succeeded
- **WHEN** the probe checks the original deadline immediately before parent launch and finds no time remaining
- **THEN** it launches no parent or workers and reports an inconclusive setup timeout with zero parent turns and child dispatches
- **AND** wake-up remains untested and the runner performs ordinary teardown

#### Scenario: A preference save fails
- **WHEN** the Review or Apply save fails
- **THEN** the probe makes no further preference writes and launches no parent or substitute
- **AND** the report identifies `configure-loop` as the last operation and records an inconclusive outcome without raw diagnostics or private identifiers
- **AND** the runner performs ordinary teardown, including when the Review save already succeeded

#### Scenario: Observe the second dispatch
- **WHEN** the parent receives one instruction authorizing both steps and its first phase finishes after the launch turn ends
- **THEN** the driver checks the completion event, the subsequent exact-ID advance and dispatch, distinct child identities, actual model selections and the observable result of both steps
- **AND** dispatch counts inside the exact advance only within the paired command start and completion for the same item on the same parent turn. Dispatch after that command completes does not count even if the turn is still active

#### Scenario: Continuation cannot be established
- **WHEN** the first step finishes but continuation needs a nudge, the event order cannot be established, or a run limit is reached
- **THEN** the report identifies the missing evidence or intervention and the probe cannot pass

#### Scenario: Requested model unavailable
- **WHEN** the disposable environment cannot authenticate or resolve a selected provider, model and reasoning level
- **THEN** the trial reports the affected selection as blocked and dispatches no substitute model

#### Scenario: An intervention or access failure lacks structured attribution
- **WHEN** a trial assesses completion delivery, an additional input, an interaction, or a provider access failure
- **THEN** it uses structured origin, actor or error facts correlated to the relevant request, turn or interaction
- **AND** a live notice requires a structured link from the exact completion send to the accepted BB request, and plugin origin, event order and an advance command cannot substitute for that link
- **AND** a provider access refusal requires the ordered request, turn start, acceptance, structured error and failed completion for the same execution
- **AND** the failed completion is unique for that turn and agrees with any saved execution outcome required for attribution. A contradictory terminal event leaves the cause unknown
- **AND** message text cannot exempt an input, establish actor identity or turn an unknown failure into a provider access failure
- **AND** missing or ambiguous attribution is reported as unknown and cannot establish unattended continuation or a model-specific access refusal
- **AND** the persisted summary contains only safe classifications, counts and role aliases, with raw events, private identifiers and diagnostics excluded

#### Scenario: An exact parent advance lacks successful command evidence
- **WHEN** a native revision or brief-delivery trial assesses the owner's advance or Archive confirmation
- **THEN** it requires a completed command for the exact run with an explicit zero exit code and no error
- **AND** owner Archive confirmation also requires the matching confirmation and release receipt

#### Scenario: An earlier failed advance precedes a confirmed release

- **GIVEN** a revision trial has an earlier failed advance and a later exact parent advance with a matching Archive confirmation and checkout release receipt
- **WHEN** the trial assesses terminal settlement
- **THEN** it uses the latest attributable command outcome and retains the earlier failure as history
- **AND** a current attributable blocker still prevents settlement, and an unrelated or ambiguous command or receipt cannot establish current release

#### Scenario: A live trial attributes a completion to an accepted request
- **WHEN** the stock, revision or brief-delivery trial assesses a completed run with a sent notice and a recorded sequence
- **THEN** it attributes delivery only if that sequence identifies one original Loop notice request on the owning parent and its request ID identifies one acceptance on a specific parent turn
- **AND** each request accounts for at most one completion and only matched requests are exempt from additional input counts
- **AND** acceptance during an active turn can establish delivery but cannot establish an idle wake-up

#### Scenario: Review wakes the parent and the stock probe passes
- **GIVEN** the parent ended its launch turn before the Review barrier was released and Review then completed
- **WHEN** the matched Review request starts the next parent turn and the parent accepts it before issuing the exact Review advance on that turn
- **AND** the structured parent request and acceptance history uniquely identifies Review as the starting input
- **AND** that command succeeds and dispatches exactly one Apply successor within its observed command interval
- **AND** the parent accepts the separately matched Apply notice during that same second turn or in a new third turn
- **AND** there are no other follow-up inputs or interventions and all other probe checks pass
- **THEN** the stock probe ends observation when the turn that accepted Apply ends, without waiting for another turn
- **AND** it reports attributed Review wake-up, zero interventions and a passing verdict in both cases

#### Scenario: A command cannot establish which input woke the parent
- **WHEN** the parent advances Review before accepting its notice or on a different turn, or the notice steers an active turn
- **THEN** the stock probe preserves independent command and dispatch evidence and cannot pass the idle wake-up check

#### Scenario: Another input starts the advancing turn
- **WHEN** another request starts the next parent turn, or the structured history leaves its starting input ambiguous, and the parent accepts Review on that turn before a successful exact Review advance dispatches Apply
- **THEN** the stock probe preserves independent command and dispatch evidence and withholds Review wake-up attribution

#### Scenario: An extra input remains unexplained
- **WHEN** the Review wake-up is proven but the Apply request lacks a unique receipt or acceptance, or another input has unknown origin
- **THEN** the stock probe retains the Review evidence and reports an unknown intervention count and an inconclusive verdict
- **AND** an absent or ambiguous Apply match makes the total unknown even if no unmatched request appears in the event history
- **AND** any independently identified human input or approval remains visible in the intervention counts
