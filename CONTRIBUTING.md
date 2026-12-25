# Contributing to OpenSpec Loop

Read this when you need to change the plugin, keep its documentation current or verify a candidate.

## Deliver through a pull request

Start a descriptive topic branch from up-to-date `main`. Keep BB environment IDs, private context and personal data out of public branches, changes and reports. Run focused checks locally, push the topic branch and open a draft pull request to `main`. Never push directly to `main`.

[Verify](.github/workflows/verify.yml) runs when any pull request opens, reopens or receives new commits, including while it is a draft. Marking a draft ready keeps the checks from the same commit. For first-time contributors working from a fork, a maintainer must review the changes and approve the workflow run. This approval starts CI and is separate from review of the final candidate. Every push to `main` also triggers verification.

The clean Linux jobs use the pinned Node version, BB 0.52.0 and standalone OpenSpec 2.3.0. They run the checklist, each stock case separately, the Python harness and deterministic contributor trials without provider credentials. Keep the matrix in sync with `npm run test:stock -- --help`. The [job runner](.github/verify.sh) maps each check name to its local command.

Get independent review of the final candidate, resolve findings and wait for every required check, including **Repository verification**. Record the review and check results in the pull request. The solo-maintainer policy requires zero GitHub approval votes and still requires independent review. Mark the pull request ready only after verification passes. Merge through GitHub with all requirements satisfied. Protection applies to administrators too. Coordinate check renames with the protection settings before changing the workflow.

After merge, fetch `origin` and fast-forward the clean checkout holding `main` with `git merge --ff-only origin/main`. Verify its commit against the remote and check the main push run.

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

The `fresh` case exercises packaged prompt delivery and the clean lifecycle, including the saved Loop outcome that advances the next one-phase run. Coordinator tests use the three-destination outcome contract and saved-acceptance transitions. Select a different case when it better matches the change. The stock harness uses a disposable BB server and host with separate storage and a deterministic ACP provider. It exercises the installed parent skill, CLI, worker skill reads, stock history and native closeout. On SIGTERM, for example from `timeout`, or SIGINT, the harness and the contributor trial stop their disposable server and host and remove their scratch folder. Set `BB_APP_PACKAGE` to the local bb-app package directory if the harness cannot infer it from `BB_CLI`.

When the full stock matrix runs longer than an agent's foreground command limit, run each case in the foreground with `npm run test:stock -- --case <name>`. `npm run test:stock -- --help` lists the cases.

The hosted workflow runs these final checks on the pull request. Use the same commands to reproduce them locally. [`tests/pinned-node.sh`](tests/pinned-node.sh) puts the Node pinned in [`.node-version`](.node-version) first on `PATH` for each command.

```sh
sh tests/pinned-node.sh npm test
sh tests/pinned-node.sh npm run typecheck
bb plugin types --check
sh tests/pinned-node.sh npm run test:docs:archived
sh tests/pinned-node.sh npm run test:stock
bb plugin build
openspec validate --all --strict
```

`npm run test:docs:archived` runs the docs test on a scratch copy where every active change is archived, because archive changes the canonical specs that test reads. It never writes to the checkout and removes the copy on every exit path.

### Verification timing

Measure both intervals from the start of the first independent Verify call. The first ends when Loop first accepts an actionable finding. The second ends when Loop accepts a clean Verify after the final candidate's agreed checks.

After clean Verify acceptance or the end of the run, use the run record to report both intervals. Mark the finding milestone as absent if the record shows no accepted actionable finding. Mark final acceptance as not reached if the run ends without it. Mark a duration as unavailable if a required timestamp is missing. Report individual command durations and overlapping work separately.

## Disposable contributor trials

[`tests/bb_test_instance.py`](tests/bb_test_instance.py) owns private instance setup,
scoped CLI calls, source copies and teardown for both `npm run test:stock -- --case fresh`
and the contributor trial. It starts a server and host with private ports, HOME and BB
storage. It copies only the installed build toolchain cache; provider logins and BB
settings are not copied. Use the pinned Node on PATH and the dependency checks above.

The default trial uses deterministic ACP workers, the versioned greeting fixture and
an agreed JSON flag plan. It makes no paid model calls. Reports must be outside the
disposable root; choose a different filename when retaining several comparisons.

```sh
npm run test:trial -- --source . --report /tmp/bb-harness-greeting.json
npm run test:harness
```

