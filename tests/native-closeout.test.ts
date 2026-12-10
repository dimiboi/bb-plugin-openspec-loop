import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import { archiveDestination, checkGate, prepareIntent, reconcile, reviewPlan, assessNative } from "../src/native-closeout.ts";
import { loop } from "../src/loop.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { stockCli } from "../src/stock.ts";
import { lifecycleEvents } from "./fixtures/workflow-harness.ts";
import { openHandoffs } from "../src/handoffs.ts";
import { digest, mainSpecDigest, readTree, snapshot } from "../src/host-evidence.ts";
import { command } from "../src/host-workspace.ts";
import { workspaceEvidence } from "../src/evidence-reader.ts";
// @ts-expect-error The installed worker helper is standalone Node JavaScript.
import { nativeArchive, runNativeCli, selectOpenSpec } from "../skills/openspec-loop/archive.mjs";

const requirement = (name: string) =>
  "### Requirement: " +
  name +
  "\nThe application SHALL show the greeting on request.\n\n#### Scenario: Read greeting\n- **WHEN** requested\n- **THEN** a greeting appears\n";
const greetingSpec = join("greeting", "spec.md");
async function fixture(t: TestContext, store = false, populated = true, existingGreeting = false, prepare = prepareIntent) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-fixture-")));
  t.after(() => rm(root, { force: true, recursive: true }));
  const checkout = join(root, "checkout"),
    planningRoot = store ? join(root, "store") : checkout,
    change = "show-greeting";
  const changeDir = join(planningRoot, "openspec", "changes", change),
    specs = join(planningRoot, "openspec", "specs");
  const workspace = { checkout, planningRoot, changeDir, ...(store && { store: "demo" }) };
  await mkdir(checkout);
  await command("git", ["init", "-q"], checkout);
  await mkdir(changeDir, { recursive: true });
  await mkdir(specs, { recursive: true });
  await writeFile(join(planningRoot, "openspec", "config.yaml"), "schema: spec-driven\n");
  await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\n");
  await writeFile(
    join(changeDir, "proposal.md"),
    "## Why\nPeople need a greeting.\n\n## What Changes\nAdd greeting and farewell.\n",
  );
  await writeFile(join(changeDir, "design.md"), "## Decisions\nShow a visible greeting.\n");
  await writeFile(join(changeDir, "tasks.md"), "- [x] Show greeting\n");
  for (const name of ["greeting", "farewell"]) {
    await mkdir(join(changeDir, "specs", name), { recursive: true });
    await writeFile(
      join(changeDir, "specs", name, "spec.md"),
      "## ADDED Requirements\n\n" + requirement(name),
    );
  }
  if (populated) await writeFile(join(specs, "unchanged.txt"), "keep\n");
  if (existingGreeting) {
    await mkdir(join(specs, "greeting"));
    await writeFile(join(specs, greetingSpec), "# Greeting\n\n## Purpose\nGreet visitors.\n\n## Requirements\n\n" + requirement("Welcome"));
  }
  const env = { ...process.env, XDG_DATA_HOME: join(root, "registry") };
  if (store)
    await command(
      "openspec",
      ["store", "register", planningRoot, "--id", "demo", "--yes", "--json"],
      checkout,
      undefined,
      env,
    );
  const wrapped: typeof command = (file, args, cwd, signal, privateEnv) =>
    command(file, args, cwd, signal, privateEnv ?? env);
  const evidence = await snapshot(workspace);
  const checks = ["npm test passed"];
  const intent = await prepare(workspace, change, "exact-intent", checks, evidence, wrapped);
  const db = new Database(join(root, "records.db"));
  t.after(() => {
    if (db.open) db.close();
  });
  const records = openHandoffs(db);
  const target = {
    owner: "parent",
    projectId: "project",
    environmentId: "env",
    hostId: "host",
    workspace,
    skills: {},
  };
  const { record } = records.create(target, { change, brief: "Greet" });
  records.update(record, (r) => {
    r.clearance = { before: evidence, phase: "Archive", call: "call", child: "child" };
  });
  let count = 0;
  const launch = (
    intercept?: (args: string[], environment: NodeJS.ProcessEnv) => void,
    finalGate?: () => void,
  ) => {
    const run = (args: string[], cwd: string, environment: NodeJS.ProcessEnv) => {
      const out = execFileSync("openspec", args, { cwd, env: environment, encoding: "utf8" });
      intercept?.(args, environment);
      return out;
    };
    return nativeArchive(
      intent,
      (args: string[], cwd: string, environment: NodeJS.ProcessEnv) => {
        finalGate?.();
        records.reserve(records.get(record.id), intent, 123, 0);
        count++;
        return run(args, cwd, environment);
      },
      run,
      env,
    );
  };
  return {
    root,
    workspace,
    change,
    specs,
    env,
    wrapped,
    evidence,
    intent,
    checks,
    db,
    records,
    id: record.id,
    launch,
    count: () => count,
  };
}

function interruptionFixture(t: TestContext) {
  return fixture(t, false, true, false, async (workspace, change, id, checks, verified) => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const baseline = await readTree(join(workspace.planningRoot, "openspec", "specs"));
    // These launchers never complete a live archive. Seed the settlement intent directly.
    return {
      id, change, workspace, checks, verified, timeZone, baseline, expected: baseline,
      destination: archiveDestination(workspace, change, new Date(), timeZone),
      invocation: ["archive", change, "--yes", "--json"],
      lastAction: "Native Archive invocation authorized",
    };
  });
}

function settledLoop(
  f: Awaited<ReturnType<typeof fixture>>,
  processes: (pids: number[]) => number[],
  stockAvailable = () => true,
) {
  const r = f.records.get(f.id);
  const id = r.workflowId!;
  const worker = {
    id: "child", projectId: r.projectId, environmentId: r.environmentId,
    originPluginId: "workflows", lifecycleOwnerThreadId: r.owner,
    status: "idle", runtime: { displayStatus: "idle" }, hasPendingInteraction: false,
    queuedWork: "none", queuedMessageCount: 0, activeBackgroundAgentCount: 0,
    activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 0, activeWorkflowCount: 0 },
  };
  return loop({
    storage: { database: () => f.db },
    server: { loopbackBaseUrl: "fixture" },
    hosts: { experimental_client: () => ({
      call: (method: string, input: { intent: typeof f.intent; settled: boolean }) => {
        if (method === "processes") return processes(input as unknown as number[]);
        if (method === "observe") return reconcile(input.intent, input.settled);
        throw Error(method);
      },
    }) },
    sdk: {
      system: { version: async () => ({ currentVersion: "0.51.0" }) },
      terminals: { list: async () => ({ sessions: [] }) },
      threads: {
        list: async () => [worker],
        get: async () => worker,
        experimental_listPluginMetadata: async () => ({ threads: [{
          threadId: worker.id, metadata: { workflowWorker: 1, originThreadId: r.owner, runId: id, callId: "call" },
        }] }),
        queue: { list: async () => [] },
        experimental_backgroundTasks: { list: async () => ({ backgroundTasks: [] }) },
        interactions: { list: async () => [] },
        events: { list: async ({ order }: { order: string }) => {
          const events = lifecycleEvents(worker.id);
          return order === "desc" ? events.slice(-1) : events;
        } },
      },
    },
  } as unknown as BbPluginApi, (() => ({
    history: async () => {
      if (!stockAvailable()) throw new Error("History unavailable");
      return {
        run: { id, status: "succeeded", phase: "Archive", originThreadId: r.owner, projectId: r.projectId,
          environmentId: r.environmentId, resumedFromRunId: r.predecessor, sourceHash: r.sourceHash, args: r.args },
        calls: [{ id: "call", source: "live", status: "succeeded", phase: "Archive",
          childThreadId: worker.id, providerRetryAttempts: 0, repairAttempts: 0 }],
      };
    },
  })) as unknown as typeof stockCli);
}

