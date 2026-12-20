# Spec Delta

## ADDED Requirements

### Requirement: Phase model settings catalog machine

Loop’s Phase models settings SHALL read provider and model catalogs from one BB machine per scope, chosen as BB places a new thread. In a project scope, that machine SHALL be the host of the project’s default checkout, or its first checkout if none is the default. Otherwise it SHALL be BB’s primary host when BB lists that host and it is connected, or the first connected persistent host otherwise. Settings SHALL name that machine.

#### Scenario: A server without a primary host lists Pi models

- **GIVEN** a BB server that has no primary host and one connected persistent host on which Pi works in threads
- **WHEN** the user opens Phase models in All projects and selects Pi in the picker
- **THEN** the picker lists the Pi models that host offers
- **AND** settings name that host as the source of the models

#### Scenario: A server with a primary host keeps its catalog

- **GIVEN** a BB server whose primary host is connected
- **WHEN** the user opens Phase models in All projects
- **THEN** the picker lists the primary host’s models for every provider
- **AND** settings name the primary host as the source of the models

#### Scenario: A project scope uses its checkout host

- **GIVEN** project P whose default checkout is on host H, and a primary host that is not H
- **WHEN** the user selects P as the scope
- **THEN** the picker lists H’s models
- **AND** settings name H as the source of the models
- **WHEN** the user selects All projects again
- **THEN** the picker lists the primary host’s models

#### Scenario: A project without a known checkout host falls back

- **GIVEN** project P has no checkout, or its checkout host is no longer listed by BB or is disconnected
- **WHEN** the user selects P as the scope
- **THEN** the picker reads from the machine All projects would use and names it

#### Scenario: Choose uses the same machine

- **GIVEN** the scope’s catalog machine offers Pi and no other available provider has models
- **WHEN** the user selects Choose on a phase
- **THEN** Loop saves the default Pi selection from that machine
- **AND** in a project scope the lookup includes the project, so BB uses that project’s checkout on the machine

#### Scenario: No machine is available

- **GIVEN** BB has no primary host and no connected persistent host
- **WHEN** the user opens Phase models
- **THEN** settings state that no connected machine can supply models
- **AND** saved selections stay visible and unchanged, and **x** still clears a row
