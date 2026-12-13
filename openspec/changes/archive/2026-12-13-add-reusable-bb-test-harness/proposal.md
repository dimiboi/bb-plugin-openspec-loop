# Proposal

## Why

Contributors need to compare Loop builds on the same small repository and tell whether a BB parent continued on its own. The stock integration suite already starts a disposable instance, but its setup, scripted provider and case-specific controls are coupled. The scripted parent also follows a programmed response to completion.

## What Changes

- Extract the disposable BB setup for use by the stock runner and a separate trial command. Preserve the existing scripted stock cases and their assertions.
- Provide a repeatable, dependency-free greeting CLI fixture and a scripted delivery trial that checks real command output and native archive on disk.
- Add an explicitly selected live probe with an economical model-backed parent and real BB child threads. Observe whether one initial instruction carries the parent through a completion wake-up to a second dispatch.
- Produce a local report that identifies the fixture and plugin under test, distinguishes interventions from stock notifications, and records the result, cost evidence and teardown.

## Capabilities

### New Capabilities

- `bb-test-trials` covers the contributor-facing contract for running isolated scripted and live trials and interpreting their evidence.

### Modified Capabilities

## Impact

The implementation affects test support under `tests/`, a contributor command and its documentation in `CONTRIBUTING.md`. The current Loop phase protocol and production parent skill are outside this change. Lost-response experiments and decisions about who advances a handoff follow once the setup can measure them.