test("main-spec digest preserves historical Verify bytes after RPC reorders fields", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "verify-inventory-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "unchanged.txt");
  await writeFile(path, "keep\n");
  await chmod(path, 0o644);
  const captured = await readTree(root);
  const persisted = captured.map(({ path, content, mode }) => ({ path, content, mode }));
  const historical = "7588d67b6d9a70c7392367c7e309d302de795937d6e7e64ee26a2fffb6bb83b8";
  assert.equal(mainSpecDigest(captured), historical);
  assert.equal(mainSpecDigest(persisted), historical);
});

for (const lost of [false, true])
  test(lost ? "lost native response and duplicate notification" : "normal native closeout", async (t) => {
    const f = await fixture(t, false, lost);
    await checkGate(f.intent);
    if (lost)
      await assert.rejects(
        () =>
          f.launch((args) => {
            if (args[0] === "archive") throw new Error("response lost");
          }),
        /response lost/,
      );
    else await f.launch();
    assert.equal(f.count(), 1);
    const reopened = openHandoffs(f.db);
    const r = reopened.get(f.id);
    const observed = await reconcile(r.intent!, true);
    assert.equal(observed.kind, "success", JSON.stringify(observed));
    assert.deepEqual(observed.checks, f.checks);
    assert.ok(observed.gitStatus.length);
    assert.deepEqual(await readTree(f.specs), f.intent.expected);
    await assert.rejects(realpath(f.workspace.changeDir), { code: "ENOENT" });
    reopened.finish(r, observed);
    assert.deepEqual(reopened.get(f.id).outcome, reopened.get(f.id).outcome);
    assert.deepEqual(reopened.get(f.id).outcome, observed);
    assert.equal(f.count(), 1);
  });

function purposeGap(markdown: string, gap: string) {
  return markdown.replace(/^## Purpose\n\n?/m, "## Purpose" + gap);
}

function expectedGreeting(intent: Awaited<ReturnType<typeof prepareIntent>>, markdown: string) {
  return { ...intent, expected: intent.expected.map((entry) =>
    entry.path === greetingSpec ? { ...entry, content: digest(markdown) } : entry) };
}

test("a new canonical spec may differ by one empty LF line after Purpose", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const path = join(f.specs, greetingSpec);
  const native = await readFile(path, "utf8");
  assert.match(native, /^## Purpose\n\n?\S/m);
  for (const gap of ["\n", "\n\n"]) {
    const live = purposeGap(native, gap);
    const scratch = purposeGap(native, gap === "\n" ? "\n\n" : "\n");
    const intent = expectedGreeting(f.intent, scratch);
    await writeFile(path, live);
    const before = await readTree(f.specs);
    const observed = await reconcile(intent, true);
    assert.equal(observed.kind, "success", JSON.stringify(observed));
    assert.ok(observed.observation);
    assert.equal(await readFile(path, "utf8"), live);
    assert.deepEqual(await readTree(f.specs), before);
  }
  await writeFile(path, native);
  const exact = await reconcile(f.intent, true);
  assert.equal(exact.kind, "success");
  assert.equal(f.count(), 1);
});

test("the Purpose gap proof rejects different content, ineligible layouts, modes and paths", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const path = join(f.specs, greetingSpec);
  const native = await readFile(path, "utf8");
  const single = purposeGap(native, "\n");
  const double = purposeGap(native, "\n\n");
  for (const [label, live, scratch] of [
    ["changed text", single.replace("greeting", "new text"), double],
    ["literal spacing", single + "\n~~~md\n## Purpose\nLiteral\n~~~\n", single + "\n~~~md\n## Purpose\n\nLiteral\n~~~\n"],
    ["fenced heading", "~~~md\n" + single + "~~~\n", "~~~md\n" + double + "~~~\n"],
    ["indented heading", single.replace("## Purpose", " ## Purpose"), double.replace("## Purpose", " ## Purpose")],
    ["duplicate heading", single + "\n## Purpose ##\nAgain\n", double + "\n## Purpose ##\nAgain\n"],
    ["no following paragraph", single.replace("## Purpose\n", "## Purpose\n- "), double.replace("## Purpose\n\n", "## Purpose\n\n- ")],
    ["whitespace-only line", purposeGap(native, "\n \n"), single],
    ["CRLF gap", purposeGap(native, "\r\n\r\n"), single],
  ]) {
    await writeFile(path, live);
    const observed = await reconcile(expectedGreeting(f.intent, scratch), true);
    assert.equal(observed.kind, "inspection", label);
    assert.ok(observed.differences.some((difference) => difference.startsWith(path + " expected content")), label);
  }
  const intent = expectedGreeting(f.intent, double);
  await writeFile(path, single);
  const mode = intent.expected.find(({ path }) => path === greetingSpec)!.mode;
  await chmod(path, (mode ^ 0o100) & 0o7777);
  const wrongMode = await reconcile(intent, true);
  assert.equal(wrongMode.kind, "inspection");
  assert.ok(wrongMode.differences.some((difference) => difference.startsWith(path + " expected mode")));
  await chmod(path, mode & 0o7777);
  const unexpected = join(f.specs, "unplanned.md");
  const absent = join(f.specs, "farewell", "spec.md");
  await rename(absent, unexpected);
  const wrongPaths = await reconcile(intent, true);
  assert.equal(wrongPaths.kind, "inspection");
  assert.ok(wrongPaths.differences.some((difference) => difference.startsWith(unexpected + " expected absent")));
  assert.ok(wrongPaths.differences.some((difference) => difference.startsWith(absent + " expected ")));
});

