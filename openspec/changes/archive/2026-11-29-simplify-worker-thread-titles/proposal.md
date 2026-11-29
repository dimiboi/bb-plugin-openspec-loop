# Proposal

## Why

Every child thread currently starts with the same word, `OpenSpec`. Putting the role first makes it easier to pick out the author, reviewer, implementer, or verifier in the thread list.

## What Changes

- Give each new worker a title in the form `Role · <change>`, with the capitalized role and the run’s actual change name.
- Apply the format at creation only. Existing workers keep their titles and continue receiving assignments through their current role bindings.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop` gains an exact display-title requirement for newly spawned workers.

## Impact

The change affects the title passed to `threads.spawn` in `src/coordinator.ts`. The coordinator tests will check that argument for all four roles.
