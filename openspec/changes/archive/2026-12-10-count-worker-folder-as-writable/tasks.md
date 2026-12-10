# Tasks

## 1. Actionable writable-scope refusal

- [x] 1.1 In `confirmWritable` in `src/host-workspace.ts`, keep the check and its order (checkout, then planning root) unchanged, and replace the refusal text. The new text keeps the phrase "writable scope", names the first missing root, lists the reported roots (or says none were reported), and tells the worker to report its working folder, which is the pinned checkout, plus any additional writable folder that contains the missing root, or `unrestricted` only when its permission policy has no folder limit. Verify with assertions in `tests/preflight.test.ts`:
  - a store workspace with no reported roots is refused with a message naming the checkout and saying none were reported;
  - the existing store case, which reports only the implementation checkout, names the store root as missing and lists the reported checkout;
  - the existing accepting cases still return `true`.

## 2. Assignment wording

- [x] 2.1 In `src/workflow.ts`, replace the begin-clearance sentence shared by every phase assignment so it tells the worker to pass handoff, attempt and phase with its working folder, which is the pinned checkout, and every additional writable folder it was given, such as a registered store's folder, as roots, and to pass `unrestricted: true` only when its permission policy has no folder limit. Verify with a prompt assertion in `tests/workflow.test.ts` for Revise, Apply and Archive assignments.
- [x] 2.2 Add one sentence to the workspace checks paragraph of `docs/guides/start.md` saying that editing workers report their working folder and any extra writable folders, and that clearance names a missing root. Verify with the docs test.

## 3. Integration

- [x] 3.1 On the Node version in `.node-version`, run `npm run typecheck`, `npm test`, `bb plugin types --check`, `bb plugin build` and the docs test, and confirm all pass.
- [x] 3.2 Run `npm run test:stock -- --case fresh` and confirm it still reaches `confirmed-archive`, as a no-regression check on the packaged workflow. The new assignment wording is covered by the prompt assertions in 2.1, not by this run, because the stock fixture workers report fixed roots.
- [x] 3.3 Run `openspec validate count-worker-folder-as-writable --strict` and confirm it passes.

## Workflow follow-up

- After archive, commit, push `main` and update the installed plugin so new handoffs receive the new assignment wording.