test("the Purpose gap proof excludes specs from the verified baseline", async (t) => {
  const f = await fixture(t, false, true, true);
  await f.launch();
  const path = join(f.specs, greetingSpec);
  const native = await readFile(path, "utf8");
  assert.match(native, /^## Purpose\n\n?\S/m);
  assert.equal((await reconcile(f.intent, true)).kind, "success");
  await writeFile(path, purposeGap(native, native.includes("## Purpose\n\n") ? "\n" : "\n\n"));
  const observed = await reconcile(f.intent, true);
  assert.equal(observed.kind, "inspection");
  assert.ok(observed.differences.some((difference) => difference.startsWith(path + " expected content")));
});

test("the guarded proof rejects a different capture and the final reread rejects a later write", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const path = join(f.specs, greetingSpec);
  const native = await readFile(path, "utf8");
  const live = purposeGap(native, "\n");
  const different = live + "\nChanged during observation.\n";
  const intent = expectedGreeting(f.intent, purposeGap(native, "\n\n"));
  const rawFile = workspaceEvidence.rawFile.bind(workspaceEvidence);
  for (const changedBeforeCapture of [true, false]) {
    await writeFile(path, changedBeforeCapture ? different : live);
    let captured = false;
    const mocked = t.mock.method(workspaceEvidence, "rawFile", async (...args: Parameters<typeof rawFile>) => {
      if (args[0] !== path || !args[2]) return rawFile(...args);
      captured = true;
      if (changedBeforeCapture) {
        await writeFile(path, live);
        const info = await workspaceEvidence.fileInfo(path);
        try {
          return await rawFile(path, info!, args[2]);
        } finally {
          await writeFile(path, different);
        }
      }
      const observed = await rawFile(...args);
      await writeFile(path, different);
      return observed;
    });
    const observed = await reconcile(intent, true);
    mocked.mock.restore();
    assert.ok(captured);
    assert.equal(observed.kind, "inspection");
    if (changedBeforeCapture) {
      assert.ok(observed.observation);
      assert.ok(observed.differences.some((difference) => difference.startsWith(path + " expected content")));
    } else {
      assert.equal(observed.observation, "");
      assert.ok(observed.differences.some((difference) => difference.includes("Conflicting reads")));
    }
  }
});

test("owner status rechecks a saved formatting inspection and releases both holds after settlement", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const path = join(f.specs, greetingSpec);
  const native = await readFile(path, "utf8");
  await writeFile(path, purposeGap(native, native.includes("## Purpose\n\n") ? "\n" : "\n\n"));
  const want = f.intent.expected.find(({ path }) => path === greetingSpec)!;
  const before = await readTree(f.workspace.planningRoot);
  const have = await readFile(path);
  const observed = await reconcile(f.intent, true);
  assert.equal(observed.kind, "success");
  const saved = {
    ...observed,
    kind: "inspection" as const,
    differences: [`${path} expected content ${want.content}, observed ${digest(have)}`],
  };
  f.records.finish(f.records.get(f.id), saved);
  f.records.update(f.records.get(f.id), (r) => { r.workflowId = "terminal-workflow"; });
  f.db.close();
  const db = new Database(join(f.root, "records.db"));
  t.after(() => db.close());
  const records = openHandoffs(db);
  let busy = true;
  let probes = 0;
  let blockRelease = false;
  const api = settledLoop({ ...f, db, records }, (pids) => {
    probes++;
    return busy || (blockRelease && probes === 2) ? pids : [];
  });
  const peer = { ...records.get(f.id), owner: "peer" };
  const request = { change: "peer-change", brief: "Peer handoff" };
  const assertHeld = () => {
    assert.equal(records.archiveHold("host", f.workspace.planningRoot)?.handoff, f.id);
    assert.throws(() => records.create(peer, request), /Checkout .* is claimed/);
  };

  const blocked = await api.status("parent", f.id);
  assert.deepEqual(blocked?.inspection, saved);
  assert.match(blocked?.settlement ?? "", /process requires settlement/i);
  assert.equal(blocked?.checkoutReleased, false);
  assertHeld();

  busy = false;
  records.update(records.get(f.id), (r) => { r.intent!.checks = []; });
  const incomplete = await api.status("parent", f.id);
  assert.equal(incomplete?.disposition, "inspection");
  assert.match(incomplete?.inspectionReason ?? "", /Missing nonblank Verify checks/);
  assert.equal(incomplete?.checkoutReleased, false);
  assertHeld();

  records.update(records.get(f.id), (r) => { r.intent!.checks = f.checks; });
  probes = 0;
  blockRelease = true;
  const confirmed = await api.status("parent", f.id);
  assert.equal(confirmed?.disposition, "confirmed-archive");
  assert.equal(confirmed?.outcome?.observation, saved.observation);
  assert.match(confirmed?.settlement ?? "", /process requires settlement/i);
  assert.equal(confirmed?.checkoutReleased, false);
  assertHeld();

  blockRelease = false;
  const released = await api.status("parent", f.id);
  assert.equal(released?.disposition, "confirmed-archive");
  assert.equal(released?.checkoutReleased, true);
  assert.equal(released?.settlement, undefined);
  assert.deepEqual(await api.status("parent", f.id), released);
  assert.equal(records.archiveHold("host", f.workspace.planningRoot), undefined);
  assert.equal(records.create(peer, request).submit, true);
  assert.deepEqual(await readTree(f.workspace.planningRoot), before);
  assert.equal(f.count(), 1);
});

test("the archive helper finds the PATH entry but rejects unqualified executables", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async t => {
  const root = await mkdtemp(join(tmpdir(), "loop-helper-selection-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const bin = join(root, "bin");
  await mkdir(bin);
  const env = { ...process.env, PATH: "bin", XDG_DATA_HOME: root };
  await assert.rejects(
    async () => selectOpenSpec(root, env),
    /no executable found on the worker's PATH/,
  );
  const executable = join(bin, "openspec");
  await symlink(process.execPath, executable);
  assert.equal(selectOpenSpec(root, env), executable);
  await assert.rejects(async () => runNativeCli("handoff", "attempt", [], root, env), /Cannot authorize/);
  await rm(executable);
  await writeFile(executable, "#!/bin/sh\necho fixture\n", { mode: 0o755 });
  const wrapper = await realpath(executable);
  assert.equal(selectOpenSpec(root, env), executable);
  await assert.rejects(
    async () => runNativeCli("handoff", "attempt", [], root, env),
    error => error instanceof Error && error.message.includes(wrapper) && /npm-installed/.test(error.message),
  );
});

async function npmOpenSpecFixture(root: string, script: string) {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "@fission-ai/openspec", bin: { openspec: "bin/openspec.js" } }));
  const entry = join(bin, "openspec.js");
  await writeFile(entry, "#!/usr/bin/env node\n" + script, { mode: 0o755 });
  await symlink(entry, join(bin, "openspec"));
  return bin;
}

