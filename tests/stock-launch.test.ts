import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { stockCli, stockLaunch } from "../src/stock.ts";
import { workflowSource } from "../src/workflow.ts";

const validation = ["workflows", "validate", "--script", workflowSource, "--json"];
const marker = "Written by bb: runs the bb command of the bb installed on this computer.";
const runtime = { platform: process.platform, execPath: process.execPath, versions: process.versions };
const windows = { ...runtime, platform: "win32" as const };

function fixture(t: TestContext) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "loop-stock-launch-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name: string, contents: string) => {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents, { mode: 0o755 });
    return path;
  };
  return { dir, file, env: { PATH: dir } };
}

test("resolves a symlinked bare bb and uses an absolute runtime on a Node-free PATH",
  { skip: process.platform === "win32" }, t => {
    const { dir, file, env } = fixture(t);
    const entry = file("entry", "#!/usr/bin/env node\n");
    symlinkSync(entry, join(dir, "bb"));
    const launch = stockLaunch(validation, env);
    assert.equal(launch.command, realpathSync(process.execPath));
    assert.deepEqual(launch.args, [entry, ...validation]);
    assert.equal(launch.env.PATH, dir);
    const electron = stockLaunch(validation, env, { ...runtime, versions: { ...runtime.versions, electron: "44" } });
    assert.equal(electron.env.ELECTRON_RUN_AS_NODE, "1");
    assert.throws(() => stockLaunch(validation, env, { ...runtime, execPath: "" }),
      /BB CLI "bb".*requires a compatible BB launcher or an executable Node runtime/);
    const pathNode = join(dir, "node");
    symlinkSync(process.execPath, pathNode);
    const direct = stockLaunch(validation, env, { ...runtime, execPath: "" });
    assert.equal(direct.command, join(dir, "bb"));
    assert.deepEqual(direct.args, validation);
    assert.throws(() => stockLaunch(validation, { ...env, BB_CLI: "missing-cli" }), /BB CLI "missing-cli".*server PATH/);
  });

