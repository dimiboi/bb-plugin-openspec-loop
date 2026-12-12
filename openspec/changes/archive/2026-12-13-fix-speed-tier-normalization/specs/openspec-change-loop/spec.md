# Spec Delta

## MODIFIED Requirements

### Requirement: Per-project phase model preferences

Loop SHALL offer an optional provider, model, reasoning and speed tier selection for each of the five phases in BB's OpenSpec Loop settings, for all projects and for each BB project. Preferences SHALL persist across reloads. At handoff start each phase SHALL use the starting project's selection, else the all-projects selection, else stock BB's effective inherited selection from the starting thread, subject to explicit acceptance at admission.

#### Scenario: Set and clear a phase override across projects

- **WHEN** a user opens Loop settings for the first time
- **THEN** the scope is All projects and each of the five phases shows "Starting thread"
- **WHEN** the user chooses Verify, picks a complete selection from BB's model picker, reloads settings and starts new handoffs in two projects that have no project overrides
- **THEN** both handoffs use the saved Verify selection and each inherits its own starting thread for the other four phases
- **WHEN** the user clears Verify
- **THEN** settings show "Starting thread" for Verify and the next handoff uses its own starting selection for that phase

#### Scenario: A project override takes precedence for one phase

- **GIVEN** All projects has saved Review and Apply selections
- **WHEN** the user opens the Scope list
- **THEN** it lists All projects and every BB project, including personal projects, with each project's override count
- **WHEN** the user selects project P
- **THEN** Review and Apply show the All projects selections, marked as inherited
- **WHEN** the user picks a different Review selection for P
- **THEN** the Scope list shows one override for P
- **AND** a new handoff started in P uses P's Review selection and the All projects Apply selection
- **AND** a new handoff started in another project uses the All projects selections for both phases
- **WHEN** the user clears P's Review selection
- **THEN** the next handoff started in P uses the All projects Review selection

#### Scenario: All phases sets a whole scope at once

- **WHEN** the user picks a selection in the All phases row of a scope
- **THEN** all five phases in that scope save that selection and other scopes are unchanged
- **WHEN** the user clears the All phases row
- **THEN** every phase in that scope returns to inheritance

#### Scenario: Choose saves a default immediately

- **WHEN** the user selects Choose on a phase that has no All projects selection
- **THEN** Loop saves BB's default selection as that phase's override without a further confirmation and shows it in the picker

#### Scenario: An out-of-date saved selection is not replaced silently

- **GIVEN** a saved selection names a model, reasoning level or speed tier that BB no longer offers
- **WHEN** the user opens settings and BB's picker offers a replacement before the user interacts with that row
- **THEN** Loop keeps the saved selection and shows a warning on that row naming the saved and replacement selections
- **WHEN** the user picks a selection in that row
- **THEN** Loop saves it and removes the warning

#### Scenario: A saved speed tier is kept but not dispatched

- **GIVEN** a phase's saved selection includes a speed tier
- **WHEN** a handoff dispatches that phase through stock BB that accepts only a provider, model and reasoning level for workers
- **THEN** the worker receives the saved provider, model and reasoning level without the speed tier
- **AND** settings show the saved tier and state that Loop does not use it yet

#### Scenario: An invalid edit is rejected

- **WHEN** a settings write names an unknown phase or project or supplies a partial or malformed selection
- **THEN** Loop reports the error and retains the previously saved preferences


## ADDED Requirements

### Requirement: Tier-less saved selection comparison

A saved selection that names no speed tier SHALL compare as the provider default tier rather than as a distinct or missing value.

#### Scenario: A tier-less saved selection reconciled to the default is not out of date

- **GIVEN** a saved selection for a phase names a provider, model and reasoning level but no speed tier
- **WHEN** the user opens settings and BB's picker reconciles the saved selection to the same provider, model and reasoning level with the default speed tier before the user interacts with that row
- **THEN** Loop shows no warning on that row and does not offer the reconciled value as a replacement
- **WHEN** every phase in the scope carries a tier-less record for the same provider, model and reasoning level
- **THEN** the All phases row reads as one shared selection rather than `Phases differ`

#### Scenario: A saved non-default tier receding to the default still warns

- **GIVEN** a saved selection for a phase names a non-default speed tier
- **WHEN** the user opens settings and BB's picker offers the same provider, model and reasoning level with the default speed tier before the user interacts with that row
- **THEN** Loop keeps the saved selection and shows a warning on that row naming the saved and replacement selections