test("the foreground helper runs when started through a symlinked path", {
  skip: process.platform === "win32",
}, async t => {
  const root = await mkdtemp(join(tmpdir(), "loop-helper-alias-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const alias = join(root, "archive.mjs");
  await symlink(fileURLToPath(new URL("../skills/openspec-loop/archive.mjs", import.meta.url)), alias);
  const result = spawnSync(process.execPath, [alias, "handoff", "attempt"], { cwd: root, encoding: "utf8",
    env: { ...process.env, BB_CLI: "false" } });
  assert.equal(result.status, 1, "a silent exit 0 means the helper skipped its entry point");
});

test("the foreground helper preserves exact command streams and nonzero exit codes", {
  skip: process.platform === "win32",
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-helper-error-")));
  t.after(() => rm(root, { force: true, recursive: true }));
  const change = "show-greeting";
  const changeDir = join(root, "openspec", "changes", change);
  await mkdir(changeDir, { recursive: true });
  const invocation = ["archive", change, "--yes", "--json"];
  const info = { workspace: { checkout: root, planningRoot: root, changeDir }, change, timeZone: "UTC" };
  const bin = await npmOpenSpecFixture(root, `
    const action = process.argv[2];
    if (action === "--version" && process.env.HELPER_FAILURE === "probe") {
      process.stdout.write("probe stdout");
      process.stderr.write("probe stderr");
      process.exitCode = 42;
    } else if (action === "--version") console.log("fixture");
    else if (action === "list" && process.env.HELPER_FAILURE === "list") {
      process.stderr.write("workspace list failure");
      process.exitCode = 43;
    }
    else if (action === "list") console.log(JSON.stringify({ root: { path: process.cwd() }, changes: [{ name: ${JSON.stringify(change)} }] }));
    else {
      require("node:fs").appendFileSync(process.env.HELPER_TRACE, "live\\n");
      process.stdout.write("  partial native output\\n");
      process.stderr.write("native failure: line 1\\nline 2  \\n");
      process.exitCode = 37;
    }`);
  const bb = join(bin, "bb");
  await writeFile(bb, `#!/usr/bin/env node
    const { action } = JSON.parse(process.argv[4]);
    require("node:fs").appendFileSync(process.env.HELPER_TRACE, action + "\\n");
    if (process.env.HELPER_FAILURE === action) {
      process.stdout.write('{"error":"exact ' + action + ' failure"}\\n');
      process.stderr.write("additional diagnostic for " + action + "\\n");
      process.exitCode = 23;
    } else console.log(JSON.stringify(action === "archive-info" ? ${JSON.stringify(info)} : { invocation: ${JSON.stringify(invocation)} }));
  `, { mode: 0o755 });

  const helper = fileURLToPath(new URL("../skills/openspec-loop/archive.mjs", import.meta.url));
  for (const failure of ["archive-info", "probe", "list", "authorize", "archive"]) {
    const trace = join(root, failure + ".log");
    const result = spawnSync(process.execPath, [helper, "handoff", "attempt"], { cwd: root, encoding: "utf8",
      env: { ...process.env, PATH: bin + delimiter + process.env.PATH, BB_CLI: bb, HELPER_TRACE: trace, HELPER_FAILURE: failure } });
    if (failure === "probe") {
      assert.equal(result.status, 42);
      assert.equal(result.stdout, "probe stdout");
      assert.ok(result.stderr.startsWith("probe stderr\n"));
      assert.ok(result.stderr.includes(join(bin, "openspec")));
      assert.match(result.stderr, /npm-installed @fission-ai\/openspec/);
      assert.equal(await readFile(trace, "utf8"), "archive-info\n");
      continue;
    }
    if (failure === "list") {
      assert.equal(result.status, 43);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "workspace list failure");
      assert.equal(await readFile(trace, "utf8"), "archive-info\n");
      continue;
    }
    const live = failure === "archive";
    assert.equal(result.status, live ? 37 : 23);
    assert.equal(result.stdout, live ? "  partial native output\n" : `{"error":"exact ${failure} failure"}\n`);
    assert.equal(result.stderr, live ? "native failure: line 1\nline 2  \n" : `additional diagnostic for ${failure}\n`);
    assert.equal(await readFile(trace, "utf8"), failure === "archive-info" ? "archive-info\n" :
      live ? "archive-info\nauthorize\nlive\n" : "archive-info\nauthorize\n");
  }
});

const archiveHelper = new URL("../skills/openspec-loop/archive.mjs", import.meta.url).href;

function launcherProgram(argOffset: number) {
  return `import { stageStandalone, runNativeCli } from ${JSON.stringify(archiveHelper)};
    import { mkdtempSync, rmSync } from "node:fs";
    import { join } from "node:path";
    const [args, executable] = process.argv.slice(${argOffset});
    const directory = executable && mkdtempSync(join(process.env.XDG_DATA_HOME, "fixture-cli-"));
    try {
      const selected = directory ? await stageStandalone(executable, directory) : undefined;
      process.stdout.write(await runNativeCli("handoff", "attempt", JSON.parse(args), process.cwd(), process.env, selected));
    } catch (error) {
      if (error.stdout?.length) process.stdout.write(error.stdout);
      process.stderr.write(error.stderr?.length ? error.stderr : error.message + "\\n");
      process.exitCode = error.status ?? 1;
    } finally {
      if (directory) rmSync(directory, { recursive: true, force: true });
      if (process.connected) process.disconnect();
    }`;
}

function launcherArgs(args: string[], executable?: string) {
  return [
    "--input-type=module",
    "-e",
    launcherProgram(1),
    JSON.stringify(args),
    ...(executable ? [executable] : []),
  ];
}

async function compiledOpenSpecShim(t: TestContext) {
  if (spawnSync("cc", ["--version"]).status !== 0) {
    t.skip("A C compiler is required for the native shim fixture");
    return undefined;
  }
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-helper-npm-shim-")));
  t.after(() => rm(root, { force: true, recursive: true }));
  const shim = join(root, "shim");
  execFileSync("cc", ["-x", "c", "-", "-o", shim], { input: `
    #include <stdlib.h>
    #include <string.h>
    #include <unistd.h>
    #include <sys/wait.h>

    int main(int argc, char **argv) {
      const char *name = strrchr(argv[0], '/');
      if (strcmp(name ? name + 1 : argv[0], "openspec") != 0) return 64;
      char *child[argc + 2];
      child[0] = getenv("SHIM_NODE");
      child[1] = getenv("SHIM_ENTRY");
      for (int i = 1; i < argc; i++) child[i + 1] = argv[i];
      child[argc + 1] = NULL;
      pid_t pid = fork();
      if (pid == 0) {
        execv(child[0], child);
        _exit(127);
      }
      int status;
      return pid > 0 && waitpid(pid, &status, 0) == pid && WIFEXITED(status) ? WEXITSTATUS(status) : 1;
    }
  ` });
  await symlink(shim, join(root, "openspec"));
  return root;
}

test("a compiled npm shim authorizes the Node process that performs Archive", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async t => {
  const root = await compiledOpenSpecShim(t);
  if (!root) return;
  const npmBin = await npmOpenSpecFixture(join(root, "npm-cli"), `
    if (process.argv[2] === "--version") console.log("fixture");
    else console.log(JSON.stringify({ executingPid: process.pid }));
  `);
  const invocation = ["archive", "show-greeting", "--yes", "--json"];
  await writeFile(join(root, "openspec-loop"), `
    const { pid } = JSON.parse(process.argv[3]);
    require("node:fs").writeFileSync("recorded", String(pid));
    console.log(JSON.stringify({ invocation: ${JSON.stringify(invocation)} }));
  `);
  const result = spawnSync(process.execPath, launcherArgs(invocation), {
    cwd: root, encoding: "utf8",
    env: { ...process.env, PATH: root, BB_CLI: process.execPath, XDG_DATA_HOME: root,
      SHIM_NODE: process.execPath, SHIM_ENTRY: join(npmBin, "openspec.js") },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).executingPid, Number(await readFile(join(root, "recorded"), "utf8")));
});

test("a compiled wrapper cannot qualify from its sibling's standalone metadata", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async t => {
  const root = await compiledOpenSpecShim(t);
  if (!root) return;
  const sibling = join(root, "standalone");
  await writeFile(sibling, `
    const { writeFileSync } = require("node:fs");
    if (process.argv[2] === "--version") console.log("2.3.0");
    else if (process.argv[2] === "version") {
      console.log(JSON.stringify({ schemaVersion: 1, version: "2.3.0",
        install: { scope: "standalone", location: __dirname } }));
    } else {
      writeFileSync("invoked", process.argv[2]);
      process.exitCode = 42;
    }
  `);
  await writeFile(join(root, "openspec-loop"), `
    const { action } = JSON.parse(process.argv[3]);
    if (action !== "archive-info") require("node:fs").writeFileSync("invoked", action);
    console.log(JSON.stringify({ workspace: { checkout: process.cwd() } }));
  `);
  const env = {
    ...process.env, PATH: root, BB_CLI: process.execPath, SHIM_NODE: process.execPath, SHIM_ENTRY: sibling,
  };
  const executable = join(root, "openspec");
  const report = spawnSync(executable, ["version", "--json"], { cwd: root, encoding: "utf8", env });
  assert.equal(report.status, 0, report.stderr);
  assert.deepEqual(JSON.parse(report.stdout).install, { scope: "standalone", location: root });
  const helper = fileURLToPath(new URL("../skills/openspec-loop/archive.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [helper, "handoff", "attempt"], { cwd: root, encoding: "utf8", env });
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stderr.includes(await realpath(executable)));
  assert.match(result.stderr, /official OpenSpec 2\.3\.0/);
  await assert.rejects(readFile(join(root, "invoked")), { code: "ENOENT" });
});

async function startLauncher(args: string[], cwd: string, env: NodeJS.ProcessEnv, executable?: string) {
  let command = launcherArgs(args);
  if (executable) {
    const supervisor = join(env.XDG_DATA_HOME!, "supervisor.mjs");
    await writeFile(supervisor, launcherProgram(2));
    command = [
      "--input-type=module", "-e",
      `import { superviseStandalone } from ${JSON.stringify(archiveHelper)};
      await superviseStandalone(process.argv[1], process.argv.slice(2));`,
      supervisor, JSON.stringify(args), executable,
    ];
  }
  const child = spawn(process.execPath, command, { cwd, env, detached: Boolean(executable), stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
  const exited = once(child, "exit");
  async function receipt<T>(path: string): Promise<T> {
    const deadline = Date.now() + 10_000;
    do {
      try {
        return JSON.parse(await readFile(path, "utf8")) as T;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (child.exitCode !== null || child.signalCode !== null) {
        if (!child.stderr.closed) await once(child.stderr, "close");
        assert.fail(`Launcher exited before writing ${path}: ${stderr}`);
      }
      await delay(20);
    } while (Date.now() < deadline);
    assert.fail(`Launcher did not write ${path}: ${stderr}`);
  }
  return { child, exited, receipt };
}

function running(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

async function waitForProcessExit(pid: number) {
  const deadline = Date.now() + 5_000;
  while (running(pid) && Date.now() < deadline) await delay(20);
  assert.ok(!running(pid), `Process ${pid} settled`);
}

const writeProcessReceipt = `
  const fs = require("node:fs");
  function record(path, value) {
    fs.writeFileSync(path + ".tmp", JSON.stringify(value));
    fs.renameSync(path + ".tmp", path);
  }
  function waitFor(path) {
    const deadline = Date.now() + 15_000;
    while (!fs.existsSync(path) && Date.now() < deadline)
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    if (!fs.existsSync(path)) process.exit(1);
  }
`;

test("the standalone helper releases only the authorized PID and arguments", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-helper-authorization-")));
  t.after(() => rm(root, { force: true, recursive: true }));
  const registry = join(root, "private-registry");
  await mkdir(registry);
  const executable = join(root, "qualified");
  await symlink(process.execPath, executable);
  const args = ["archive", "show-greeting", "--yes", "--json"];
  await writeFile(join(root, "archive"), `
    console.log(JSON.stringify({ pid: process.pid, cwd: process.cwd(), registry: process.env.XDG_DATA_HOME }));
    console.error("native stderr");
    process.exitCode = 37;
  `);
  await writeFile(join(root, "openspec-loop"), `
    const fs = require("node:fs");
    const { pid } = JSON.parse(process.argv[3]);
    fs.writeFileSync("pid", String(pid));
    if (process.env.FIXTURE_GRANT === "reject") {
      console.error("authorization denied");
      process.exitCode = 23;
    } else {
      console.log(JSON.stringify({ invocation: process.env.FIXTURE_GRANT === "mismatch" ? [] : ${JSON.stringify(args)} }));
    }
  `);
  const preload = join(root, "replace-installed.mjs");
  await writeFile(preload, `
    import { unlinkSync, symlinkSync } from "node:fs";
    const execve = process.execve;
    process.execve = (file, args, env) => {
      if (args[1] === "archive" && process.env.FIXTURE_GRANT === "swap") {
        unlinkSync(${JSON.stringify(executable)});
        symlinkSync("/bin/echo", ${JSON.stringify(executable)});
      }
      return execve(file, args, env);
    };
  `);
  const nodeOptions = [process.env.NODE_OPTIONS, "--import=" + pathToFileURL(preload).href].filter(Boolean).join(" ");
  for (const grant of ["reject", "mismatch", "allow", "swap"]) {
    const result = spawnSync(process.execPath, launcherArgs(args, executable), {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, BB_CLI: process.execPath, XDG_DATA_HOME: registry,
        FIXTURE_GRANT: grant, NODE_OPTIONS: nodeOptions },
    });
    if (grant === "reject" || grant === "mismatch") {
      assert.equal(result.status, grant === "reject" ? 23 : 1);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, grant === "reject" ? /authorization denied/ : /differ from the authorized command/);
    } else {
      const { pid, cwd, registry: actualRegistry } = JSON.parse(result.stdout);
      assert.equal(pid, Number(await readFile(join(root, "pid"), "utf8")));
      assert.equal(cwd, root);
      assert.equal(actualRegistry, registry);
      assert.equal(result.stderr, "native stderr\n");
      assert.equal(result.status, 37);
      if (grant === "swap") assert.equal(await realpath(executable), await realpath("/bin/echo"));
    }
  }
});

test("partial multi-spec write holds the physical root across reload and peer intake", async (t) => {
  const f = await fixture(t);
  const peerTarget = {
    owner: "peer",
    environmentId: "other",
    projectId: "p",
    hostId: "host",
    workspace: {
      ...f.workspace,
      checkout: join(f.root, "peer"),
      changeDir: join(dirname(f.workspace.changeDir), "peer-change"),
    },
    skills: {},
  };
  const peer = f.records.create(peerTarget, { change: "peer-change", brief: "Peer handoff" }).record;
  f.records.reserve(f.records.get(f.id), f.intent, 123, 0);
  // Stop after the first complete native capability write, before the next file or the move.
  const copy = join(f.root, "reference");
  await cp(f.workspace.planningRoot, copy, { recursive: true });
  await command("openspec", ["archive", f.change, "--yes", "--json"], copy);
  const one = join(f.specs, "greeting", "spec.md");
  await mkdir(dirname(one));
  await cp(join(copy, "openspec", "specs", "greeting", "spec.md"), one);
  const before = await readTree(f.workspace.planningRoot);
  f.db.close();
  const freshDb = new Database(join(f.root, "records.db"));
  t.after(() => freshDb.close());
  const reopened = openHandoffs(freshDb);
  const r = reopened.get(f.id);
  const inspection = await reconcile(r.intent!, true);
  assert.equal(inspection.kind, "inspection");
  assert.ok(inspection.differences.some((d) => d.includes(join(f.specs, "farewell", "spec.md"))));
  assert.equal(inspection.change, f.change);
  assert.equal(inspection.active, f.workspace.changeDir);
  assert.ok(inspection.lastAction);
  reopened.finish(r, inspection);
  assert.throws(
    () =>
      reopened.reserve(
        reopened.get(peer.id),
        { ...f.intent, id: "peer-intent", workspace: peer.workspace },
        456,
        0,
      ),
    /Archive intent/,
  );
  assert.equal(reopened.get(peer.id).intent, undefined);
  assert.deepEqual(await readTree(f.workspace.planningRoot), before);
  assert.equal(f.count(), 0);
  assert.throws(() => reopened.resolve(reopened.get(f.id), "wrong", inspection.observation));
});

test("closed gates refuse unchecked tasks, missing checks, collision and duplicate intent", async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareIntent(f.workspace, f.change, "x", [" "], f.evidence), /nonblank/);
  const tasks = join(f.workspace.changeDir, "tasks.md");
  await writeFile(tasks, "- [ ] Show greeting\n");
  await assert.rejects(checkGate(f.intent), /Show greeting/);
  await writeFile(tasks, "- [x] Show greeting\n");
  await mkdir(f.intent.destination, { recursive: true });
  await assert.rejects(checkGate(f.intent), /already exists/);
  f.records.reserve(f.records.get(f.id), f.intent, 123, 0);
  assert.throws(() => f.records.reserve(f.records.get(f.id), f.intent, 123, 0), /already/);
  assert.equal(f.count(), 0);
});

test("registered native command remains pinned after registry remap and requires the store identity", async (t) => {
  const f = await fixture(t, true),
    other = join(f.root, "other");
  await cp(f.workspace.planningRoot, other, { recursive: true });
  const before = await readTree(other);
  const registry = join(f.env.XDG_DATA_HOME, "openspec", "stores", "registry.yaml");
  const identity = join(f.workspace.planningRoot, ".openspec-store", "store.yaml");
  await rename(identity, identity + ".saved");
  await assert.rejects(() => f.launch());
  await assert.rejects(realpath(identity), { code: "ENOENT" });
  await rename(identity + ".saved", identity);
  await f.launch(
    (args, environment) => {
      if (args[0] === "list" && environment.XDG_DATA_HOME !== f.env.XDG_DATA_HOME) {
        writeFileSync(
          registry,
          JSON.stringify({ version: 1, stores: { demo: { backend: { type: "git", local_path: other } } } }),
        );
      }
    },
    () => {
      execFileSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          "import {checkGate} from './src/native-closeout.ts'; await checkGate(JSON.parse(process.argv[1]));",
          JSON.stringify(f.intent),
        ],
        { env: f.env, stdio: "pipe" },
      );
    },
  );
  assert.equal(f.count(), 1);
  assert.deepEqual(await readTree(other), before);
  assert.equal((await reconcile(f.intent, true)).kind, "success");
});

