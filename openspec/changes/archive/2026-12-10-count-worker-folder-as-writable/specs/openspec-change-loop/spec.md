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

#### Scenario: A reported writable scope misses a required root
- **WHEN** a worker requests begin clearance and its reported scope covers neither the pinned checkout nor the planning root, or misses one of them
- **THEN** clearance is refused before any workspace edit
- **AND** the refusal names the first missing root and the folders the worker reported, and says to report the working folder and any additional writable folder that contains the missing root
- **AND** the worker can request clearance again in the same call with a corrected scope
