# OpenSpec Loop development

These instructions apply when changing this repository. For running Loop in a project, read the [parent skill](skills/openspec-loop/SKILL.md) and [operator guides](README.md#documentation-map).

## Before editing

- Prefer a BB-managed worktree. Check the target branch and base. Start a descriptive branch from current `main`. Leave checkouts held by active deliveries alone because Loop treats edits as drift.
- Check the [canonical OpenSpec requirements and scenarios](openspec/specs/openspec-change-loop/spec.md). Update the affected requirement and operator docs when changing behavior.
- Use the [pinned Node version](.node-version) for tests and child processes. Run `npm ci` if dependencies are missing. See [test environment](CONTRIBUTING.md#test-environment).

## Find the relevant code

| Task | Start with | Focused checks |
| --- | --- | --- |
| Commands, reports and documentation | [CLI](src/cli.ts), [coordinator](src/loop.ts), [status fields](docs/reference/status.md) | [Documentation](tests/docs.test.ts) |
| Handoffs, recovery and release | [Coordinator](src/loop.ts), [claims](src/handoffs.ts), [worker settlement](src/worker-settlement.ts) | [Workflow](tests/workflow.test.ts), [lifecycle](tests/lifecycle.test.ts) and their [shared harness](tests/fixtures/workflow-harness.ts) |
| Phase assignments and execution | [Assignments](src/assignment.ts), [executor](src/phase-execution.ts), [execution record](src/execution-record.ts) | [Assignment tests](tests/assignments.test.ts), [execution tests](tests/phase-execution.test.ts) and [disposable package controls](tests/review-integration.py) |
| Workspace evidence and archive | [Host RPC](host.ts), [evidence](src/host-evidence.ts), [native closeout](src/native-closeout.ts) | [Evidence](tests/evidence.test.ts), [native closeout](tests/native-closeout.test.ts) |

See the [contributor source map](CONTRIBUTING.md#source-and-spec) for the full layout.

## Keep delivery proportional

Loop should take an agreed OpenSpec change through review, implementation, verification and archive with as little manual intervention as the required safeguards allow.

- Reuse BB SDK capabilities and the adapted Workflows implementation where they meet Loop's requirements. Change only what a requirement or demonstrated failure demands. Plan with the BB capabilities available today.
- Before adding a check, setting or recovery path, identify the delivery problem it solves. Prefer deleting or simplifying existing logic. For example, trace an unusual worker status to a stalled delivery or unsafe action before adding recovery logic.
- A defect in Loop's code needs a failing test. A mechanism aimed at agent or infrastructure behaviour needs a real or live run. Keep Loop usable with the documented prerequisites.
- Stop expanding scope once the agreed outcome and required safeguards are verified. In review, tie each blocking finding to a demonstrated defect or unmet requirement. Keep optional improvements out of the acceptance criteria.
- Group related tasks that share an outcome and can ship together into one OpenSpec change. Map each task to acceptance criteria and keep its tracker entry. Split only when scope, risk or independent release requires it.
- Choose the least expensive capable model for each role. Reserve the strongest model for architectural decisions and concrete blockers.
- For agent behaviour, state the hypothesis and the observation that would disprove it. Use historical runs and inspect subsequent ordinary deliveries. Leave the question open if the relevant path hasn't occurred. Skip dedicated before-and-after model trials unless requested.

## Make and verify changes

- Reproduce the failure and trace it to the code that owns the decision. Check its callers, fix the root cause there, and verify the regression and the normal success path.
- Reuse existing code and fixtures. When changing handoff state, check how existing records and retries behave.
- Don't add migrations, rollback plans or compatibility paths for older handoffs or protocols; old loops are abandoned.
- Start with a focused check. Use the hosted [verification checklist](CONTRIBUTING.md#verification) on the final candidate and record the results. For docs-only changes, run `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.
- Test processes must not outlive their command. Stop every server or daemon you start in a checkout; leftovers block Loop's clearance.
- Fix a delivery in the thread and checkout that own it, and put one change's defects into one repair.

## Deliver through GitHub

**A human must approve the final changes and manually merge every pull request through GitHub.** Agents must never approve a PR, merge it or enable auto-merge, even after a human approves it. Never push directly to `main` or bypass protection.

Follow the [pull request process](CONTRIBUTING.md#deliver-through-a-pull-request). Open a draft to `main`, obtain independent review of the final candidate and resolve findings. Record the review and check results in the PR. Once all GitHub Actions checks pass, mark it ready, share the PR link and stop for human approval and merge. If the changes are revised, repeat verification and hand off the new candidate for approval.

After a human merges the PR, fast-forward the clean local `main` checkout from `origin/main` and verify the main push checks.

## Code enforces, agents judge

Workers and the owning parent thread are models: their output varies between runs. Read [design principles](docs/design-principles.md) before adding a check, retry, recovery branch, limit or setting, or before editing a worker prompt or result schema.

- Code enforces invariants, produces its own facts and validates each worker result against its schema. It never interprets model-written text or makes a judgement call. Never ask a worker to copy or report something Loop already has.
- The independent checker judges correctness. Each run performs one phase. The parent calls `advance` on completion and Loop follows the fixed table from the saved outcome. When a choice is required, end the run and have the parent select one allowed action. Beyond-scope and irreversible decisions go to the human.
- Validation errors from Loop's tool go back to the same worker in the same call. Otherwise the run ends and the parent decides. Limit any repeat to one identical attempt after a failure that carries no information. Never add automatic retries. No normalising or fallbacks in code.
- In claim, handoff and archive code, catch only the conflict you expect and let anything else surface.

## Review state transitions

- Trace every caller that can commit the transition. Put the decision in one place, list the facts it depends on and check them against the latest durable state at commit. Remove duplicate decisions when the same proof covers them.
- Review what a stale read can overwrite, which compatible facts can merge, and where an external call leaves local control. Keep status projections, bookkeeping and historical settlement out of a live action's permission check unless they supply a required fact.
- Require a deterministic race and an ordinary passing control. Assert the saved state and the action or side-effect count. For example, after Stop reads a clean turn, an inspection that records competing activity must prevent the BB call while preserving the owner stop. An inspection that records the same original request must allow one call when Stop independently proves the exact live turn.

## Keep the repository public

This repository is public. Specs, docs, code, tests, commit messages and branch names must stand on their own for an outside reader.

- **No pointers to private context.** Don't cite commit hashes, BB thread, environment, project or workflow-run IDs, or local files such as patches and receipts. Describe the revision or evidence instead, for example "the original release" or "a real project run". Commit hashes change whenever history is rewritten.
- **No names from outside this repository.** Don't name the owner's other projects, employers, clients or colleagues.
- **No personal data.** Use the `dimiboi` GitHub noreply identity for commits. Leave out real names, personal or corporate emails, home-directory paths, machine names and OS build strings. Write "macOS", not a Darwin version.
- **Placeholders in tests.** Use `fixture@example.invalid`, `example.com` and `thr_fixture_*` IDs.
- **Don't push BB worktree branches named after an environment ID.** Push only a descriptive topic branch.
- **Before committing, scan the staged diff:** `git diff --cached | grep -nE '\bthr_[a-z0-9]{10}\b|\b(env|wfr)_[a-z0-9-]{8,}|/Users/|\b[0-9a-f]{7,40}\b'`. Remove anything that isn't a placeholder.
