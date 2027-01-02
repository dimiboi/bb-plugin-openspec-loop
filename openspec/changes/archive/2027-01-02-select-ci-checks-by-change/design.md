# Design

## Context

The [proposal](proposal.md) covers the motivation. The Verify workflow runs a fixed matrix through `.github/verify-isolated.sh` and `.github/verify.sh`. Branch protection requires individual job names as well as `Repository verification`. The aggregate also covers `trial-decisions`, which has no separate protection rule.

## Goals / Non-Goals

Use one path policy for draft and ready pull requests and pushes to `main`. Keep the existing commands reproducible locally. Leave file contents, dependency graphs, version numbers and individual source modules out of selection.

## Decisions

### Compare the entire candidate

Use one small selection job. For a pull request, compare the event's base commit to the merge commit under test. For a push, compare the event's before and after commits. Comparing only the last commit would miss earlier changes in the same push or pull request.

Fetch enough history in this job to compare both trees. Read Git's NUL-delimited paths with rename detection disabled so a move contributes both the deleted and added paths. Treat paths as data. Use the full suite for an empty or unavailable comparison. A selection job that fails to produce a valid result blocks verification.

### Combine matching checks

| Changed paths | Checks |
| --- | --- |
| Root `README.md`, `CONTRIBUTING.md`, `PLUGIN_OVERVIEW.md`, `AGENTS.md`, `CLAUDE.md` and Markdown under `docs/`, `openspec/specs/` or `openspec/changes/` | Run `tests/docs.test.ts`, `npm run test:docs:archived` and strict OpenSpec validation |
| Root `package.json` or `package-lock.json` | Run the full `checklist`, `stock-fresh` (including its packaged Review controls), `harness` and `trial-greeting`, which exercise the `test:harness` and `test:trial` scripts that `package.json` defines |
| Direct children of `tests/` matching `*.test.ts` | Run `npm test`, `npm run typecheck` and `npm run test:docs:archived` |
| Direct children of `tests/` matching `test_bb_*.py` | Run `harness` |
| Anything else, including skills, fixtures, CI, configuration and plugin code | Run all 25 existing checks |

Take the union across paths. Run each command once where groups overlap. For example, docs plus TypeScript tests need the Node suite, type check, archived docs and strict validation. The Node suite runs the docs test against current specs only, and `test:docs:archived` reruns it after archiving every active change, so a test edit selects both. The complete checklist covers both groups. Keep the existing checklist command intact and use focused commands for its subsets. Documentation alone starts no general unit suite, build or delivery trial.

### Keep required jobs visible

Keep both workflow triggers unconditional. Workflow path filters or a shortened matrix can leave required names missing. Use stable named jobs with job-level conditions so unselected work skips runner setup. Share the existing setup and isolated runner through YAML anchors. Keep the pinned tools, read-only permissions and checkout credential settings.

Have the selector identify the checks to run and the scope of `checklist`. Use the same selection for scheduling and the always-running `Repository verification` job. Require successful selection, successful results for all selected jobs and intentional skips only. Reject missing results, failures, cancellations and unexpected skips. A blanket rule accepting skipped jobs could hide a failed prerequisite.

## Risks / Trade-offs

- Package changes can affect runtime behavior or the scripts that CI calls → exercise installation, build, a real packaged delivery, the harness script and one trial through the trial script. Broader integration cases remain outside this group.
- A new path could miss coverage → keep the reduced groups narrow and default to full verification.
- This workflow change itself selects every check → prove the reduced combinations locally, confirm the full path on the draft PR and inspect the first ordinary reduced PR for skipped checks and merge eligibility.
