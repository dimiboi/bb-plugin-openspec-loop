# Greeting Specification

## Purpose
Describe the greeting CLI.

## Requirements

### Requirement: Plain greeting
The CLI SHALL print a greeting for the supplied name.

#### Scenario: Greet Ada
- **WHEN** invoked as `greet Ada`
- **THEN** stdout is `Hello, Ada!` followed by a newline
