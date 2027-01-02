# Tasks

## 1. Saved progress and shared view

- [x] 1.1 Group saved attempts and conditional plans under four phases. In `tests/phase-execution.test.ts`, check consecutive repairs under Verify, a return to Review with invalidated results, pagination, incomplete history and privacy. Each attempt appears once and old results cannot imply current success.
- [x] 1.2 Render the shared strip, headings and agent rows in chat and the panel. Keep compact composer access. Remove the separate ledger, inspection requests and visible internal IDs. In `tests/execution-app.test.ts`, check default expansion, manual expansion across refresh, planned tasks, observed timing, verified worker links, deleted workers and exact Stop targeting.
- [x] 1.3 Distinguish a blocked revision from a normal reservation, rejection and uncertain attachment. In the same UI tests, show the reviewer’s outcome and who needs to act, with no agent, link or Stop for the blocked launch.
- [x] 1.4 Keep the question and change context in `src/decision-form.tsx` without the ID block. In `src/execution-app.tsx`, use neutral composer guidance unless the exact opening is verified. Test missing and replaced forms under the same decision, response, resumption, permission blockers, archive confirmation, release and owner closure.
- [x] 1.5 Update `docs/guides/follow-progress.md` and related progress references. Run the focused Node tests above and `tests/docs.test.ts` with the pinned Node version.

## 2. Packaged evidence

- [x] 2.1 Update `tests/bb_rendered_decision.py` and the contributor guide for the clean, repair, revision, decision and coexistence journeys. Compare rendered phase rows and outcomes with independent run evidence. Reopen an earlier worker after reload and check its identity. Preserve side-effect counts and keep identifiers out of reports.
- [x] 2.2 Connect the existing `--uncertain-apply` control to the browser observer in `trial-greeting`. After reload verify that Apply has no verified attachment, worker link or Stop. Preserve the existing non-rendered restart checks.
- [x] 2.3 Run the isolated `trial-greeting`, `trial-revision-within` and `trial-decisions` jobs with `LOOP_RENDERED_DECISION=1` and the hosted verification checklist. Record rendered observations, checks and teardown. CLI evidence alone cannot verify the UI.

### Progress view acceptance

Review rendered examples of initial Review, blocked revision, active repair and confirmed archive with checkout released. Compare the same blocked state at normal and narrow widths. Check the card, single overall badge, thin unlabelled strip, compact unboxed headings, chevrons, current-row emphasis, short task labels, muted future roles and separate planned recheck row against the representative views in the design. Check that task and status text stay legible at both widths. Judge the visible hierarchy and spacing using the same saved state.

Use focused behavior checks where they cover gaps, including the collapsed parent-wait status, replacement of the planned recheck row by its recorded attempt, and Complete only after both archive confirmation and release. Keep the existing rendered and exact-evidence checks for worker navigation, timing, Stop, decision guidance and closeout.
