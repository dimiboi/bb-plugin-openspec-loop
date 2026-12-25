# Design

## Context

The repository pins Node and relies on a compatible BB CLI, plugin SDK, native SQLite and standalone OpenSpec. Stock cases start real disposable services.

## Goals / Non-Goals

Run mandatory checks on each pull request and main push. Leave the installed plugin and product behavior unchanged. Exclude native model logins, paid work and optional browser interaction.

## Decisions

Use read-only hosted jobs with a shared setup, pinned tool versions and no persisted checkout credentials. Give each stock case and deterministic trial an isolated matrix job. Keep check names stable across events and use a required summary that fails if a dependency fails or is skipped. Protect main after the draft proves these checks run successfully. Apply the rule to administrators and require a pull request with zero GitHub approvals. Retain independent verification as a contributor responsibility.

## Risks / Trade-offs

Parallel jobs use more runner capacity but keep services isolated. Pin actions to reviewed revisions and verify the standalone CLI download. Coordinate any future check renames with branch protection so existing pull requests can still merge.
