## MODIFIED Requirements

### Requirement: Stock CLI invocation context and errors
Loop SHALL use the loopback plugin CLI route for validation, every history page, and stop regardless of server PATH or BB CLI selection. Those commands, submission, and any listing used for discovery SHALL use the handoff's project and owning thread context on the intended loopback server. Discovery SHALL require proof of retention and listing coverage. Loop SHALL preserve stock results, report nonzero command exits as failures, and dispatch each requested command once.

#### Scenario: Controls run under a different ambient context
- **WHEN** validation, paginated history or stop runs with different server, project or thread values in the ambient environment
- **THEN** each command receives the intended loopback URL, project and owner, and history continues to return records across JSONL pages
- **AND** if Loop dispatches listing for discovery, it uses the intended loopback URL, project and owner, and discovery still requires proof of retention and listing coverage

#### Scenario: A dispatched stop fails
- **WHEN** stock BB Workflows reports a failure for a dispatched stop
- **THEN** Loop reports that failure and issues zero additional stop commands

#### Scenario: No Node or BB CLI on the server PATH
- **WHEN** the server's PATH resolves neither Node nor a BB CLI and Loop validates the full packaged workflow source, stops an active run, and reads that run's complete history across multiple pages
- **THEN** stock BB Workflows receives the complete source as one argument, Loop returns the stock stop result, and Loop's strict history reader returns all calls for the terminal run

#### Scenario: The route reports a failed command
- **WHEN** the loopback route answers a validation, history or stop request with a nonzero command exit code
- **THEN** Loop reports that command as failed with the stock diagnostic and does not treat its output as a result

#### Scenario: The route does not answer
- **WHEN** a validation, history or stop request receives no response within 30 seconds, or the route responds with a non-success HTTP status
- **THEN** Loop reports which stock command failed and why

#### Scenario: An owner stop dispatches a stock request successfully

- **WHEN** an owner stop sends a cancellation and receives a successful stock reply for its current request, including an eligible retry of a failed dispatch
- **THEN** Loop SHALL return the stock response fields, including the actual top-level `stopped` value when supplied, alongside its current handoff report
- **AND** a failure or a request that sends nothing SHALL report its own current state without inventing success or replaying a previous reply
- **AND** an acknowledged cancellation is not sent again, a late answer cannot replace newer state and ordinary status retains its existing contract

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

#### Scenario: Required history is missing before a receipt grant

- **GIVEN** a receipt run whose current attempt has an accepted predecessor required for clearance
- **WHEN** the worker or a replacement requests clearance and the required call or result is missing at the initial or final live check, or the required evidence for the clearance response cannot be prepared
- **THEN** Loop SHALL refuse before recording authority and leave the handoff, clearance, automatic steps and writer grants unchanged
- **AND** a failed worker cannot turn an incomplete history into proof of a first call
- **AND** valid first calls, existing clearances, settled retries after an accepted result with a lost return and direct Verify keep their existing evidence and settlement rules
