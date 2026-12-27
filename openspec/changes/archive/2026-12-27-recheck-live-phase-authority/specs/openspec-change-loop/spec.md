# Spec Delta

## ADDED Requirements

### Requirement: Current evidence governs live phase actions and Stop

Loop SHALL require fresh proof for clearance, new result acceptance, native Archive authorization and Stop cancellation. Loop SHALL check the latest durable facts that govern each action when recording its grant, acceptance, intent or cancellation claim. It SHALL preserve contradictory evidence across reload and stale observations. Compatible progress on the same target SHALL allow an otherwise eligible action to proceed.

#### Scenario: An overlapping inspection records competing activity

- **GIVEN** a worker action or a Stop request has read proof of the unique original live turn
- **WHEN** an overlapping inspection, including after reload, records a competing turn start or another request and accepted input on the same turn before the first action commits
- **THEN** Loop grants no new clearance, accepts no new result, authorizes no native Archive invocation and sends no BB cancellation through the stale action
- **AND** the conflict survives a later save of the older clean observation, even if the original request and turn still match
- **AND** an explicit owner Stop remains saved and the applicable claims stay held

#### Scenario: A concurrent observation confirms the original dispatch

- **GIVEN** a worker action or Stop has fresh proof of the original live turn and its other gates pass
- **WHEN** an overlapping inspection records a matching request alone or the matching accepted start for that turn before the action commits
- **THEN** Loop preserves the compatible facts, grants clearance once, accepts the new result once, authorizes the one Archive invocation or claims and sends the eligible cancellation, as applicable
- **AND** an unrelated notice or cleanup receipt leaves eligibility intact

#### Scenario: Evidence for a live action is incomplete

- **WHEN** a caller can identify the original request but cannot prove the exact original live turn required for the action
- **THEN** Loop grants no clearance, accepts no new result, authorizes no native invocation and sends no active-turn cancellation
- **AND** a status projection or a saved matching request identity supplies no missing authority

#### Scenario: A queued Stop target changes before cancellation

- **GIVEN** Stop is proving the exact queued first message and the queue proof was valid when read
- **WHEN** a fresh BB read or a concurrent durable observation shows the original dispatch has begun before the cancellation claim
- **THEN** that Stop sends no BB cancellation and does not switch to the now-active target
- **AND** an explicit owner Stop remains saved, while an unchanged exact queue with complete proof remains eligible under the existing gates

#### Scenario: BB activity changes beyond the local cancellation decision

- **WHEN** Loop requests BB's thread-wide Stop after claiming a cancellation for a verified target
- **THEN** Loop records the actual BB response for that claim and preserves the owner Stop when applicable
- **AND** the response gives no guarantee that only the originally verified turn was affected and supplies no settlement proof
