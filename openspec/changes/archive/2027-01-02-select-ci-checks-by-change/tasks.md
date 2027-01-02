# Tasks

## 1. Select checks by path

- [x] 1.1 Implement the [path table](design.md#combine-matching-checks) in one small selector. Test exact selections for each group, combinations, skills, shared fixtures and unknown paths. Confirm both root package files use the same rule, selecting `checklist`, `stock-fresh`, `harness` and `trial-greeting`, without reading their contents.
- [x] 1.2 Collect changed paths from the pull request and push comparisons in the design. Use temporary Git histories to prove that a later docs commit cannot hide earlier code, a deletion or a move from code to docs. Verify empty and unavailable comparisons select the full suite.
- [x] 1.3 Document the groups and mixed changes in `CONTRIBUTING.md`. Check the examples against the selector tests.

## 2. Run the selected checks

- [x] 2.1 Add focused documentation, TypeScript and combined commands to `.github/verify.sh`. Test the command lists, including that docs alone omit the general unit suite, build and trials. Confirm the TypeScript group includes `test:docs:archived` and that a docs-test edit selects it. Preserve the existing full checklist and `stock-fresh` controls.
- [x] 2.2 Wire selection into `.github/workflows/verify.yml` for both events. Check all existing job names, conditions, isolated commands and aggregate dependencies against the full and reduced selections. Confirm unselected jobs skip setup.
- [x] 2.3 Make `Repository verification` check selection and results. Test passing full and reduced runs, failed or invalid selection, missing or skipped selected checks, failures and cancellations. Include a failed `trial-decisions` in a full run.
- [x] 2.4 Update the hosted verification table and local commands in `CONTRIBUTING.md`. Run the documented focused checks and verify the stated work matches their output.

## 3. Verify the candidate

- [x] 3.1 Run the selector and workflow tests and `bash .github/verify.sh checklist` on the final candidate with pinned Node. Record the results, including archived documentation and strict OpenSpec validation.

## Workflow follow-up

- On the draft PR, verify the CI edits select all 25 checks and the aggregate passes under existing branch protection. Record the hosted results and independent review in the PR.
- After human approval and manual merge, check the `main` push. On the first ordinary reduced PR, confirm the expected jobs skip without leaving pending required checks.
