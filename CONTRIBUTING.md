# Contributing to OpenSpec Loop

For plugin usage, start with the [README](README.md). To change Loop, review the [design principles](docs/design-principles.md) and [repository instructions](AGENTS.md). Use the [source map](#source-and-spec) to find the code and [verification](#verification) to select a check.

## Deliver through a pull request

1. **Start from current `main`.** Create a descriptive topic branch. Keep BB environment IDs, private context and personal data out of public branches, changes and reports. Never push directly to `main`.
2. **Open a draft.** Run the relevant focused checks locally, push the topic branch and open a draft pull request to `main`. Describe the change and how you tested it.
3. **Verify the final candidate.** Obtain independent review, resolve findings and wait for every required check, including **Repository verification**. Record the review and check results in the pull request.
4. **Hand off to a human.** Mark the pull request ready only after verification passes. A human must approve the final changes and manually merge every PR through GitHub. Agents must never approve, merge or enable auto-merge. The solo-maintainer branch protection setting requires zero formal GitHub approval votes. Human approval is still mandatory. Confirm the branch is up to date and all requirements are satisfied before merging. Protection applies to administrators too.
5. **Check the merge.** In the clean checkout holding `main`, fetch `origin` and run `git merge --ff-only origin/main`. Compare the local and remote commits and check the main push run.

[Verify](.github/workflows/verify.yml) runs when a pull request opens, reopens or receives new commits, including while it is a draft. Marking a draft ready keeps the checks for that commit. For first-time contributors working from a fork, a maintainer must review the changes before approving the workflow run. This approval starts CI and is separate from review of the final candidate. Every push to `main` also triggers verification.

## Source and spec

| Surface | Responsibility |
| --- | --- |
| [`server.ts`](server.ts) | Registers the CLI and the worker-only phase tool with BB, and connects server-side coordinator dependencies. |
| [`host.ts`](host.ts) | Handles workspace-host RPC for intake, snapshots, skill and path identity, native review and closeout, permissions and process checks. |
| [`src/loop.ts`](src/loop.ts), [`src/decisions.ts`](src/decisions.ts) and [`src/handoffs.ts`](src/handoffs.ts) | Coordinate handoffs, decision authority and resume, phase clearance, evidence, settlement and durable claims. |
| [`src/transition-policy.ts`](src/transition-policy.ts) | Holds the pure row facts that let a completed phase reserve, dispatch or clear its successor, and the status projection of a delivery's grant. [`tests/transition-policy.test.ts`](tests/transition-policy.test.ts) pins each fact and the compare-and-swap ignore list. |
| [`src/assignment.ts`](src/assignment.ts), [`src/phase-execution.ts`](src/phase-execution.ts) and [`src/execution-record.ts`](src/execution-record.ts) | Define one assignment per attempt, dispatch and attach BB workers, and retain exact execution evidence. |
| [`src/cli.ts`](src/cli.ts) | Parse parent commands and render CLI errors. |
| [`src/worker-settlement.ts`](src/worker-settlement.ts) and [`src/host-detached.ts`](src/host-detached.ts) | Check worker activity, retries and detached processes before releasing claims. |
| [`app.tsx`](app.tsx) and [`src/phase-preferences.ts`](src/phase-preferences.ts) | Configure phase preferences and resolve worker selections. |
| [`src/host-workspace.ts`](src/host-workspace.ts), [`src/host-evidence.ts`](src/host-evidence.ts) and [`src/native-closeout.ts`](src/native-closeout.ts) | Pin workspace identity, collect Git and file evidence, and assess native review and archive. |
| [`skills/openspec-loop/SKILL.md`](skills/openspec-loop/SKILL.md) and [`archive.mjs`](skills/openspec-loop/archive.mjs) | Provide executable parent instructions and the foreground helper that obtains authorization for native OpenSpec archive. |

The canonical OpenSpec specs for [Loop delivery](openspec/specs/openspec-change-loop/spec.md) and [BB test trials](openspec/specs/bb-test-trials/spec.md) own the requirements and scenarios. The guides explain the operator paths and link to governing requirements. When behavior changes, update the applicable guides and requirement links along with the canonical spec. Keep the [CLI reference](docs/reference/cli.md) aligned with the registered usage and argument handling, [Status JSON](docs/reference/status.md) aligned with `report` in `src/loop.ts`, and [Phases and outcomes](docs/reference/phases.md) aligned with assignments and phase skills. The [docs drift test](tests/docs.test.ts) checks usages, report keys, relative links and spec coverage. Check field meanings, nullability and verdict rules against the source when changing them.

## Test environment

Select the Node version pinned in [`.node-version`](.node-version) with your version manager. Put it first on the `PATH` inherited by npm, Python and their children. The disposable harness resolves `node` when Python loads the script. Use `npm ci` with the lockfile when installation is needed. From the checkout or disposable copy where checks will run, verify the runtime and smoke-test its dependencies.

```sh
test "$(node --version)" = "v$(cat .node-version)"
node -e 'const child = require("node:child_process").execFileSync("node", ["--version"], {encoding: "utf8"}).trim(); require("node:assert/strict").equal(child, process.version); console.log(child)'
node -p 'require.resolve("@get-bb/plugin-sdk")'
node -e 'const db = new (require("better-sqlite3"))(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get()); db.close()'
```

The child check should print the pinned version, the SDK should resolve to its `dist` entry, and the in-memory SQLite query should print `{ ok: 1 }`.

New BB worktrees run [`.bb-env-setup.sh`](.bb-env-setup.sh), which installs the pinned Node through fnm when available, runs `npm ci` and the SQLite check. Agents working there still need the pinned Node first on their own `PATH`.

## Verification

### Start with a focused check

For documentation, run the first command. For coordinator or executor changes, choose a relevant test file. For packaged Review or Archive recovery, run the disposable control with BB 0.52.0. The [restart trials](docs/contributor-trials.md#packaged-recovery-across-bb-restarts) cover recovery across BB restarts.

```sh
node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts
node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/decision-cli.test.ts tests/assignments.test.ts
node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/phase-execution.test.ts
sh tests/pinned-node.sh python3 tests/review-integration.py --case review
sh tests/pinned-node.sh python3 tests/review-integration.py --case matching
sh tests/pinned-node.sh python3 tests/restart-integration.py --case callback-loss --restart orderly
```

The packaged control installs the source copy on a private BB server and host with Workflows disabled and uses a deterministic ACP provider. Review checks the accepted result and exact parent notice. The Archive controls cover a dropped helper reply with matching disk evidence, a conflicting observation or owner stop. They count native invocations and check teardown. Set `BB_APP_PACKAGE` to the local full bb-app package directory if the harness cannot infer it from `BB_CLI`. Scope both variables to the disposable test command.

### Hosted checks by change

A [selector](.github/select-checks.ts) compares the whole pull request (its base to the merge commit) or push (the event's before and after commits), not just the last commit. Every check keeps its name and appears on each pull request; unselected checks skip before they set up a runner. Rename detection is off, so a move counts as a deletion plus an addition. An empty or unavailable comparison, and any path not listed below, selects all 25 checks. The selector never reads file contents.

| Changed paths | Checks that run |
| --- | --- |
| Root `README.md`, `CONTRIBUTING.md`, `PLUGIN_OVERVIEW.md`, `AGENTS.md`, `CLAUDE.md`, or Markdown under `docs/`, `openspec/specs/` or `openspec/changes/` | `checklist` limited to the docs test, archived docs and strict OpenSpec validation |
| Root `package.json` or `package-lock.json` | Full `checklist`, `stock-fresh`, `harness` and `trial-greeting` |
| `tests/*.test.ts` | `checklist` limited to `npm test`, typecheck and archived docs |
| `tests/test_bb_*.py` | `harness` |
| Anything else, such as `src`, skills, fixtures, CI files or other tests | All 25 checks |

Mixed changes run the union, each command once. For example, a docs edit plus `tests/docs.test.ts` runs the Node suite, typecheck, archived docs and strict validation, and a docs edit plus a `test_bb_*.py` edit runs the docs commands and `harness`. Any path outside the table makes the whole change a full run. Preview a selection with `BASE_SHA=<base> HEAD_SHA=<head> node --experimental-strip-types .github/select-checks.ts select`. To run a narrowed checklist locally, set `CHECKLIST_PARTS` to the listed parts (`unit`, `docs-test`, `typecheck`, `types-check`, `docs-archived`, `build`, `validate`), for example `CHECKLIST_PARTS="docs-test docs-archived validate" bash .github/verify.sh checklist`.

### Reproduce hosted checks

The [workflow](.github/workflows/verify.yml) uses clean Linux runners with the pinned Node version, BB 0.52.0 and standalone OpenSpec 2.3.0. The [job runner](.github/verify.sh) maps each check name to its commands. [`tests/pinned-node.sh`](tests/pinned-node.sh) places the pinned Node first on PATH.

The [CI wrapper](.github/verify-isolated.sh) runs each hosted check as the runner user in a private Linux PID namespace with its own `/proc`. This keeps unrelated runner services out of the detached process scan. `docker-init` adopts orphaned test processes as PID 1 so Loop can still detect them. Local commands use the caller's process namespace.

| Required checks | Local equivalent |
| --- | --- |
| `checklist` | `bash .github/verify.sh checklist` runs, for a full run, unit tests, typecheck, plugin type checks, archived docs, plugin build and strict OpenSpec validation. |
| `stock-*` | The existing hosted job names run the [packaged delivery matrix](docs/contributor-trials.md#packaged-delivery-matrix). Additional controls cover Review, lost replies, competing decisions, Stop, late denial and launch recovery. |
| `harness` | `npm run test:harness` runs the Python harness tests. |
| `trial-*` | [Deterministic contributor trials](docs/contributor-trials.md#deterministic-trials) cover granted and explicit greeting deliveries, [rendered history and Workflows coexistence](docs/contributor-trials.md#rendered-deliveries), brief delivery, guidance, [revision and repair variants](docs/contributor-trials.md#plan-revision), [composer decisions](docs/contributor-trials.md#composer-decisions) and same-call validation. |
| **Repository verification** | GitHub requires the selection and every selected check to pass, and every other check to be skipped, before this aggregate check passes. |

The archived docs check (`npm run test:docs:archived`) runs on a scratch copy after archiving each active change there. This checks links against the resulting canonical specs without modifying the checkout. Keep the hosted job names and required aggregate check in sync with branch protection.

### Verification timing

Measure both intervals from the start of the first independent Verify call. The first ends when Loop first accepts an actionable finding. The second ends when Loop accepts a clean Verify after the final candidate's agreed checks.

After clean Verify acceptance or the end of the run, use the run record to report both intervals. Mark the finding milestone as absent if the record shows no accepted actionable finding. Mark final acceptance as not reached if the run ends without it. Mark a duration as unavailable if a required timestamp is missing. Report individual command durations and overlapping work separately. For greeting and revision controls, inspect [`verifyTiming` in the local trial report](docs/contributor-trials.md#verification-timing).

## Disposable contributor trials

Use the [trial guide](docs/contributor-trials.md) for available controls, report interpretation and isolation details. Hosted checks need no provider credentials. Keep optional live trials separate and run them only when requested.
