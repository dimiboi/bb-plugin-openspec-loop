import assert from "node:assert/strict";
import { test } from "node:test";
import { isUnknownRun, stockCli, UnknownRun } from "../src/stock.ts";
import { workflowSource } from "../src/workflow.ts";

const validation = ["workflows", "validate", "--script", workflowSource, "--json"];

test("passes owner context to every stock command and dispatches a failing stop once", async t => {
  const settings = { BB_SERVER_URL: "https://ambient.invalid", BB_PROJECT_ID: "other", BB_THREAD_ID: "other" };
  for (const [key, value] of Object.entries(settings)) {
    const prior = process.env[key];
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
    process.env[key] = value;
  }
  const commands: string[][] = [];
  const run = { type: "run", id: "run", originThreadId: "owner", projectId: "project",
    environmentId: "env", sourceHash: "source", args: {}, resumedFromRunId: null, status: "running", phase: null };
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    assert.equal(url.href, "http://127.0.0.1:42/api/v1/plugins/workflows/cli");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.deepEqual(init.headers, { "content-type": "application/json" });
    assert.ok(init.signal instanceof AbortSignal);
    const { argv, ...context } = JSON.parse(init.body as string);
    assert.deepEqual(context, { projectId: "project", threadId: "owner" });
    commands.push(argv);
    if (argv[0] === "validate")
      return Response.json({ exitCode: 0, stdout: JSON.stringify({ valid: true }), stderr: "" });
    if (argv[0] === "stop")
      return Response.json({ exitCode: 1, stdout: "", stderr: "stock rejected stop" });
    const cursor = Number(argv[argv.indexOf("--cursor") + 1]);
    const call = { type: "call", id: "call-" + cursor, status: "ok", phase: null, source: "live", result: null, childThreadId: null };
    const stdout = [run, call, { type: "page", nextCursor: cursor ? null : 1 }].map(row => JSON.stringify(row)).join("\n");
    return Response.json({ exitCode: 0, stdout, stderr: "" });
  });
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  assert.deepEqual(await cli.validate(workflowSource), { valid: true });
  assert.deepEqual((await cli.history("run")).calls.map(call => call.id), ["call-0", "call-1"]);
  await assert.rejects(cli.stop("run"), { message: "Stock BB Workflows stop failed. stock rejected stop" });
  assert.deepEqual(commands, [
    validation.slice(1),
    ["history", "run", "--cursor", "0", "--limit", "10", "--json"],
    ["history", "run", "--cursor", "1", "--limit", "10", "--json"],
    ["stop", "run", "--json"],
  ]);
});

test("reports the command and diagnostic for stock route failures", async t => {
  let response = () => new Response();
  t.mock.method(globalThis, "fetch", async () => response());
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  response = () => Response.json({ exitCode: 1, stdout: "raw diagnostic", stderr: "" });
  await assert.rejects(cli.validate(workflowSource), { message: "Stock BB Workflows validate failed. raw diagnostic" });
  await assert.rejects(cli.history("run"), { message: "Stock BB Workflows history failed. raw diagnostic" });
  response = () => Response.json({
    exitCode: 1, stdout: JSON.stringify({ ok: false, error: { code: "command_failed", message: "M" } }),
    stderr: "process noise",
  });
  await assert.rejects(cli.validate(workflowSource), { message: "Stock BB Workflows validate failed. M" });
  await assert.rejects(cli.history("run"), { message: "Stock BB Workflows history failed. M" });
  response = () => new Response(null, { status: 503 });
  await assert.rejects(cli.validate(workflowSource), /Stock BB Workflows validate failed\. .*HTTP 503/);
});

test("reports the command when the stock request times out", async t => {
  t.mock.method(AbortSignal, "timeout", (milliseconds: number) => {
    assert.equal(milliseconds, 30_000);
    return AbortSignal.abort(new DOMException("The operation timed out", "TimeoutError"));
  });
  t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => init.signal?.throwIfAborted());
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  await assert.rejects(cli.history("run"), /Stock BB Workflows history failed\. .*timed out/);
});

