# OpenSpec Loop development

## Find the relevant code

- **CLI, status and recovery.** Start in [`src/cli.ts`](src/cli.ts) and [`src/loop.ts`](src/loop.ts). Claims and persisted handoffs live in [`src/handoffs.ts`](src/handoffs.ts).
- **Phase behavior and stock integration.** Start in [`src/workflow.ts`](src/workflow.ts) for worker assignments and verdict routing, and [`src/stock.ts`](src/stock.ts) for transport and history.
- **Workspace evidence and native archive.** Follow the RPC handlers in [`host.ts`](host.ts) to the evidence and closeout code.
- **Tests.** Use [`tests/workflow.test.ts`](tests/workflow.test.ts) and its [shared harness](tests/fixtures/workflow-harness.ts) for coordinator regressions. Run `npm run test:stock -- --help` to list packaged integration cases.

See the [contributor source map](CONTRIBUTING.md#source-and-spec) for the full layout.

## Make and verify changes

- Prefer a BB-managed worktree. Check the target branch and base before editing.
- Reproduce the failure and trace it to the code that owns the decision. Check its callers, fix the root cause there, and verify the regression and the normal success path.
- Reuse existing code and fixtures. When changing handoff state, check how existing records and retries behave.
- Use the [canonical OpenSpec spec](openspec/specs/openspec-change-loop/spec.md) for requirements and scenarios. Update the affected requirement and operator docs when changing behavior.
- Use the Node version pinned in [`.node-version`](.node-version) for tests and child processes. Run `npm ci` if dependencies are missing.
- Start with a focused check. For broader checks, use the [verification checklist](CONTRIBUTING.md#verification) and record results on the final candidate. For docs-only changes, run `node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts`.
