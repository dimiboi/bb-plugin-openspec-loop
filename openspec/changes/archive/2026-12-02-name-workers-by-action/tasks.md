# Tasks

## 1. Name workers at dispatch

- [x] 1.1 Replace the display-role lookup in `src/workflow.ts` with the stage verb and the two assignment-specific labels described in the design. Verify the only changed stock call option is `title` and that the title ends with a colon, one space and the exact change name.
- [x] 1.2 Extend the packaged workflow traces in `tests/workflow.test.ts` to compare literal titles alongside the dispatched stages. Cover a clean new plan, existing-plan Review with revision and re-review, immediate and carried Verify findings, and the explicit Archive reconciliation entry. Replace the old `Verifier · feature` expectation. Run `npm test` and confirm both the title assertions and existing owner-resume coverage pass.
