# Proposal

## Why

`README.md` is a 128-line prose block. It serves owners, the parent agent, contributors and marketplace readers at once, and restates facts held in the spec, `SKILL.md` and the code. Neither people nor agents can find the part they need without reading all of it. It has also drifted. The status JSON fields and `stockStatus` values are documented nowhere except code. `PLUGIN_OVERVIEW.md` still describes the parent submitting an inline workflow, although `start` now submits it. Some CLI forms are undocumented.

## What Changes

- Replace `README.md` with a short entry page: what Loop does, requirements stated once, the two start commands, the phase lifecycle, and a documentation map that says which page answers which question.
- Add `docs/concepts.md`, a glossary and handoff state overview that the other pages rely on to stay short.
- Add task guides in `docs/guides/`: `start.md`, `follow-progress.md`, `review-repair-resume.md` and `close-out.md`. Each guide links to the governing spec requirements instead of restating them.
- Add lookup references in `docs/reference/`:
  - `cli.md`: every command, flag and error shape, with internal-only surfaces marked.
  - `status.md`: every status field and its JSON presence and nullability, dispositions, Loop-defined and stock pass-through status values, and recovery kinds.
  - `phases.md`: phase-to-skill mapping, worker selection, verdict schema and round limit.
- Add `CONTRIBUTING.md` with the source architecture, spec map, development setup, test commands and the verification timing policy. Drop the one-off historical timing note.
- Rewrite `PLUGIN_OVERVIEW.md` to match the current start flow and the README's opening.
- Add `tests/docs.test.ts`, which `npm test` already picks up. It fails when:
  - a CLI usage line is missing from `docs/reference/cli.md`;
  - a top-level status field is missing from `docs/reference/status.md`;
  - a relative documentation link or a link to a spec requirement heading does not resolve;
  - a spec requirement is not linked from any page in `docs/`.

Runtime behaviour, CLI output, the status JSON shape and `skills/openspec-loop/SKILL.md` stay unchanged.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This change restructures documentation and adds a repository test without changing any behaviour the spec describes, so `.openspec.yaml` sets `skip_specs: true`. The status JSON contract is documented in `docs/reference/status.md`, and the code remains its source of truth.

## Impact

- Files: `README.md`, `PLUGIN_OVERVIEW.md`, new `CONTRIBUTING.md`, new `docs/` tree, new `tests/docs.test.ts`.
- Unchanged: `src/`, `server.ts`, `host.ts`, `skills/openspec-loop/`, `openspec/specs/`, the package manifest and dependencies.
- Contributors: a change that adds a CLI usage or a top-level status field must also update the reference pages, or `npm test` fails.