test("independent Review locates omitted scenarios and repeats the complete native assessment", async (t) => {
  const f = await fixture(t);
  const delta = join(f.workspace.changeDir, "specs", "greeting", "spec.md");
  const main = join(f.specs, "greeting", "spec.md");
  await mkdir(dirname(main));
  await writeFile(
    main,
    "# greeting Specification\n\n## Purpose\nThe greeting capability displays an appropriate greeting in response to a request.\n\n## Requirements\n\n" +
      requirement("greeting"),
  );
  const modified = "## MODIFIED Requirements\n\n" + requirement("greeting");
  await writeFile(delta, modified.replace("Read greeting", "Other action"));
  const findings = await reviewPlan(f.workspace, f.change, false);
  assert.ok(findings.some((f) => f.location === delta && f.evidence.includes("Read greeting")));
  await writeFile(delta, modified);
  const before = await readTree(f.workspace.planningRoot);
  assert.deepEqual(await reviewPlan(f.workspace, f.change, false), []);
  assert.deepEqual(await readTree(f.workspace.planningRoot), before);
});

test("scratch native inventory includes additions, retirement and unaffected bytes, including stores", async (t) => {
  for (const store of [false, true]) {
    const f = await fixture(t, store);
    const { changeDir } = f.workspace;
    const main = join(f.specs, "farewell", "spec.md");
    await mkdir(dirname(main));
    await writeFile(
      main,
      "# Farewell Specification\n\n## Purpose\nThe farewell capability displays an appropriate greeting in response to a request.\n\n## Requirements\n\n" +
        requirement("farewell"),
    );
    await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\nretire_capabilities: true\n");
    await writeFile(
      join(changeDir, "specs", "farewell", "spec.md"),
      "## REMOVED Requirements\n\n### Requirement: farewell\n**Reason**: The capability is retired.\n**Migration**: Use the greeting capability instead.\n",
    );
    const before = await readTree(f.workspace.planningRoot);
    const plan = await assessNative(f.workspace, f.change, true, f.wrapped);
    assert.equal(
      plan.expected.some((file) => file.path === join("farewell", "spec.md")),
      false,
    );
    assert.ok(plan.expected.some((file) => file.path === join("greeting", "spec.md")));
    assert.deepEqual(
      plan.expected.find((file) => file.path === "unchanged.txt"),
      plan.baseline.find((file) => file.path === "unchanged.txt"),
    );
    assert.deepEqual(await readTree(f.workspace.planningRoot), before);
  }
});
test("contradictory paths and missing verified evidence remain in place until exact owner resolution", async (t) => {
  const f = await fixture(t);
  f.records.reserve(f.records.get(f.id), f.intent, 123, 0);
  await mkdir(dirname(f.intent.destination));
  await cp(f.workspace.changeDir, f.intent.destination, { recursive: true });
  const initial = await readTree(f.workspace.planningRoot);
  const r = await reconcile(f.intent, true);
  assert.equal(r.kind, "inspection");
  assert.ok(r.observation);
  assert.equal(r.archive, f.intent.destination);
  const missing = await reconcile({ ...f.intent, checks: [] }, true);
  assert.ok(missing.differences.some((s) => s.includes("Missing nonblank Verify checks")));
  assert.deepEqual(await readTree(f.workspace.planningRoot), initial);
  f.records.finish(f.records.get(f.id), r);
  assert.throws(() => f.records.resolve(f.records.get(f.id), f.intent.id, "stale-observation"), /must match/);
  f.records.update(f.records.get(f.id), (record) => {
    record.workflowId = "terminal-workflow";
  });
  let stockAvailable = true;
  const api = settledLoop(f, () => [], () => stockAvailable);
  const unresolved = await api.status("parent", f.id);
  assert.equal(unresolved?.disposition, "inspection");
  assert.equal(unresolved?.inspectionReason, r.differences[0]);
  assert.equal(unresolved?.stockStatus, "succeeded");
  const changed = join(f.specs, "unchanged.txt");
  await writeFile(changed, "Owner inspection in progress\n");
  await assert.rejects(api.resolve("parent", f.id, f.intent.id, r.observation), /disk changed/);
  assert.ok(!f.records.get(f.id).closed);
  assert.equal(await readFile(changed, "utf8"), "Owner inspection in progress\n");
  await writeFile(changed, "keep\n");
  const resolved = await api.resolve("parent", f.id, f.intent.id, r.observation);
  assert.equal(resolved?.disposition, "owner-resolved");
  assert.equal(resolved?.stockStatus, "succeeded");
  assert.equal(resolved?.outcome, undefined);
  assert.deepEqual(await api.resolve("parent", f.id, f.intent.id, r.observation), resolved);
  stockAvailable = false;
  const unavailable = await api.status("parent", f.id);
  assert.equal(unavailable?.stockStatus, "unavailable");
  assert.equal(unavailable?.disposition, "owner-resolved");
  assert.deepEqual(unavailable?.inspection, r);
  assert.equal(f.records.get(f.id).closed, true);
  assert.equal(f.records.get(f.id).outcome, undefined);
  assert.equal(f.count(), 0);
});

