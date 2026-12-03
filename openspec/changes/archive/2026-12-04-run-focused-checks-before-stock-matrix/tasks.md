# Tasks

## 1. Worker assignments and development guidance

- [x] 1.1 Update Apply, Repair, and Verify prompts to check declared test prerequisites in the actual test environment and run relevant low-cost checks before an expensive matrix. Direct Verify to report a reproduced blocking defect as findings once commands settle, report unmet prerequisites that prevent verification as blocked, and run and record all agreed checks on the final candidate before returning clean. Use the workflow harness to assert prompt delivery in initial and repair rounds and to check that findings route through Repair and fresh Verify, a prerequisite block stops the run, and the clean route retains its check evidence and gates.
- [x] 1.2 Update the Review prompt to reuse the current clearance assessment for strict validation and isolated archive, independently review the full plan, and run any agreed check beyond the assessment's scope. Use focused workflow-harness assertions for the prompt and run the existing Review regressions covering retained scenarios, freshness, and the result-time assessment.
- [x] 1.3 Update the README development guidance for `.node-version`, the runtime inherited by child processes, dependency smoke checks, and use of the existing stock `--case` selector. Verify the pinned runtime and dependency checks from the directory that will run the tests. Document the definitions of the two elapsed milestones from the first independent Verify call to the first Loop-accepted actionable finding and to Loop's acceptance of clean Verify for the final candidate. Describe the available historical evidence, including the reproducer and overlapping stock matrix.

## 2. Packaged smoke and verification handoff

- [x] 2.1 Use the existing packaged `fresh` case and deterministic worker fixture to assert delivery of the relevant Review, Apply, and Verify instructions and exercise the existing clean lifecycle. Run `npm run test:stock -- --case fresh` with the pinned runtime after the focused checks. Extend stock coverage only if the agreed implementation affects stock behavior covered by additional cases.
- [x] 2.2 Record the implementation checks run on the Apply candidate and their results for the independent verifier.

## Independent Verify acceptance

Before returning clean, Verify runs and records the focused regressions, `npm test`, `npm run typecheck`, `bb plugin types --check`, `bb plugin build`, and the agreed packaged smoke on the final candidate with the pinned runtime. Verify strictly validates the named change and compares the two delta blocks with the canonical scenarios.

## Post-verdict timing report

After Loop accepts clean Verify or the run ends without it, the run observer reports the two elapsed times from recorded run evidence as described in design decision 4. Mark an absent finding, final acceptance that was not reached, or a duration with unavailable timestamps as applicable. Report command durations and overlapping work separately.