test("delegates the matching packaged selection to BB and preserves explicit independent selections",
  { skip: process.platform === "win32" }, (t) => {
    const { dir, file, env } = fixture(t);
    const raw = file("resources/app/host-daemon/dist/bb", "#!/usr/bin/env node\n");
    file("resources/app/dist/bb.js", "");
    const appImage = file("BB's.AppImage", "");
    const launcher = file("bb-launcher", `#!/bin/sh
# ${marker}
runtime='${appImage.replaceAll("'", `'"'"'`)}'
export BB_CLI_APPIMAGE_ENTRY='resources/app/dist/bb.js'
`);
    const inherited = {
      ...env, BB_CLI_DIR: dirname(raw), BB_CLI_LAUNCHER: launcher, BB_CLI: raw, APPIMAGE: appImage, APPDIR: dir,
    };
    const launch = stockLaunch(validation, inherited, { ...runtime, platform: "linux", execPath: "" });
    assert.equal(launch.command, launcher);
    assert.deepEqual(launch.args, validation);
    assert.equal(launch.env.APPIMAGE, appImage);
    assert.equal(launch.env.BB_CLI, undefined);
    assert.equal(inherited.BB_CLI, raw);
    assert.equal(stockLaunch(validation, { ...inherited, BB_CLI: launcher }).env.BB_CLI, undefined);
    const otherImage = file("other.AppImage", "");
    assert.deepEqual(stockLaunch(validation, { ...inherited, APPIMAGE: otherImage }).args, [raw, ...validation]);
    const independent = file("custom-bb", "#!/usr/bin/env -S node\n");
    assert.deepEqual(stockLaunch(validation, { ...inherited, BB_CLI: independent }).args, [independent, ...validation]);
    const native = realpathSync("/usr/bin/true");
    const direct = stockLaunch(validation, { ...inherited, BB_CLI: native });
    assert.equal(direct.command, native);
    execFileSync(direct.command, direct.args, { env: direct.env });
    assert.equal(stockLaunch(validation, { ...inherited, BB_CLI: undefined, PATH: "" }).command, launcher);
  });

test("keeps the selected shebang and its options when Node is on PATH",
  { skip: process.platform === "win32" }, async t => {
    const { dir, file, env } = fixture(t);
    symlinkSync(process.execPath, join(dir, "node"));
    const entry = file("custom-bb", `#!/usr/bin/env -S node --expose-gc
      if (typeof globalThis.gc !== "function" || process.env.BB_CLI !== process.argv[1]) process.exit(1);
      console.log("[]");
    `);
    for (const [key, value] of Object.entries({ ...env, BB_CLI: entry })) {
      const prior = process.env[key];
      t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
      process.env[key] = value;
    }
    assert.deepEqual(await stockCli("http://127.0.0.1:42", "project", "owner").stop("run"), []);
  });

test("passes Node shebang options to the absolute runtime on a Node-free PATH", t => {
  const { dir, file, env } = fixture(t);
  file("with spaces.cjs", 'globalThis.preloaded = true;\n');
  const entry = file("custom-bb", `#!/usr/bin/env -S node --expose-gc --require './with spaces.cjs'
    if (typeof globalThis.gc !== "function" || !globalThis.preloaded) process.exit(1);
    console.log(JSON.stringify(process.argv.slice(2)));
  `);
  const inherited = { ...process.env, ...env, BB_CLI: entry };
  for (const target of [runtime, windows]) {
    const launch = stockLaunch(validation, inherited, target);
    assert.equal(launch.command, realpathSync(process.execPath));
    assert.equal(launch.env.PATH, dir);
    assert.deepEqual(JSON.parse(execFileSync(launch.command, launch.args, {
      cwd: dir, env: launch.env, encoding: "utf8",
    })), validation);
  }
  assert.throws(() => stockLaunch(validation, inherited, { ...runtime, execPath: "" }),
    /requires a compatible BB launcher or an executable Node runtime/);
});

test("uses a matching managed launcher and bypasses stale or foreign launchers on a Node-free PATH",
  { skip: process.platform === "win32" }, t => {
    const { dir, file, env } = fixture(t);
    const raw = file("selected/host-daemon/dist/bb", '#!/usr/bin/env node\nconsole.log("[]");\n');
    const entry = file("selected/dist/bb.js", 'console.log("[1]");\n');
    const foreign = file("other/dist/bb.js", 'console.log("[2]");\n');
    const launcher = join(dir, "bb-launcher");
    const args = ["workflows", "list", "--json"];
    const inherited = { ...env, BB_CLI_DIR: dirname(raw), BB_CLI_LAUNCHER: launcher, BB_CLI: raw };
    for (const [runtimePath, entryPath] of [[process.execPath, entry],
      [join(dir, "missing-runtime"), entry], [process.execPath, join(dir, "missing-entry")], [process.execPath, foreign]]) {
      file("bb-launcher", `#!/bin/sh
# ${marker}
runtime='${runtimePath.replaceAll("'", `'"'"'`)}'
entry='${entryPath.replaceAll("'", `'"'"'`)}'
if [ ! -x "$runtime" ] || [ ! -f "$entry" ]; then
  echo "bb has moved or been removed" >&2
  exit 127
fi
exec "$runtime" "$entry" "$@"
`);
      const viable = runtimePath === process.execPath && entryPath === entry;
      const launch = stockLaunch(args, inherited);
      assert.equal(launch.command, viable ? launcher : realpathSync(process.execPath));
      assert.equal(launch.env.PATH, dir);
      assert.equal(launch.env.BB_CLI, undefined);
      assert.equal(execFileSync(launch.command, launch.args, { env: launch.env, encoding: "utf8" }).trim(),
        viable ? "[1]" : "[]");
    }
    assert.throws(() => stockLaunch(args, inherited, { ...runtime, execPath: "" }),
      /requires a compatible BB launcher or an executable Node runtime/);
  });

test("selects the explicitly chosen Windows installation and delivers the full script as one argument", async t => {
  const { dir, file, env } = fixture(t);
  const entryContents = "process.stdout.write(JSON.stringify({ args: process.argv.slice(2), override: process.env.BB_CLI }));";
  const runtimePath = process.execPath.replaceAll("%", "%%");
  const appEntry = file("bb.js", entryContents);
  const shim = file("bb.cmd", [
    "@echo off", "rem " + marker, `if not defined BB_DATA_DIR set "BB_DATA_DIR=${dir.replaceAll("%", "%%")}"`,
    ":run", `"${runtimePath}" "${appEntry.replaceAll("%", "%%")}" %*`, "",
  ].join("\r\n"));
  const otherEntry = file("other.js", "throw new Error('wrong installation');");
  const other = file("other.cmd", `rem ${marker}\r\n:run\r\n"${runtimePath}" "${otherEntry}" %*\r\n`);
  const managed = stockLaunch(validation, { ...process.env, ...env, BB_CLI: shim, BB_CLI_LAUNCHER: other }, windows);
  assert.equal(managed.command, process.execPath);
  assert.deepEqual(managed.args, [appEntry, ...validation]);
  assert.equal(managed.env.BB_DATA_DIR, process.env.BB_DATA_DIR || dir);
  assert.equal(managed.env.BB_CLI, undefined);
  const output = execFileSync(managed.command, managed.args, { env: managed.env, encoding: "utf8" });
  assert.deepEqual(JSON.parse(output), { args: validation });

  const alias = join(dir, "alias");
  try {
    symlinkSync(shim, alias, "file");
  } catch (error) {
    if (process.platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    t.diagnostic("Windows file symlink creation requires Developer Mode or elevated privileges.");
  }
  if (existsSync(alias)) {
    const aliased = stockLaunch(validation, { ...process.env, ...env, BB_CLI: alias, BB_CLI_LAUNCHER: other }, windows);
    assert.equal(aliased.command, managed.command);
    assert.equal(aliased.env.BB_CLI, undefined);
    const output = execFileSync(aliased.command, aliased.args, { env: aliased.env, encoding: "utf8" });
    assert.deepEqual(JSON.parse(output), { args: validation });
  }

  const raw = file("bb", "#!/usr/bin/env node\n" + entryContents);
  const packaged = file("packaged.cmd", '@echo off\r\nnode "%~dp0bb" %*\r\n');
  const launch = stockLaunch(validation, { ...env, BB_CLI: packaged }, windows);
  assert.deepEqual(launch.args, [raw, ...validation]);
  const native = file("native.exe", "");
  const explicit = stockLaunch(validation, { ...env, BB_CLI: native, BB_CLI_LAUNCHER: shim }, windows);
  assert.equal(explicit.command, native);
  assert.deepEqual(explicit.args, validation);
  const generic = file("generic.cmd", "@echo off\r\necho []\r\n");
  const genericEnv = { ...env, BB_CLI: generic };
  assert.equal(stockLaunch(["workflows", "list", "--json"], genericEnv, windows).shim, true);
  // Isolate escaping overhead from the size of the full workflow.
  const singleLine = "/*" + " ".repeat(4096) + "*/";
  assert.ok(singleLine.length < 8191);
  assert.ok(singleLine.length + [...singleLine.matchAll(/[()[\]%!^"`<>&|;, *?]/g)].length > 8191);
  assert.throws(() => stockLaunch(["workflows", "validate", "--script", singleLine, "--json"], genericEnv, windows),
    /Windows batch file cannot carry/);
  assert.throws(() => stockLaunch(validation, genericEnv, windows), /Windows batch file cannot carry/);
  if (process.platform === "win32") {
    const prior = process.env.BB_CLI;
    try {
      process.env.BB_CLI = generic;
      assert.deepEqual(await stockCli("http://127.0.0.1:42", "project", "owner").stop("run"), []);
    } finally {
      if (prior === undefined) delete process.env.BB_CLI;
      else process.env.BB_CLI = prior;
    }
  }
});