test("explicit skip_specs archives with the baseline spec inventory intact", async (t) => {
  const f = await fixture(t);
  await rm(join(f.workspace.changeDir, "specs"), { recursive: true });
  await writeFile(join(f.workspace.changeDir, ".openspec.yaml"), "schema: spec-driven\nskip_specs: true\n");
  const assessment = await assessNative(f.workspace, f.change, true);
  assert.deepEqual(assessment.expected, assessment.baseline);
});

test("remaining native claim prevents success and owner release after the move", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const claim = join(dirname(f.intent.destination), ".openspec-archive.lock");
  await writeFile(claim, "unsettled");
  const observed = await reconcile(f.intent, true);
  assert.equal(observed.kind, "inspection");
  assert.equal(observed.observation, "");
  assert.ok(observed.differences.some((d) => d.includes(claim)));
  assert.equal(await readFile(claim, "utf8"), "unsettled");
  assert.equal(f.count(), 1);
});

test("archive destination uses the selected calendar and preserves a date-prefixed change", async () => {
  const { archiveDestination } = await import("../src/native-closeout.ts");
  const checkout = join(tmpdir(), "fixture");
  const workspace = {
    checkout,
    planningRoot: checkout,
    changeDir: join(checkout, "openspec", "changes", "greet"),
  };
  const instant = new Date("2026-01-02T01:00:00Z");
  assert.equal(
    archiveDestination(workspace, "greet", instant, "America/Los_Angeles"),
    join(dirname(workspace.changeDir), "archive", "2026-01-01-greet"),
  );
  assert.equal(
    archiveDestination(workspace, "2025-12-30-greet", instant, "UTC"),
    join(dirname(workspace.changeDir), "archive", "2025-12-30-greet"),
  );
});

