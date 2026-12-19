## MODIFIED Requirements

### Requirement: Direct Verify from accepted Apply evidence

Loop SHALL allow an explicit owner resume or an eligible automatic recovery to start a new independent Verify from a matching accepted Apply checkpoint after a failed live Verify. Loop SHALL require the shared settlement proof and validate the checkpoint at resume and first Verify clearance.

#### Scenario: An interrupted Verify qualifies for direct entry

- **GIVEN** the handoff is pending, exactly bound, and has no archive intent or outcome
- **AND** the current terminal stock attempt ended in a failed live Verify before Loop accepted a verdict for that call
- **AND** stock's preceding successful live Apply matches Loop's accepted `done` by attempt, call, worker, exact result under its submitted protocol (including the authenticated receipt where issued), and full snapshot fingerprint
- **AND** the current full snapshot matches the checkpoint, the workspace and change directory match their pinned identities, and the same owner answers are in force with no outstanding decision, revision, or Review finding
- **WHEN** the owner requests ordinary resume or resume with `--verify-only` and the full settlement proof passes
- **THEN** the winning reservation submits one new stock attempt with the bound run as predecessor and a fresh live Verify as its first call
- **AND** if the current attempt itself started at Verify, Loop can use the same accepted Apply only when the intervening attempts form a proven chain of direct Verify entries for that checkpoint with no intervening accepted Verify or Apply

#### Scenario: The settled handoff is ineligible for direct Verify

- **WHEN** the settlement proof passes but the checkpoint, inputs, identity, answers, or prior Verify disposition do not qualify for direct entry
- **THEN** ordinary resume follows its existing routing, including independent Review and Apply for an existing implementation where allowed and required owner decision or revision gates
- **AND** an explicit `--verify-only` request reports the mismatch and preserves the handoff, accepted evidence, and claims with zero new reservations or submissions

#### Scenario: The first Verify requests clearance

- **WHEN** the live child of a bound direct Verify attempt requests its first clearance
- **THEN** Loop revalidates the exact failed predecessor, stock Apply against Loop's accepted result, the current full snapshot and pinned identity, and the same owner answers
- **AND** conflicting or missing evidence blocks clearance and Archive, preserves the claims, and starts no other route from the worker call
- **AND** checkpoint revalidation applies only to that first clearance; calls after that clearance has been granted (a Verify retry, a repair Apply, a re-Verify, Archive) get the ordinary predecessor checks, which require exact receipt and routing validation on receipt runs and canonical equivalence on full-verdict runs

#### Scenario: A failed Verify retry keeps direct entry

- **GIVEN** an attempt ran Apply, then a live Verify that failed, then that Verify's automatic retry, which also failed
- **WHEN** Loop evaluates direct Verify eligibility and status builds the recovery action
- **THEN** the attempt still qualifies from the same accepted Apply, status offers the `--verify-only` action, and resume submits a direct Verify
- **AND** a direct Verify attempt whose Verify failed and was retried can itself be followed by another direct Verify from that Apply

#### Scenario: A direct Verify repairs in the same attempt

- **WHEN** a direct Verify attempt accepts findings and takes the repair route
- **THEN** the attempt resolves the Apply skill and phase-model selections the repair needs, and Loop clears the repair Apply and the re-Verify as the phase sequence Verify, Apply, Verify and then Archive, including a Verify retry
- **AND** Loop's resume-ancestry and settlement checks accept such a run, including after a reload

#### Scenario: Fresh Verify returns a verdict

- **WHEN** direct Verify checks the candidate
- **THEN** the fresh independent worker receives the outstanding accepted Verify findings and repair evidence
- **AND** an accepted findings verdict takes the existing repair route in the same attempt: a repair call receives the findings and a fresh independent Verify checks the repaired candidate, under the existing round and progress limits
- **AND** the attempt stops for the owner when those limits are reached, when a repair or Verify block is not retryable (Loop forced it from a pending Apply decision or drift, it requests a plan revision, or it is the block of a retry call), or when a call's automatic retry fails or is denied clearance, with no Archive on that attempt
- **AND** a repair block that requests a plan revision stops a direct Verify attempt, which has no Revise or Review calls, even when Loop recorded it as an automatic revision; Loop records no owner decision, and the next ordinary resume routes the revision through entry `revise` with no owner decision, then Review, Apply and Verify
- **AND** only a fresh accepted clean independent verdict on current inputs makes the regular native Archive path eligible

#### Scenario: A later operation checks resume ancestry

