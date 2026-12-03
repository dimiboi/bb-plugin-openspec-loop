# Design

## Context

The inline workflow in `src/workflow.ts` supplies phase-specific instructions to stock BB Workflows. Verify can already report `findings` to schedule Repair and another independent Verify, or report `blocked` to stop the run. Review clearance already checks retained scenarios, runs strict validation, and performs a native archive in an isolated copy. The clearance returns findings from that assessment. Loop runs the assessment again when accepting a non-blocked Review result.

## Goals / Non-Goals

Express the sequencing in worker assignments and repository development guidance. Use the existing result schemas, verdict handling, native gates, and stock runner. Keep the agreed acceptance criteria specific to each change.

## Decisions

1. **Check the test environment where commands will run.** Apply, Repair, and Verify use the project's declared prerequisites. Here, select Node from `.node-version` (currently `24.22.1`) and check the version that test commands and their children resolve. The stock runner resolves `node` on `PATH` when Python loads the script. Check that the dependencies needed by the selected commands resolve and work in the actual checkout or disposable copy. In this repository that can include resolving a package's `dist` entry point or loading the SQLite native binding. Use `npm ci` with the repository's lockfile when installation is needed and the assignment permits it.
2. **Use a short check to decide whether to start the matrix.** Choose a relevant regression, direct reproduction, or `npm run test:stock -- --case <case>` when it can answer a specific question sooner. A proven defect on the current candidate warrants a located finding as soon as the verifier's commands settle. Missing runtime, dependency, or environment prerequisites that prevent verification warrant a blocked result with the cause and affected checks. Existing process reporting applies if settlement is uncertain. Every check agreed for final acceptance runs on the final candidate and is recorded in Verify's clean result, even if an earlier worker ran it.
3. **Use the clearance evidence at its demonstrated scope.** Review uses the current `begin` findings and native assessment for strict validation and isolated archive. The worker independently reads the full plan, compares it with the agreed brief and applicable canonical scenarios, and checks additional claims when needed. An assertion about exact post-archive inventory, for example, needs evidence beyond the clearance response. Continue using the existing Loop result-time assessment and input freshness checks.
4. **Define two elapsed milestones and report them after the verdict.** During Apply, document both intervals from the start of the first independent Verify call. The first ends when Loop first accepts an actionable finding. The second ends when Loop accepts a clean Verify for the final candidate after its agreed checks. During Apply, also document the available historical evidence. The historical reproducer took 429 ms and finished 10m 18s before that candidate's passing stock matrix. Other work overlapped that interval. Any estimate of savings needs separate evidence.

   After Loop accepts clean Verify or the run ends without it, a run observer uses the recorded run evidence to report the current run's elapsed times. If the run record shows no accepted actionable finding, mark that milestone as absent. If the run ends without clean Verify acceptance, mark final acceptance as not reached. If a timestamp needed to calculate either elapsed time is unavailable, mark that duration as unavailable. Report individual command durations and any overlapping work separately. This report is outside the tracked Apply tasks and the clean Verify gate.

## Risks / Trade-offs

- A dependency or runtime failure can resemble a candidate regression. Verify the actual test environment and give the reproduction and expected behavior for a candidate finding.
- The deterministic provider can confirm prompt delivery. The workflow harness supplies controlled verdicts to verify the existing routing. Use the packaged `fresh` case to smoke-test delivery to Review, Apply, and Verify. Broader stock coverage is required only if an agreed implementation change alters stock behavior exercised by the additional cases.