`--source` selects the package bytes to copy and install, including local edits.
Reports fingerprint the fixture, source and installed copy, record external CLI
assertions, native archive count, canonical specification update, checkout release,
BB version and service teardown. Scratch repositories and logs are removed even on
failure. The report retains compact partial evidence without provider transcripts,
credentials or local filesystem paths. A failure returns exit code 1; blocked or
inconclusive execution returns 2. Usage that BB cannot establish is `unavailable`.

The brief-delivery controls start with a working greeting CLI and its canonical spec, with no active plan. The scripted control exercises the public preparation commands, interrupted planning, conflicting ownership and ordinary delivery. The guidance control inspects the actual ACP input for a fresh parent and a stock child, and checks that only the parent receives the delivery instruction. The optional local Codex trial gives the agreed brief to the parent, observes the artifacts at first Review, then follows the ordinary delivery through independent Codex Verify and archive.

```sh
npm run test:trial -- --brief-guidance-control --source . --report /tmp/brief-guidance.json
npm run test:trial -- --brief-delivery --source . --report /tmp/brief-scripted.json
npm run test:trial -- --live-brief-delivery --source . --report /tmp/brief-native.json --timeout 480
```

The revision trials install the selected plugin and exercise an accepted Apply revision on the greeting fixture. Run the in-scope case, the acceptance-criterion change, and the delivered-response control separately:

```sh
npm run test:trial -- --revision within --source . --report /tmp/revision-within.json
npm run test:trial -- --revision beyond --source . --report /tmp/revision-beyond.json
npm run test:trial -- --revision delivered --source . --report /tmp/revision-delivered.json
```

Each case checks a separate stock run per phase. The lost-response cases drop Apply's reply after Loop saves its escalation. A duplicate notice cannot authorize Revise. The scripted owner answers the plan decision and resumes after settlement. In the beyond-scope case, independent Review escalates the changed acceptance criterion for a second owner answer and a fresh Revise and Review. Inspect the report for the destination and phase sequence, plain and JSON outputs, one archive and checkout release. Injected notices are identified separately from owner inputs and BB notifications.

To exercise the installed parent skill on the same fault, run the native revision trial with local Codex login:

```sh
npm run test:trial -- --live-revision --source . --report /tmp/revision-native.json --timeout 300
```

The native Codex parent receives one request to deliver the prepared greeting change. Deterministic workers inject the lost response after Apply requests a plan revision. The trial reports `blocked` at the unanswered owner decision. It checks stock completion notices, parent commands, phase history, effective selections and interventions. Stock workers inherit the parent's `accept-edits` permission mode. Use the scripted cases to exercise owner answers and resumed delivery.

To diagnose writer settlement without sending any model prompts, use `--revision-retry-control enabled` or `--revision-retry-control disabled` with the same source and a separate report path. Both check local native login and model availability, then use deterministic ACP for every role. Compare whether explicit resume can proceed with and without a recorded decline for the exact failed request.

To see how stock BB requests a missing structured result, run the deterministic ACP probe. The worker ends its first turn without a result and submits one when Workflows asks again. The report records the stock call's repair count, the origin of the new input and whether the same worker received it.

```sh
python3 tests/bb_stock_correction_probe.py --source . --report /tmp/stock-correction.json --timeout 60
```

The live completion probe is a separate opt-in command. Install Codex and sign in
with its supported local CLI login first (`codex login status` checks availability).
The driver keeps BB HOME and storage private and explicitly forwards the existing
`CODEX_HOME` (or the invoking user's default Codex home) to the disposable provider.
It never reads, copies or links authentication files, and strips API key variables.
Codex may write its own normal session state to that provider home. A missing login
or unavailable in-instance model blocks the probe before a parent or child launches;
the driver never substitutes another model.

```sh
npm run test:trial -- --live --source . --report /tmp/bb-harness-live.json --timeout 180
```

The intended selection is Codex `gpt-6-luna`, medium reasoning for the parent and
low reasoning for two children, with ordinary service. The single assignment
authorizes exactly two single-child stock workflows. A bounded fixture barrier
releases the first child only after the parent ends its launch turn. This control
sends no parent message. The driver stops excess dispatches or a timed-out trial;
`--timeout` accepts 10–300 seconds. These work limits are not a monetary ceiling.

Interpret a positive result only with the full event chain: the original parent's
ended launch turn, BB completion notice, second dispatch by that parent, distinct
children, effective model evidence and independently checked fixture outputs. A
human tool approval in either parent or child counts as an intervention, including
an approval with no follow-up message. Provider interaction events may establish
an automatic resolution; unresolved attribution is unknown. A catalog selection
alone does not prove access or provider-effective reasoning. Missing events,
provider access, usage or attribution must stay explicit. A behavioral failure is
an observed result only after the required access and event evidence exists.
