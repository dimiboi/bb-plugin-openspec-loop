# Tasks

## 1. Pin the stock worker selection

- [x] 1.1 Emit the shared `codex` / `gpt-6.2-sol` / `medium` selection as explicit literal options for the stock `agent()` call. Extend the shipped-workflow tests to inspect the options across all phases, including revision, repair, and Archive reconciliation.
- [x] 1.2 Use the existing stock validation path to surface an unavailable selection. Test that rejected validation returns the stock error and leaves start without a new handoff and resume without a replacement attempt.

## 2. Bind phase skills to the worker provider

- [x] 2.1 Resolve start-time skills for the worker provider and persist the provider with the selection. Test with a parent using a different provider and verify that an existing-plan handoff can still omit Propose.
- [x] 2.2 Refresh legacy skill selections atomically when preparing an owner-authorized resume that can run skill-backed phases. Test that a failed refresh preserves the earlier attempt, a successful refresh binds the new selections, subsequent resumes retain their pinned identities, and Archive intent observation needs no skill refresh.
- [x] 2.3 Update the README’s start and resume instructions with the fixed selection and Codex availability requirement. Check the description against the shipped workflow and skill resolution paths.

## 3. Check stock BB integration

- [x] 3.1 Supply the deterministic ACP tuple only in the temporary package used by the stock fixture. Run `npm run test:stock` and confirm that stock dispatch, independent checks, phase skill reads, resume, and native closeout still pass.
- [x] 3.2 Run stock `bb workflows validate` against the generated production source in a Codex environment and confirm its reported literal selection. Run `npm test`, `npm run typecheck`, `bb plugin types --check`, and `bb plugin build` on the production candidate.
