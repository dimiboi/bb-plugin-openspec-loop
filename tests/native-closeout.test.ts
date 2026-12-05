import assert from "node:assert/strict";
import { chmod, cp, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { join, dirname, delimiter } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { test, type TestContext } from "node:test";
import Database from "better-sqlite3";
import { checkGate, prepareIntent, reconcile, reviewPlan, assessNative } from "../src/native-closeout.ts";
import { loop } from "../src/loop.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { stockCli } from "../src/stock.ts";
import { lifecycleEvents } from "./fixtures/workflow-harness.ts";
import { openHandoffs } from "../src/handoffs.ts";
import { digest, mainSpecDigest, readTree, snapshot } from "../src/host-evidence.ts";
import { command } from "../src/host-workspace.ts";
import { workspaceEvidence } from "../src/evidence-reader.ts";
// @ts-expect-error The installed worker helper is standalone Node JavaScript.
import { nativeArchive } from "../skills/openspec-loop/archive.mjs";

const requirement = (name: string) =>
  "### Requirement: " +
  name +
  "\nThe application SHALL show the greeting on request.\n\n#### Scenario: Read greeting\n- **WHEN** requested\n- **THEN** a greeting appears\n";
const greetingSpec = join("greeting", "spec.md");
async function fixture(t: TestContext, store = false, populated = true, existingGreeting = false) {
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
  const intent = await prepareIntent(workspace, change, "exact-intent", checks, evidence, wrapped);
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
      assert.throws(
        () =>
          f.launch((args) => {
            if (args[0] === "archive") throw new Error("response lost");
          }),
        /response lost/,
      );
    else f.launch();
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
  f.launch();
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
  f.launch();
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
  f.launch();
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
  f.launch();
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
  f.launch();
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

test("the foreground helper preserves exact command streams and nonzero exit codes", {
  skip: process.platform === "win32",
}, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "loop-helper-error-")));
  t.after(() => rm(root, { force: true, recursive: true }));
  const change = "show-greeting";
  const changeDir = join(root, "openspec", "changes", change);
  const bin = join(root, "bin");
  await mkdir(changeDir, { recursive: true });
  await mkdir(bin);
  await writeFile(join(root, "package.json"), JSON.stringify({ name: "@fission-ai/openspec", bin: { openspec: "bin/openspec.js" } }));
  const entry = join(bin, "openspec.js");
  const { symlink } = await import("node:fs/promises");
  await symlink(entry, join(bin, "openspec"));
  const invocation = ["archive", change, "--yes", "--json"];
  const info = { workspace: { checkout: root, planningRoot: root, changeDir }, change, timeZone: "UTC" };
  await writeFile(entry, `#!/usr/bin/env node
    const action = process.argv[2];
    if (action === "--version") console.log("fixture");
    else if (action === "list") console.log(JSON.stringify({ root: { path: process.cwd() }, changes: [{ name: ${JSON.stringify(change)} }] }));
    else {
      require("node:fs").appendFileSync(process.env.HELPER_TRACE, "live\\n");
      process.stdout.write("  partial native output\\n");
      process.stderr.write("native failure: line 1\\nline 2  \\n");
      process.exitCode = 37;
    }`, { mode: 0o755 });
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
  for (const failure of ["archive-info", "authorize", "archive"]) {
    const trace = join(root, failure + ".log");
    const result = spawnSync(process.execPath, [helper, "handoff", "attempt"], { cwd: root, encoding: "utf8",
      env: { ...process.env, PATH: bin + delimiter + process.env.PATH, BB_CLI: bb, HELPER_TRACE: trace, HELPER_FAILURE: failure } });
    const live = failure === "archive";
    assert.equal(result.status, live ? 37 : 23);
    assert.equal(result.stdout, live ? "  partial native output\n" : `{"error":"exact ${failure} failure"}\n`);
    assert.equal(result.stderr, live ? "native failure: line 1\nline 2  \n" : `additional diagnostic for ${failure}\n`);
    assert.equal(await readFile(trace, "utf8"), failure === "archive-info" ? "archive-info\n" :
      live ? "archive-info\nauthorize\nlive\n" : "archive-info\nauthorize\n");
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
  assert.throws(() => f.launch());
  await assert.rejects(realpath(identity), { code: "ENOENT" });
  await rename(identity + ".saved", identity);
  f.launch(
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
  f.launch();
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
  f.launch();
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
  f.launch();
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
  f.launch();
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

test("an interrupted launcher leaves the native CLI pid fenced before its first file write", async (t) => {
  const { spawn } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const f = await fixture(t);
  const marker = join(f.root, "native-pid.json"),
    release = join(f.root, "release");
  // Use Node itself as a fixture bb CLI: it loads this script from the native cwd.
  await writeFile(
    join(f.workspace.checkout, "openspec-loop"),
    `
    const fs=require("node:fs");
    const operation=JSON.parse(process.argv[3]);
    fs.writeFileSync(process.env.PID_FILE,JSON.stringify({pid:operation.pid,parent:process.ppid}));
    const deadline=Date.now()+20000;
    while(!fs.existsSync(process.env.RELEASE_FILE) && Date.now()<deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);
    console.log(JSON.stringify({invocation:[]}));
  `,
  );
  const helper = new URL("../skills/openspec-loop/archive.mjs", import.meta.url).href;
  const env = {
    ...process.env,
    BB_CLI: process.execPath,
    PID_FILE: marker,
    RELEASE_FILE: release,
    XDG_DATA_HOME: f.root,
  };
  const launcher = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      "import {runNativeCli} from " +
        JSON.stringify(helper) +
        "; runNativeCli('handoff','attempt'," +
        JSON.stringify(f.intent.invocation) +
        ",process.cwd(),process.env);",
    ],
    { cwd: f.workspace.checkout, env, stdio: "ignore" },
  );
  const exited = new Promise<void>((resolve, reject) => {
    launcher.once("exit", () => resolve());
    launcher.once("error", reject);
  });
  let pid: number | undefined;
  const running = (id: number) => {
    try {
      process.kill(id, 0);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw e;
    }
  };
  try {
    for (let i = 0; i < 500; i++) {
      try {
        const receipt = JSON.parse(await readFile(marker, "utf8"));
        assert.equal(receipt.pid, receipt.parent);
        pid = receipt.pid;
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await delay(20);
      }
    }
    assert.ok(pid);
    assert.notEqual(pid, launcher.pid);
    f.records.reserve(f.records.get(f.id), f.intent, pid, 0);
    f.records.update(f.records.get(f.id), (v) => {
      v.workflowId = "terminal";
    });
    launcher.kill("SIGKILL");
    await exited;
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
    if (launcher.exitCode === null && launcher.signalCode === null) launcher.kill();
    await exited;
    if (pid) {
      for (let i = 0; i < 200 && running(pid); i++) await delay(20);
      assert.ok(!running(pid), "native test process settled");
    }
  }
});