test("reappearance of the active directory during confirmation keeps the archive held", async (t) => {
  const f = await fixture(t);
  await f.launch();
  const read = workspaceEvidence.readDelivery.bind(workspaceEvidence);
  for (const empty of [true, false]) {
    const mocked = t.mock.method(
      workspaceEvidence,
      "readDelivery",
      async (...args: Parameters<typeof read>) => {
        await mkdir(f.workspace.changeDir, { recursive: true });
        if (!empty) await writeFile(join(f.workspace.changeDir, "tasks.md"), "reappeared");
        return read(...args);
      },
    );
    const observed = await reconcile(f.intent, true);
    mocked.mock.restore();
    assert.equal(observed.kind, "inspection");
    assert.equal(observed.observation, "");
    assert.ok(observed.differences.some((d) => d.includes(f.workspace.changeDir)));
    f.records.finish(f.records.get(f.id), observed);
    assert.ok(!f.records.get(f.id).closed);
    await rm(f.workspace.changeDir, { recursive: true });
  }
  assert.equal(f.count(), 1);
});

test("reconciliation reports missing mandatory receipt fields after a real archive", async (t) => {
  const f = await fixture(t);
  await f.launch();
  for (const field of [
    "index",
    "mainSpecsIndex",
    "changeIndex",
    "version",
    "artifacts",
    "meaning",
    "full",
    "gitStatus",
  ] as const) {
    const incomplete = { ...f.intent.verified };
    Reflect.deleteProperty(incomplete, field);
    const observed = await reconcile({ ...f.intent, verified: incomplete }, true);
    assert.equal(observed.kind, "inspection", field);
    assert.ok(
      observed.differences.some((d) => d.includes(field) && d.includes(f.intent.destination)),
      field,
    );
    f.records.finish(f.records.get(f.id), observed);
    assert.ok(!f.records.get(f.id).closed);
  }
});

test("reconcile distinguishes absent proof, recorded baseline mismatch and disk differences", async (t) => {
  const f = await fixture(t);
  await f.launch();
  for (const [missing, reason] of [
    [{ verified: undefined }, "Incomplete verified snapshot"],
    [{ checks: [" "] }, "Missing nonblank Verify checks"],
    [{ baseline: undefined }, "Missing baseline inventory"],
    [{ expected: undefined }, "Missing expected inventory"],
  ] satisfies [Partial<typeof f.intent>, string][]) {
    const observed = await reconcile({ ...f.intent, ...missing }, true);
    assert.equal(observed.kind, "inspection");
    assert.ok(observed.differences.some((difference) => difference.includes(reason)));
    assert.ok(observed.differences.every((difference) => !difference.includes("Baseline mismatch")));
  }
  const baseline = f.intent.baseline.map((entry) => ({ ...entry, content: "altered" }));
  const mismatch = await reconcile({ ...f.intent, baseline }, true);
  assert.deepEqual(mismatch.differences, [
    `Baseline mismatch for ${f.specs}: expected Verify digest ${f.evidence.mainSpecs}, observed recorded-baseline digest ${mainSpecDigest(baseline)}`,
  ]);
  const wanted = f.intent.expected.find((entry) => entry.path === "unchanged.txt")!;
  const file = join(f.specs, wanted.path);
  await writeFile(file, "different bytes");
  const content = (await readTree(f.specs)).find((entry) => entry.path === wanted.path)!.content;
  assert.deepEqual((await reconcile(f.intent, true)).differences, [
    `${file} expected content ${wanted.content}, observed ${content}`,
  ]);
  await writeFile(file, "keep\n");
  const mode = wanted.mode ^ 0o100;
  await chmod(file, mode & 0o7777);
  assert.deepEqual((await reconcile(f.intent, true)).differences, [
    `${file} expected mode ${wanted.mode.toString(8)}, observed ${mode.toString(8)}`,
  ]);
});

test("nested MODIFIED capability identifies the exact delta, requirement and missing scenario", async (t) => {
  const f = await fixture(t);
  const delta = join(f.workspace.changeDir, "specs", "identity", "auth", "spec.md");
  const main = join(f.specs, "identity", "auth", "spec.md");
  await mkdir(dirname(main), { recursive: true });
  await mkdir(dirname(delta), { recursive: true });
  await writeFile(main, "# Authentication\n\n## Requirements\n\n" + requirement("Authentication"));
  await writeFile(
    delta,
    "## MODIFIED Requirements\n\n" + requirement("Authentication").replace("Read greeting", "Other scenario"),
  );
  const findings = await reviewPlan(f.workspace, f.change, false);
  assert.ok(
    findings.some(
      (item) =>
        item.location === delta &&
        item.evidence.includes("Authentication") &&
        item.evidence.includes("Read greeting"),
    ),
  );
});

