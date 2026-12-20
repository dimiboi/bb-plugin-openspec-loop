# OpenSpec Loop development

## Find the relevant code

- **CLI, status and recovery.** Start in [`src/cli.ts`](src/cli.ts) and [`src/loop.ts`](src/loop.ts). Claims and persisted handoffs live in [`src/handoffs.ts`](src/handoffs.ts).
- **Phase behavior and stock integration.** Start in [`src/workflow.ts`](src/workflow.ts) for worker assignments and verdict routing, and [`src/stock.ts`](src/stock.ts) for transport and history.
- **Workspace evidence and native archive.** Follow the RPC handlers in [`host.ts`](host.ts) to the evidence and closeout code.
- **Tests.** Use [`tests/workflow.test.ts`](tests/workflow.test.ts) and its [shared harness](tests/fixtures/workflow-harness.ts) for coordinator regressions. Run `npm run test:stock -- --help` to list packaged integration cases.

See the [contributor source map](CONTRIBUTING.md#source-and-spec) for the full layout.

## Make and verify changes

- Prefer a BB-managed worktree. Check the target branch and base before editing. Don't edit files in a checkout held by an active delivery: Loop treats the change as drift.
- To ship work from a worktree branch, merge it into `main` in the checkout that has `main`, then push `main`. Never push a worktree branch, or a commit rebuilt from it, straight to `origin/main`.
- Reproduce the failure and trace it to the code that owns the decision. Check its callers, fix the root cause there, and verify the regression and the normal success path.
- Reuse existing code and fixtures. When changing handoff state, check how existing records and retries behave.
- Don't add migrations, rollback plans or compatibility paths for older handoffs or protocols; old loops are abandoned.
- Use the [canonical OpenSpec spec](openspec/specs/openspec-change-loop/spec.md) for requirements and scenarios. Update the affected requirement and operator docs when changing behavior.
- Use the Node version pinned in [`.node-version`](.node-version) for tests and child processes. Run `npm ci` if dependencies are missing.
- Start with a focused check. For broader checks, use the [verification checklist](CONTRIBUTING.md#verification) and record results on the final candidate. For docs-only changes, run `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.
- Test processes must not outlive their command. Stop every server or daemon you start in a checkout; leftovers block Loop's clearance.

## Workers are nondeterministic

- Never make a worker repeat an earlier result, and never route on model prose. Record each result once, pass its receipt, and branch only on facts the plugin checks itself. A worker's fields, typed or not, are claims.
- If the same failure comes back after one retry, fix the mechanism. Don't retry again or reword the prompt.
- Don't add retry paths or recovery branches, or raise limits, without evidence from real runs.
- Keep `catch` blocks in claim, handoff and archive code narrow. Concurrency tests need negative controls: conflicting outcomes and unrelated errors must still fail.
- Fix a delivery in the thread and checkout that own it. Put one change's defects into one repair instead of new increments.

## Keep the repository public

This repository is public. Specs, docs, code, tests, commit messages and branch names must stand on their own for an outside reader.

- **No pointers to private context.** Don't cite commit hashes, BB thread, environment, project or workflow-run IDs, or local files such as patches and receipts. Describe the revision or evidence instead, for example "the original release" or "a real project run". Commit hashes change whenever history is rewritten.
- **No names from outside this repository.** Don't name the owner's other projects, employers, clients or colleagues.
- **No personal data.** Use the `dimiboi` GitHub noreply identity for commits. Leave out real names, personal or corporate emails, home-directory paths, machine names and OS build strings. Write "macOS", not a Darwin version.
- **Placeholders in tests.** Use `fixture@example.invalid`, `example.com` and `thr_fixture_*` IDs.
- **Don't push BB worktree branches named after an environment ID.** Push only `main` or a branch with a descriptive name.
- **Before committing, scan the staged diff:** `git diff --cached | grep -nE '\bthr_[a-z0-9]{10}\b|\b(env|wfr)_[a-z0-9-]{8,}|/Users/|\b[0-9a-f]{7,40}\b'`. Remove anything that isn't a placeholder.