test("the loopback POST accepts only the complete exact stock resume rejection", async t => {
  const script = workflowSource;
  const args = {
    answers: [{ answer: "\"'".repeat(8000) }], prior: { evidence: '"'.repeat(35000) },
    evidence: { Review: { result: "\"'".repeat(8000) } }, attempt: "attempt",
  };
  const predecessor = "wfr_predecessor";
  const previousMessage = "Cannot resume workflow run " + predecessor + " from a different environment or folder";
  const message = "bb workflows failed: " + previousMessage;
  const failure = (code: string, value: string) => JSON.stringify({ ok: false, error: { code, message: value } });
  let response = new Response("\n\n" + JSON.stringify({
    exitCode: 1, stdout: failure("command_failed", message), stderr: message,
  }));
  let requests = 0;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    requests++;
    assert.equal(url.href, "http://127.0.0.1:42/api/v1/plugins/workflows/cli");
    assert.equal(init.redirect, "error");
    assert.equal(init.method, "POST");
    assert.deepEqual(JSON.parse(init.body as string), {
      projectId: "project", threadId: "owner",
      argv: ["run", "--script", script, "--args", JSON.stringify(args), "--resume", predecessor, "--json"],
    });
    return response;
  });
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  assert.deepEqual(await cli.launch(script, args, predecessor), { rejectedResume: message });
  for (const [status, payload] of [
    [500, { exitCode: 1, stdout: failure("command_failed", message), stderr: message }],
    [200, { exitCode: 1, stderr: message }],
    [200, { exitCode: 1, stdout: failure("unknown_error", message), stderr: message }],
    [200, { exitCode: 1, stdout: failure("command_failed", previousMessage), stderr: previousMessage }],
    [200, { exitCode: 1, stdout: failure("command_failed", message.replace(predecessor, "wfr_other")), stderr: message }],
  ] as const) {
    response = Response.json(payload, { status });
    await assert.rejects(cli.launch(script, args, predecessor));
  }
  assert.equal(requests, 6);
});

test("only the exact unknown-run envelope for the requested history raises UnknownRun", async t => {
  const failure = (code: string, message: string) =>
    Response.json({ exitCode: 1, stdout: JSON.stringify({ ok: false, error: { code, message } }), stderr: message });
  let response = failure("command_failed", "bb workflows failed: Unknown workflow run wfr_gone");
  t.mock.method(globalThis, "fetch", async () => response);
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  const error = await cli.history("wfr_gone").catch(e => e);
  assert.ok(error instanceof UnknownRun);
  assert.equal(error.run, "wfr_gone");
  assert.equal(error.message, "Stock BB Workflows history failed. bb workflows failed: Unknown workflow run wfr_gone");
  assert.ok(isUnknownRun(new Error("wrapped", { cause: error })));
  for (const other of [
    failure("command_failed", "bb workflows failed: Unknown workflow run wfr_other"),
    failure("command_failed", "bb workflows failed: Unknown workflow run wfr_gone."),
    failure("command_failed", "Unknown workflow run wfr_gone"),
    failure("unknown_error", "bb workflows failed: Unknown workflow run wfr_gone"),
    failure("command_failed", "bb workflows failed: request timed out"),
  ]) {
    response = other;
    const failed = await cli.history("wfr_gone").catch(e => e);
    assert.ok(failed instanceof Error && !isUnknownRun(failed), failed.message);
    assert.match(failed.message, /^Stock BB Workflows history failed\. /);
  }
  // Only history reads can mark a run unknown.
  response = failure("command_failed", "bb workflows failed: Unknown workflow run wfr_gone");
  assert.ok(!isUnknownRun(await cli.stop("wfr_gone").catch(e => e)));
});
