# Tasks

## 1. Deliver the reviewed-plan instructions

- [ ] 1.1 Update the shared Apply directions in `src/workflow.ts`. Preserve the instruction to fix outstanding findings when all tasks are checked. In `tests/workflow.test.ts`, exercise the initial Apply prompt and assert that it protects all reviewed artifacts, names the sole exception of marking an existing checkbox complete in `tasks.md`, places implementation notes, repair details and test evidence in the phase result, and requires a blocked result with the proposed revision for the owner before editing the plan.
- [ ] 1.2 Exercise the packaged workflow with Verify findings returned on a fully checked plan and with saved Verify findings on resume. For each delivered Repair prompt, assert that the worker receives the outstanding findings, the direction to repair completed work, and all the editing, reporting and escalation instructions from task 1.1.

## 2. Verify the packaged workflow

- [ ] 2.1 Run `npm test`, `npm run typecheck` and `bb plugin build`. Confirm the three prompt cases pass alongside the existing plan-change and independent-review tests.