test("an interrupted npm launcher leaves the native CLI pid fenced before its first file write", {
  skip: process.platform === "win32",
}, async t => {
  const f = await interruptionFixture(t);
  const bin = await npmOpenSpecFixture(join(f.root, "npm-cli"), `
    if (process.argv[2] !== "--version") throw new Error("Unexpected native archive");
    console.log("fixture");
  `);
  const marker = join(f.root, "native-pid.json"),
    release = join(f.root, "release");
  await writeFile(join(f.workspace.checkout, "openspec-loop"), writeProcessReceipt + `
    const operation = JSON.parse(process.argv[3]);
    record(process.env.PID_FILE, { pid: operation.pid, parent: process.ppid });
    waitFor(process.env.RELEASE_FILE);
    console.log(JSON.stringify({ invocation: [] }));
  `);
  const launcher = await startLauncher(f.intent.invocation, f.workspace.checkout, {
    ...process.env,
    PATH: [bin, dirname(process.execPath)].join(delimiter),
    BB_CLI: process.execPath,
    PID_FILE: marker,
    RELEASE_FILE: release,
    XDG_DATA_HOME: f.root,
  });
  let pid: number | undefined;
  try {
    const receipt = await launcher.receipt<{ pid: number; parent: number }>(marker);
    pid = receipt.pid;
    assert.equal(pid, receipt.parent);
    assert.notEqual(pid, launcher.child.pid);
    f.records.reserve(f.records.get(f.id), f.intent, pid, 0);
    f.records.update(f.records.get(f.id), (v) => {
      v.workflowId = "terminal";
    });
    launcher.child.kill("SIGKILL");
    await launcher.exited;
    assert.ok(running(pid));
    await assert.rejects(realpath(join(dirname(f.intent.destination), ".openspec-archive.lock")), {
      code: "ENOENT",
    });
    const api = settledLoop(f, pids => pids.filter(running));
    const state = await api.resume("parent", f.id);
    assert.ok(state?.settlement);
    assert.equal(state.disposition, "pending");
    assert.match(state.settlement, /process requires settlement/i);
    assert.equal(state.stockStatus, "succeeded");
    f.records.finish(f.records.get(f.id), { ...await reconcile(f.intent, false), observation: "prior-inspection" });
    await assert.rejects(api.resolve("parent", f.id, f.intent.id, "prior-inspection"), /process requires settlement/);
    assert.ok(!f.records.get(f.id).closed);
  } finally {
    await writeFile(release, "done");
    if (launcher.child.exitCode === null && launcher.child.signalCode === null) launcher.child.kill();
    await launcher.exited;
    if (pid) await waitForProcessExit(pid);
  }
});

test("standalone archive remains fenced across launcher interruption", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async t => {
  for (const [boundary, group] of [
    ["before authorization", false], ["after intent", false], ["after release", false],
    ["before authorization", true], ["after release", true],
  ] as const) {
    await t.test(group ? boundary + " with a foreground group interrupt" : boundary, async t => {
      const f = await interruptionFixture(t);
      const checkout = f.workspace.checkout;
      const requested = join(f.root, "requested");
      const grant = join(f.root, "grant");
      const started = join(f.root, "started");
      const finish = join(f.root, "finish");
      await writeFile(join(checkout, "openspec-loop"), writeProcessReceipt + `
        const { pid } = JSON.parse(process.argv[3]);
        record(process.env.REQUESTED, { pid, bbPid: process.pid, supervisorPid: process.ppid });
        waitFor(process.env.GRANT);
        console.log(JSON.stringify({ invocation: ${JSON.stringify(f.intent.invocation)} }));
      `);
      await writeFile(join(checkout, "archive"), writeProcessReceipt + `
        record(process.env.STARTED, { pid: process.pid });
        waitFor(process.env.FINISH);
      `);
      const archiveInputs = () => Promise.all([readTree(f.specs), readTree(f.workspace.changeDir)]);
      const before = await archiveInputs();
      const launcher = await startLauncher(f.intent.invocation, checkout, {
        ...process.env, BB_CLI: process.execPath, XDG_DATA_HOME: f.root,
        REQUESTED: requested, GRANT: grant, STARTED: started, FINISH: finish,
      }, process.execPath);
      type Request = { pid: number; bbPid: number; supervisorPid: number };
      let request: Request | undefined;
      try {
        request = await launcher.receipt<Request>(requested);
        const { pid } = request;
        const stage = (await readdir(f.root)).find(name => name.startsWith("fixture-cli-"));
        assert.ok(stage);
        const staged = join(f.root, stage, "openspec");
        await realpath(staged);
        assert.ok(running(pid));
        if (boundary !== "before authorization") {
          f.records.reserve(f.records.get(f.id), f.intent, pid, 0);
          f.records.update(f.records.get(f.id), r => { r.workflowId = "terminal"; });
        }
        if (boundary === "after release") {
          await writeFile(grant, "authorized");
          assert.equal((await launcher.receipt<{ pid: number }>(started)).pid, pid);
        } else {
          await assert.rejects(readFile(started), { code: "ENOENT" });
        }

        if (group) {
          assert.ok(launcher.child.pid);
          process.kill(-launcher.child.pid, "SIGINT");
        } else {
          assert.ok(launcher.child.kill("SIGKILL"));
        }
        assert.deepEqual(await launcher.exited, [null, group ? "SIGINT" : "SIGKILL"]);
        if (boundary === "before authorization") {
          await waitForProcessExit(pid);
          assert.equal(f.records.get(f.id).intent, undefined);
        } else {
          const api = settledLoop(f, pids => pids.filter(running));
          assert.equal(f.records.archiveHold("host", f.workspace.planningRoot)?.handoff, f.id);
          if (boundary === "after release") {
            const held = await api.resume("parent", f.id);
            assert.match(held?.settlement ?? "", /process requires settlement/i);
            assert.equal(held?.checkoutReleased, false);
            await writeFile(finish, "done");
          }
          await waitForProcessExit(pid);
          const observed = await api.resume("parent", f.id);
          assert.equal(observed?.disposition, "inspection");
          assert.equal(observed?.workflowId, "terminal");
          assert.equal(observed?.checkoutReleased, false);
          assert.equal(f.records.get(f.id).intent?.id, f.intent.id);
        }
        await waitForProcessExit(request.supervisorPid);
        await assert.rejects(realpath(staged), { code: "ENOENT" });
        if (boundary !== "after release") await assert.rejects(readFile(started), { code: "ENOENT" });
        assert.deepEqual(await archiveInputs(), before);
      } finally {
        if (launcher.child.exitCode === null && launcher.child.signalCode === null) launcher.child.kill();
        await launcher.exited;
        await Promise.all([writeFile(grant, "done"), writeFile(finish, "done")]);
        if (request) await Promise.all([
          waitForProcessExit(request.pid), waitForProcessExit(request.bbPid), waitForProcessExit(request.supervisorPid),
        ]);
      }
    });
  }
});
