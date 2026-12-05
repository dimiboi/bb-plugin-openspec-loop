# Design

## Context

`stockCli` in `src/stock.ts` has two transports. `launch` POSTs `{projectId, threadId, argv}` to `<loopbackBaseUrl>/api/v1/plugins/workflows/cli` and reads a `{exitCode, stdout, stderr}` envelope. `validate`, `stop` and the pages behind `history` go through `invoke`, which builds a command with `stockLaunch` and runs it with `execFile`. That path sets a 30-second timeout and a 32 MiB buffer. A failure throws `Stock BB Workflows <command> failed. <detail>`, truncated to 1800 characters. For `validate`, `<detail>` is the parsed stdout `error.message` when stdout holds a stock JSON error envelope. Otherwise, and for every other command, it is `stderr || String(error)`.

A probe on BB 0.51.0 established these properties of the route (raw outputs are kept with the investigating thread):

- It accepts `validate --script <s> --json`, `history <id> --cursor N --limit 10 --json` and `stop <id> --json`. The stdout matches the CLI's except for the per-call `exportedAt` timestamp in history. `readHistory(..., complete = true)` accepted a 16-call run read over the route.
- It returns HTTP 200 for failed commands. The failure is in `exitCode` and in a stdout of the form `{"ok":false,"error":{"code","message"}}`.
- It requires `content-type: application/json`, a `projectId` and a `threadId`. It needs no auth headers. The project scopes run lookup, and the thread does not need to be live.

## Goals / Non-Goals

**Goals:**
- Submission, validation, every history page and stop use one transport and one request helper.
- Command failures and results look the same to `loop.ts` and `cli.ts`, so callers don't change.

**Non-Goals:**
- Changing how `launch` interprets the response, including the exact resume-rejection match, or adding a timeout to submission.
- Changing `readHistory` or its strict checks.
- Adding a stock listing dispatch. Discovery continues to require proof of retention and listing coverage.
- Changing `archive.mjs`, which spawns `bb openspec-loop phase` inside the worker and still honours `BB_CLI` there.

## Decisions

**One `post(argv, signal?)` helper shared by every command.** It sends the request `launch` sends today: POST, JSON content type, `redirect: "error"`, a body of `{projectId, threadId, argv}`. It throws on a non-OK HTTP status and parses the envelope with the existing zod shape. `launch` keeps its exit-code branching on top of the helper. `invoke(args)` becomes `post([...args, "--json"], AbortSignal.timeout(30_000))`, which throws on a nonzero `exitCode` and returns `stdout`.
- Considered keeping the CLI as a fallback when the route fails. Rejected: Loop already depends on the route for every submission, so a fallback would keep all the launcher code and its tests just to cover a server that couldn't launch runs anyway.

**The failure diagnostic keeps its current prefix.** The message stays `Stock BB Workflows <command> failed. <detail>`, truncated to 1800 characters. For every command, `<detail>` is the parsed `error.message` from stdout when present, otherwise `stderr`, otherwise the raw stdout. HTTP and timeout errors get the same prefix with the error text. This extends the order main already uses for `validate` to every command. The order matters because the per-phase worker selection check in `src/worker-preferences.ts` validates one `loop-selection-check` script per selection and appends this detail to the `OpenSpec Loop worker selection unavailable` diagnostic, which the parent sees under the scenario "The selected model is unavailable". If the route also fills `stderr`, putting `stderr` first would replace stock's reason with process noise. Owners and the docs already describe failures by this prefix.

**Requests are bounded by a 30-second timeout, but response size is not capped.** `AbortSignal.timeout` keeps the existing time bound. Without `execFile` the 32 MiB buffer cap goes away. History is paged at 10 calls per request, so a response is limited by what the server returns. Re-adding a cap would mean reading the body as a stream and counting bytes. That isn't worth doing unless a real page comes close to the old limit.

**Test strategy.** Unit tests mock `fetch`, as the existing launch test does. They check that every command carries the intended URL, project and owner even when the ambient `BB_*` values differ, that a failing stop is dispatched once, that a nonzero `exitCode` with HTTP 200 throws, that a failing validate reports the stdout `error.message` ahead of a non-empty `stderr`, that an HTTP error and a timeout throw, and that multi-page history works. The launcher-only unit tests are deleted in the same step that moves the remaining commands to the route, because once `invoke` POSTs, a test that drives `stockCli` through a fake `bb` fails, and their `stockLaunch` import must go before the export does. In the stock harness, the `launch-*` matrix becomes a single `node-free-path` case: a packaged server whose PATH resolves neither Node nor bb validates, submits, stops a run and reads complete history through Loop. The `production_source` audit patch and `stock-launch-audit.mjs` are deleted once the matrix is gone, but their check on what start validates is kept: `node-free-path` patches the packaged `src/stock.ts` at the route `fetch` in the `post` helper, using the `LOOP_LAUNCH_CONTROL` record-file pattern of the `launch_control` patch, which itself moves to anchors inside `launch`, to append each request's `argv` to `route.jsonl`. The two patches never apply to the same case, and `launch_control` keeps recording only submissions in `dispatch.jsonl`. The case then asserts that Loop start succeeded after two `validate` requests: the first `--script` is the full packaged `workflowSource`, and the second is the `loop-selection-check` source containing every chosen worker selection, as the `launch-*` audit asserts today. Give the run more than ten genuine stock calls and hold a worker active until Loop stops it. Once stock reports the run terminal, Loop status exercises the strict read via settlement inspection. Record successful completion of the existing strict reader in the packaged fixture separately from ordinary status reads, and match the complete call inventory to the stock history pages for that run.

## Risks / Trade-offs

- [Route output drifts from the CLI's in a future BB version] → Loop already pins the exact verified BB version before submission, and `readHistory` rejects any page shape it can't fully account for. A drift surfaces as an explicit history error, not as a silently wrong release.
- [The plugin is loaded where the loopback route is unavailable] → Launch already fails in that environment, so no previously working flow is lost. The error names the command and the HTTP status.
- [Someone relied on `BB_CLI` to point the server's stock commands at another installation] → Documented as breaking in the proposal. The loopback server that hosts the plugin is the only installation whose runs Loop can bind, so a different CLI target was never consistent with launch.
- [No response size cap] → Covered by the paging argument above. Add a streamed byte cap if a page ever comes close to it.

## Migration Plan

This is a code-only change with no stored-data migration. To roll back, revert the commit: the launcher code and `cross-spawn` come back together, and handoff records don't depend on which transport was used.
