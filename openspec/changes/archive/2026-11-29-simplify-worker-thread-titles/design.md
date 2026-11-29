# Design

## Context

In `src/coordinator.ts`, dispatch sends an assignment to the bound thread ID when one exists. Otherwise it calls `threads.spawn` with a title, records the role in plugin metadata, and binds the returned ID to that role.

## Goals / Non-Goals

Confine title formatting to the spawn argument. Renaming historical threads and changing how dispatch looks up an existing worker are outside the scope of this change.

## Decisions

Capitalize the first character of `attempt.role` when composing the title and append ` · ` and `run.request.change` verbatim. All four role identifiers are lowercase English words, so this yields the specified labels without a separate label table. Keep the original role value for metadata and binding.

## Risks / Trade-offs

A capitalization or separator typo would be visible in the thread list. Capture the actual title and metadata role in the coordinator’s spawn test double and compare each pair with literal expectations for a named change.
