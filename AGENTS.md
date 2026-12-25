# OpenSpec Loop development

## Find the relevant code

- **CLI, status and recovery.** Start in [`src/cli.ts`](src/cli.ts) and [`src/loop.ts`](src/loop.ts). Claims and persisted handoffs live in [`src/handoffs.ts`](src/handoffs.ts).
- **Phase behavior and stock integration.** Start in [`src/workflow.ts`](src/workflow.ts) for worker assignments and verdict routing, and [`src/stock.ts`](src/stock.ts) for transport and history.
- **Workspace evidence and native archive.** Follow the RPC handlers in [`host.ts`](host.ts) to the evidence and closeout code.
- **Tests.** Use [`tests/workflow.test.ts`](tests/workflow.test.ts) and its [shared harness](tests/fixtures/workflow-harness.ts) for coordinator regressions. Run `npm run test:stock -- --help` to list packaged integration cases.

See the [contributor source map](CONTRIBUTING.md#source-and-spec) for the full layout.

## Keep delivery proportional

- Group related tasks that share an outcome and can ship together into one OpenSpec change. Map each task to acceptance criteria and keep its tracker entry. Split only when scope, risk or independent release requires it.
- Choose the least expensive capable model for each role. Reserve the strongest model for architectural decisions and concrete blockers.
- For agent behaviour, state the hypothesis and the observation that would disprove it. Use historical runs and inspect subsequent ordinary deliveries. Leave the question open if the relevant path hasn't occurred. Skip dedicated before-and-after model trials unless requested.

## Make and verify changes

- Prefer a BB-managed worktree. Check the target branch and base before editing. Don't edit files in a checkout held by an active delivery: Loop treats the change as drift.
- Start a descriptive branch from current `main` and open a draft pull request to `main`. Obtain independent review of the final candidate and resolve findings. Require passing GitHub Actions checks before marking it ready and merging through GitHub. Never push directly to `main` or bypass protection. Fast-forward the clean local `main` checkout from `origin/main` after merge and verify the main push checks.
- Reproduce the failure and trace it to the code that owns the decision. Check its callers, fix the root cause there, and verify the regression and the normal success path.
- Reuse existing code and fixtures. When changing handoff state, check how existing records and retries behave.
- Don't add migrations, rollback plans or compatibility paths for older handoffs or protocols; old loops are abandoned.
- Use the [canonical OpenSpec spec](openspec/specs/openspec-change-loop/spec.md) for requirements and scenarios. Update the affected requirement and operator docs when changing behavior.
- Use the Node version pinned in [`.node-version`](.node-version) for tests and child processes. Run `npm ci` if dependencies are missing.
- Start with a focused check. Use the hosted [verification checklist](CONTRIBUTING.md#verification) on the final candidate and record the results. For docs-only changes, run `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.
- Test processes must not outlive their command. Stop every server or daemon you start in a checkout; leftovers block Loop's clearance.
- Fix a delivery in the thread and checkout that own it, and put one change's defects into one repair.

## Code enforces, agents judge

Workers and the owning parent thread are models: their output varies between runs. Read [design principles](docs/design-principles.md) before adding a check, retry, recovery branch, limit or setting, or before editing a worker prompt or result schema.

- Code enforces invariants, produces its own facts and validates each worker result against its schema. It never interprets model-written text or makes a judgement call. Never ask a worker to copy or report something Loop already has.
- The independent checker judges correctness. Inside a run, typed results choose each step; any choice between different actions ends the run, and the parent picks one enum value. Beyond-scope and irreversible decisions go to the human.
- Validation errors from Loop's tool go back to the same worker in the same call. Otherwise the run ends and the parent decides, apart from one identical repeat after a failure that carries no information. No normalising or fallbacks in code.
- A defect in Loop's code needs a failing test. A mechanism aimed at agent or infrastructure behaviour needs a real or live run. Works out of the box. Prefer deletion.
- In claim, handoff and archive code, catch only the conflict you expect and let anything else surface.

## Keep the repository public

This repository is public. Specs, docs, code, tests, commit messages and branch names must stand on their own for an outside reader.

- **No pointers to private context.** Don't cite commit hashes, BB thread, environment, project or workflow-run IDs, or local files such as patches and receipts. Describe the revision or evidence instead, for example "the original release" or "a real project run". Commit hashes change whenever history is rewritten.
- **No names from outside this repository.** Don't name the owner's other projects, employers, clients or colleagues.
- **No personal data.** Use the `dimiboi` GitHub noreply identity for commits. Leave out real names, personal or corporate emails, home-directory paths, machine names and OS build strings. Write "macOS", not a Darwin version.
- **Placeholders in tests.** Use `fixture@example.invalid`, `example.com` and `thr_fixture_*` IDs.
- **Don't push BB worktree branches named after an environment ID.** Push only a descriptive topic branch.
- **Before committing, scan the staged diff:** `git diff --cached | grep -nE '\bthr_[a-z0-9]{10}\b|\b(env|wfr)_[a-z0-9-]{8,}|/Users/|\b[0-9a-f]{7,40}\b'`. Remove anything that isn't a placeholder.
