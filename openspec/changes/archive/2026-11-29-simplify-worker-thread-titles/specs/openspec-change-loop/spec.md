# Spec Delta

## ADDED Requirements

### Requirement: Worker thread titles at creation

When creating a worker, the loop SHALL set its title to the capitalized role, one space, a middle dot (U+00B7), one space, and the run’s exact change name. This display format SHALL apply only at creation and SHALL preserve lowercase role identifiers and existing worker bindings.

#### Scenario: New workers for a named change

- **WHEN** the loop spawns a worker for the change `add-search`
- **THEN** its title exactly matches the entry for its role in the following table

| Role identifier | Spawn title |
| --- | --- |
| `author` | `Author · add-search` |
| `reviewer` | `Reviewer · add-search` |
| `implementer` | `Implementer · add-search` |
| `verifier` | `Verifier · add-search` |

#### Scenario: Reuse a worker created under the previous format

- **WHEN** the loop dispatches another assignment to a bound reviewer titled `OpenSpec reviewer · add-search`
- **THEN** that same thread receives the assignment and retains its title.
