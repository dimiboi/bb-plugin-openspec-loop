# Contributing to OpenSpec Loop

Read this when you need to change the plugin, keep its documentation current or verify a candidate.

## Source and spec

| Surface | Responsibility |
| --- | --- |
| [`server.ts`](server.ts) | Registers the CLI and the worker-only phase tool with BB, and connects server-side coordinator dependencies. |
| [`host.ts`](host.ts) | Handles workspace-host RPC for intake, snapshots, skill and path identity, native review and closeout, permissions and process checks. |
| [`src/loop.ts`](src/loop.ts) and [`src/handoffs.ts`](src/handoffs.ts) | Coordinate handoffs, phase clearance, evidence, settlement and durable claims. |
| [`src/workflow.ts`](src/workflow.ts) and [`src/stock.ts`](src/stock.ts) | Define assignments and verdict routing and integrate with stock Workflows. |
| [`src/cli.ts`](src/cli.ts), [`src/host-workspace.ts`](src/host-workspace.ts), [`src/host-evidence.ts`](src/host-evidence.ts) and [`src/native-closeout.ts`](src/native-closeout.ts) | Define the CLI, pin workspace identity, collect Git and file evidence, and assess native review and archive. |
| [`skills/openspec-loop/SKILL.md`](skills/openspec-loop/SKILL.md) and [`archive.mjs`](skills/openspec-loop/archive.mjs) | Provide executable parent instructions and the foreground helper that obtains authorization for native OpenSpec archive. |

The [canonical OpenSpec spec](openspec/specs/openspec-change-loop/spec.md) owns the requirements and scenarios. The guides explain the operator paths and link to governing requirements. When behavior changes, update the applicable guides and requirement links along with the canonical spec. Keep the [CLI reference](docs/reference/cli.md) aligned with the registered usage and argument handling, [Status JSON](docs/reference/status.md) aligned with `report` in `src/loop.ts`, and [Phases and verdicts](docs/reference/phases.md) aligned with the workflow and phase skills. The [docs drift test](tests/docs.test.ts) checks usages, report keys, relative links and spec coverage. Check field meanings, nullability and verdict rules against the source when changing them.

## Test environment

Select the Node version pinned in [`.node-version`](.node-version) with your version manager. Put it first on the `PATH` inherited by npm, Python and their children. The stock runner resolves `node` when Python loads the script. Use `npm ci` with the lockfile when installation is needed. From the checkout or disposable copy where checks will run, verify the runtime and smoke-test its dependencies.

```sh
test "$(node --version)" = "v$(cat .node-version)"
node -e 'const child = require("node:child_process").execFileSync("node", ["--version"], {encoding: "utf8"}).trim(); require("node:assert/strict").equal(child, process.version); console.log(child)'
node -p 'require.resolve("@get-bb/plugin-sdk")'
node -e 'const db = new (require("better-sqlite3"))(":memory:"); console.log(db.prepare("SELECT 1 AS ok").get()); db.close()'
```

The child check should print the pinned version, the SDK should resolve to its `dist` entry, and the in-memory SQLite query should print `{ ok: 1 }`.

New BB worktrees run [`.bb-env-setup.sh`](.bb-env-setup.sh), which installs the pinned Node through fnm when available, runs `npm ci` and the SQLite check. Agents working there still need the pinned Node first on their own `PATH`.

## Verification

Run the relevant regression, direct reproduction or targeted stock case before the expensive stock matrix when it can expose a candidate defect. Run the docs test directly with the same Node options as [`npm test`](package.json).

```sh
node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts
npm run test:stock -- --case fresh
npm run test:stock
```

The `fresh` case exercises packaged prompt delivery and the clean lifecycle. Select a different case when it better matches the change. The stock harness uses a disposable BB server and host with separate storage and a deterministic ACP provider. It exercises the installed parent skill, CLI, worker skill reads, stock history and native closeout. Set `BB_APP_PACKAGE` to the local bb-app package directory if the harness cannot infer it from `BB_CLI`.

Run and record all agreed acceptance checks on the final candidate. The development checks are listed below.

```sh
npm test
npm run typecheck
bb plugin types --check
bb plugin build
```

### Verification timing

Measure both intervals from the start of the first independent Verify call. The first ends when Loop first accepts an actionable finding. The second ends when Loop accepts a clean Verify after the final candidate's agreed checks.

After clean Verify acceptance or the end of the run, use the run record to report both intervals. Mark the finding milestone as absent if the record shows no accepted actionable finding. Mark final acceptance as not reached if the run ends without it. Mark a duration as unavailable if a required timestamp is missing. Report individual command durations and overlapping work separately.
