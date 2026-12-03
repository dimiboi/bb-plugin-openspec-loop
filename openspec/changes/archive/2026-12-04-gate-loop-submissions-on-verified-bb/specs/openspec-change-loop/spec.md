# Spec Delta

## MODIFIED Requirements

### Requirement: Explicit handoff from exploration
The loop SHALL start only on the owner's instruction to run a named change through archive, with its agreed scope and acceptance criteria available to the workers.

#### Scenario: Exploration includes a probe
- **WHEN** a focused probe returns evidence during exploration and the owner continues discussing scope
- **THEN** the parent can use that evidence without the loop creating a change or dispatching a plan author

#### Scenario: Owner starts a run
- **WHEN** the owner starts a new named change from a parent thread with a usable OpenSpec environment
- **THEN** the parent skill invokes the trusted BB CLI without requesting a second confirmation
- **AND** when Loop verifies the acknowledgement and binds the run, the parent receives its workflow run ID and can inspect stock progress or failure
- **AND** if stock dispatches Propose, the plan author begins in that environment
- **AND** while submission remains unresolved, the parent receives the same durable pending handoff and its blocker for inspection

#### Scenario: Duplicate or conflicting start
- **WHEN** the same start is repeated while its run is open
- **THEN** the plugin returns the pending handoff while submission is unresolved or the same bound workflow ID once available, and only one first writer receives authority
- **AND** an open parent, worktree or active change claim is reported with its resource, handoff and owning parent, and instructions to inspect from that parent. The competing request dispatches zero stock runs or workers

#### Scenario: Aliases and linked worktrees contend by physical root
- **WHEN** separate parents start simultaneously from environments or checkout options that resolve to the same Git worktree root on one host and plugin database
- **THEN** exactly one reservation can submit and only its bound first worker can obtain clearance, even when the requests use separate database connections
- **WHEN** the parents use different linked worktree roots without another parent, active-change, legacy or archive-hold conflict
- **THEN** each worktree can progress independently

#### Scenario: A claim appears during preflight
- **WHEN** a request reaches mutable preflight and another invocation reserves the conflicting claim before that preflight fails, including when the winner creates or revises the plan
- **THEN** Loop returns the exact same-parent replay or the applicable ownership conflict from that reservation
- **AND** with no claim conflict the original preflight failure remains actionable

#### Scenario: A store remaps during admission
- **GIVEN** the early identity lookup sees one physical store and a later admission resolution selects a different physical store
- **WHEN** a peer in a different linked worktree claims the same active change in the second store and admission fails on that store before returning a workspace
- **THEN** Loop classifies the failure using the keys actually resolved for the failing check, reports the second store's active-change claim with the owning parent and inspection instructions, and dispatches no stock run

#### Scenario: The owner repeats start through an explicit checkout alias
- **GIVEN** an open handoff was requested with an explicit checkout path
- **WHEN** the same owner repeats the otherwise identical request with another explicit checkout path and a successful identity lookup matches the pinned host and complete canonical workspace
- **THEN** Loop returns the same pending handoff or bound run ID through status, preserves the original request, and creates zero reservations or submissions
- **AND** the submission version gate does not block this replay

#### Scenario: An alias retry cannot prove the same request and workspace
- **WHEN** an alias retry has a different owner, host, canonical workspace or other request option, lacks an explicit checkout in either request, or has only partial or failed workspace identity
- **THEN** the alias retry cannot replay the handoff and the existing ownership rules apply
- **AND** exact request replay still uses the stored request

### Requirement: Supported BB runtime

Loop SHALL declare BB 0.51.0 and Plugin SDK 0.6.216 as its minimum supported versions. Before reserving or submitting a new run, Loop SHALL require the detected BB server version to match the exact stock version qualified for worker inventory proof, currently 0.51.0. The submission gate SHALL apply before any resume scope decision or other resume mutation on that path.

#### Scenario: BB evaluates plugin compatibility

- **WHEN** BB checks the plugin manifest
- **THEN** BB 0.51.0 with SDK 0.6.216 satisfies the declared minimums and BB 0.50.x falls below them
- **AND** newer BB versions meeting the manifest floors can load Loop for inspection

#### Scenario: The BB server version is verified

- **WHEN** an otherwise eligible fresh start or owner resume would submit on verified stock BB 0.51.0
- **THEN** Loop proceeds through its existing checks and the winning reservation can submit once

#### Scenario: A new submission cannot qualify the server version

- **WHEN** a fresh start or an owner resume on the submission path observes an unverified server version or cannot read the version
- **THEN** Loop refuses the request with the detected version or an explicit unavailable lookup, the verified version, and any claims retained by the affected handoff
- **AND** the refused request creates zero reservations, submissions, scope decisions or changes to the saved handoff and its claims

#### Scenario: An owner inspects existing work without submitting

- **WHEN** an owner asks for status, repeats an exact or qualifying alias start, or resumes an unbound, closed or archive-intent handoff
- **THEN** Loop returns the existing status under its normal proof rules, even if the server version is unverified or unavailable
- **AND** the original receipt or saved outcome remains available and the inspection makes zero new stock submissions
- **AND** stop remains available under its existing eligibility rules

#### Scenario: Dispatch cannot qualify a moved-environment resume rejection

- **GIVEN** verified admission allowed an owner resume to submit
- **WHEN** stock returns the moved-environment rejection and the dispatch-time check detects an unverified BB version or cannot read the version
- **THEN** Loop keeps the resume pending and unbound, preserves predecessor evidence, and retains the checkout claim and any archive hold
- **AND** the pending submission diagnostic preserves the stock rejection text and reports the detected version or an explicit unavailable lookup, the verified version, the handoff, its held checkout path, and any archive hold with its planning root

### Requirement: Complete worker discovery for checkout release

Loop SHALL establish complete worker coverage across the bound run and its resume ancestry before any operation releases the checkout. When paged discovery leaves coverage uncertain, Loop SHALL identify the inventory gap and retain the checkout claim and any archive hold.

#### Scenario: A replacement worker appears after the first page

- **GIVEN** a settled run has a predecessor with a hidden, archived replacement worker on a later page of a multi-page inventory
- **WHEN** the owner requests release while that worker has a running command
- **THEN** Loop identifies the blocking predecessor, call and worker and retains the claim
- **WHEN** discovery accounts for every worker and all settlement and operation-specific checks subsequently pass
- **THEN** the requested release can complete

#### Scenario: A page boundary moves during discovery

- **WHEN** an unrelated thread changes position between page reads and a relevant worker can be skipped, even if the returned IDs are distinct
- **THEN** Loop independently accounts for the complete inventory before proceeding or reports a coverage blocker and retains ownership
- **AND** ordinary close, confirmed archive release and inspected resolution all require that proof

#### Scenario: An effective page limit can hide workers

- **WHEN** a capped first page appears short relative to the requested limit, or a capped membership witness returns the same distinct IDs as a scan that skipped a worker
- **THEN** Loop accepts completeness only if the response is below an established effective limit or independent evidence proves complete membership
- **AND** without that proof Loop reports a coverage blocker and retains the checkout claim and any archive hold

#### Scenario: Worker inventory cannot qualify the server version

- **WHEN** settlement reaches worker inventory proof and the stock list contract is unverified for the detected BB server version or the version cannot be read
- **THEN** Loop reports the inventory blocker with the detected version or an explicit unavailable lookup, the verified version, the handoff, the held checkout and any archive hold
- **AND** it preserves the claims and any already recorded outcome