test("passes owner context to every stock command and dispatches a failing stop once", async t => {
  const { dir, file } = fixture(t);
  const log = join(dir, "calls.jsonl");
  const entry = file("bb", `#!/usr/bin/env node
    const { appendFileSync } = require("node:fs");
    const { BB_SERVER_URL, BB_PROJECT_ID, BB_THREAD_ID } = process.env;
    const args = process.argv.slice(2);
    appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, BB_SERVER_URL, BB_PROJECT_ID, BB_THREAD_ID }) + "\\n");
    const run = { type: "run", id: "run", originThreadId: BB_THREAD_ID, projectId: BB_PROJECT_ID,
      environmentId: "env", sourceHash: "source", args: {}, resumedFromRunId: null, status: "running", phase: null };
    switch (args[1]) {
      case "validate": console.log(JSON.stringify({ valid: true })); break;
      case "list": console.log(JSON.stringify([run])); break;
      case "history": {
        const cursor = Number(args[args.indexOf("--cursor") + 1]);
        const call = { type: "call", id: "call-" + cursor, status: "ok", phase: null, source: "live", result: null, childThreadId: null };
        for (const row of [run, call, { type: "page", nextCursor: cursor ? null : 1 }]) console.log(JSON.stringify(row));
        break;
      }
      case "stop": console.error("stock rejected stop"); process.exitCode = 1; break;
    }`);
  const settings = { BB_CLI: entry, BB_SERVER_URL: "https://ambient.invalid", BB_PROJECT_ID: "other", BB_THREAD_ID: "other" };
  for (const [key, value] of Object.entries(settings)) {
    const prior = process.env[key];
    t.after(() => { if (prior === undefined) delete process.env[key]; else process.env[key] = prior; });
    process.env[key] = value;
  }
  const cli = stockCli("http://127.0.0.1:42", "project", "owner");
  assert.deepEqual(await cli.validate(workflowSource), { valid: true });
  assert.deepEqual((await cli.history("run")).calls.map(call => call.id), ["call-0", "call-1"]);
  await assert.rejects(cli.stop("run"), /Stock BB Workflows stop failed. stock rejected stop/);
  const rows = readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(rows.map(row => row.args[1]), ["validate", "history", "history", "stop"]);
  assert.deepEqual(rows[0].args, validation);
  for (const row of rows) {
    assert.equal(row.BB_SERVER_URL, "http://127.0.0.1:42");
    assert.equal(row.BB_PROJECT_ID, "project");
    assert.equal(row.BB_THREAD_ID, "owner");
  }
});

test("the loopback POST accepts only the complete exact stock resume rejection", async t => {
  const script = workflowSource;
  const args = { brief: "\"'".repeat(8000), prior: { evidence: '"'.repeat(35000) }, attempt: "attempt" };
  const predecessor = "wfr_predecessor";
  const previousMessage = "Cannot resume workflow run " + predecessor + " from a different environment or workspace";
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