- **WHEN** Loop checks settlement for a handoff whose stock ancestry includes a direct Verify entry, including when a later attempt takes the ordinary route
- **THEN** Loop recognizes the direct Verify entry and validates its call provenance, predecessor, and workers, alongside the other supported entries and stock replay evidence
- **AND** release still requires settlement of the full ancestry and the applicable closeout proof

#### Scenario: Both archived Verify workers failed during an outage

- **GIVEN** a matching accepted Apply checkpoint, two archived Verify provider failures without a verdict, matching declines of further provider retries, complete command exits in the first worker and no commands or clearance in the second
- **WHEN** the shared proof passes and the owner explicitly requests ordinary or `--verify-only` resume
- **THEN** Loop starts one fresh independent Verify from Apply without repeating Review or Apply first, contacting the former workers or discarding their failures
- **AND** the same proof applies to a handoff created before this behavior
- **AND** changed inputs, answers or identity invalidate direct entry and require the applicable review or inspection route
- **AND** an eligible automatic recovery under a pinned recovery policy uses the same direct entry and checkpoint checks before dispatch and at first clearance

#### Scenario: The initial direct Verify call fails before clearance

- **GIVEN** a direct Verify attempt using full-run receipts whose initial worker failed before Loop granted clearance, including after a checkpoint refusal
- **WHEN** a replacement requests the first clearance for that attempt
- **THEN** Loop SHALL revalidate the complete entry checkpoint, including predecessor settlement, the prior Apply under its submitted protocol, inputs, identity and owner answers
- **AND** a missing or conflicting proof keeps the claims held and grants no clearance, while a valid entry still requires the failed worker to settle
- **AND** after the first grant the existing later retry, repair and re-verification rules apply

### Requirement: Canonical verdict equivalence

On a full-verdict run a stock verdict SHALL match Loop's recorded kind, findings and scope exactly. Evidence SHALL match after stripping the exact recorded fingerprint prefix from either copy when present. Any other difference in these fields refuses clearance and names the field. For a compact acknowledgement, Loop SHALL verify its binding to the accepted call and use the saved verdict.

#### Scenario: Evidence forwarded without its prefix clears

- **WHEN** a full-verdict worker returns its original submission instead of Loop's accepted copy, so stock evidence lacks the fingerprint prefix Loop recorded
- **THEN** the next phase's clearance succeeds

#### Scenario: Changed verdict still refuses

- **WHEN** a full stock verdict differs from Loop's record in kind, findings, evidence wording, or scope
- **THEN** clearance refuses and names the differing field

#### Scenario: Full runs route on the committed verdict
- **WHEN** Loop accepts a Review, Revise, Apply including Repair, or Verify result on a newly submitted full workflow
- **THEN** Loop validates and saves the full structured verdict once before issuing a compact receipt bound to its version, handoff, attempt, run, phase, call, worker, checked workspace fingerprint, verdict and routing decisions
- **AND** the worker returns only that receipt, verdict kind and essential typed routing fields to stock, without evidence, findings, checks or scope prose
- **AND** decisions about the next phase, retry, revision or checker progress use structured facts, never parsing, comparing or regenerating evidence prose

#### Scenario: A receipt or routing field does not match
- **WHEN** a result is missing, altered, substituted from another acceptance, replayed against a different identity, or accompanied by missing, extra or changed routing fields
- **THEN** Loop refuses successor clearance on that result, including after reload and a retry of the refused clearance
- **AND** neither a full verdict nor checker correction can replace the missing proof, and no such result enables a write, archive or release

#### Scenario: A previously submitted run completes after an upgrade
- **WHEN** stock history includes an earlier full-verdict submission or a single-phase acknowledgement
- **THEN** Loop uses the protocol pinned for that submission, retaining existing comparison, refusal, retry, recovery and settlement behavior
- **AND** an unrecorded refusal remains a block, and Archive retains its existing observation protocol

#### Scenario: A worker fails before it can return a receipt refusal

- **GIVEN** a full receipt run where a successor fails before returning its refused clearance to stock
- **WHEN** its retry requests clearance
- **THEN** Loop SHALL check the actual predecessor's identity, entire receipt and routing fields against the durable acceptance again, including after reload
- **AND** a missing or mismatched proof leaves the handoff and grants unchanged and cannot authorize a write, Verify, Archive or release
- **AND** a valid predecessor allows the ordinary settled retry, preserving the existing rules for a first call without a predecessor and for a result already accepted before its return was lost
