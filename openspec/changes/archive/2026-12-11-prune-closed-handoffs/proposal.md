# Proposal

## Why

Loop never deletes a handoff. Closing one only marks it closed, so the plugin database grows with every handoff ever started. Two weeks of real use produced 39 handoffs in a 4.3 MB file, averaging about 72 KB each. Every start also loads and parses every stored handoff, including closed ones, to look for open claims, so start gets slower as history accumulates.

## What Changes

- Loop records when each handoff closes.
- Loop deletes a closed handoff 30 days after it closed. It never deletes an open handoff or one that an archive hold still references.
- After deletion, `status`, `close` and `resume` for that handoff or its run ID report an unknown handoff. The change's durable record stays in its archived OpenSpec change in Git.
- **BREAKING**: a closed handoff no longer stays readable indefinitely. This includes an abandoned initial submission, whose handoff and attempt stay inspectable for 30 days after closure. Its identifiers, attempt, last phase, result, decision and evidence remain available for 30 days after closure.
- Detecting a peer closeout during the archive gate no longer depends on how many closed handoffs are stored, so deleting old handoffs cannot let a stale gate authorize a native archive.
- Start looks only at open handoffs when checking claims, instead of parsing every stored handoff.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `openspec-change-loop`: closed handoffs stay available for a 30-day retention period instead of indefinitely, and Loop deletes them after that period without weakening claim or archive-gate protection.

## Impact

- `src/handoffs.ts`: closure timestamp, pruning, the open-handoff query, the latest-handoff lookup and a monotonic per-root closeout generation.
- `src/loop.ts`: the status lookup without a handoff ID uses the new latest-handoff query.
- `openspec/specs/openspec-change-loop/spec.md`, `docs/reference/cli.md` and `skills/openspec-loop/SKILL.md`: the retention period.
- Tests in `tests/workflow.test.ts`, `tests/native-closeout.test.ts` and `tests/phase-preferences.test.ts`, and the shared harness in `tests/fixtures/workflow-harness.ts`.
- Plugin database schema: one new table for closeout generations. Loop supports no earlier plugin versions, so there is no migration.
