## ADDED Requirements

### Requirement: JSON greeting
The CLI SHALL support --json and return an object containing only the message field.

#### Scenario: JSON greeting for Ada
- **WHEN** invoked as `greet --json Ada`
- **THEN** stdout parses as an object whose sole field is message with value Hello, Ada!
