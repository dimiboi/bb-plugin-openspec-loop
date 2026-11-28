import assert from "node:assert/strict";
import { test } from "node:test";
import Database from "better-sqlite3";
import { startCommands } from "../src/start.ts";
import { openRuns, type Report, type Run, type RunTarget } from "../src/runs.ts";

function target(parentId: string, checkout: string): RunTarget {
  return {
    parentId, projectId: "project", environmentId: checkout, hostId: "machine", providerId: "codex",
    workspace: { checkout, planningRoot: "/store", changeDir: "/store/openspec/changes/work", store: "store" },
  };
}

test("parent, checkout and named store change claims preserve the winning run", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const runs = openRuns(db);
  const request = { change: "work", brief: "Agreed brief" };
  const first = runs.start(target("parent-1", "/checkout-one"), request);
  assert.equal(runs.start(target("parent-1", "/checkout-one"), request).id, first.id);
  assert.throws(() => runs.start(target("parent-1", "/checkout-one"), { ...request, brief: "New brief" }), /already owns/);
  assert.throws(() => runs.start(target("parent-2", "/checkout-two"), request), /already claims/);
  assert.throws(() => runs.parentRun("parent-2", first.id), /does not belong/);
  runs.bindWorker(first.id, "author", "worker");
  assert.throws(() => runs.start(target("worker", "/checkout-three"), request), /worker cannot control/);
  assert.equal(runs.parentRun("parent-1", first.id)?.request.brief, "Agreed brief");
  assert.deepEqual(runs.workIds(), [first.id]);
});

test("default parent status follows a resumed claim and falls back to the latest created run", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const runs = openRuns(db);
  const bb = { hosts: { experimental_client() { return {}; } } } as unknown as Parameters<typeof startCommands>[0];
  const { status } = startCommands(bb, runs, () => {});
  const request = { change: "work", brief: "Agreed brief" };
  const stop = (run: Run) => {
    runs.save({ ...run, state: "stopped" });
    runs.release(run.id);
  };
  assert.equal(status("parent"), null);
  const first = runs.start(target("parent", "/checkout"), request);
  stop(first);
  const second = runs.start(target("parent", "/checkout"), request);
  stop(second);

  assert.partialDeepStrictEqual(status("parent"), { id: second.id, state: "stopped" });
  runs.acquire(first);
  runs.save({ ...first, generation: 2 });
  assert.partialDeepStrictEqual(status("parent"), { id: first.id, state: "running" });
  assert.partialDeepStrictEqual(status("parent", second.id), { id: second.id, state: "stopped" });
  stop(first);
  assert.partialDeepStrictEqual(status("parent"), { id: second.id, state: "stopped" });
});

test("legacy run migration indexes active work and all undelivered report states", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec("CREATE TABLE runs (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, body TEXT NOT NULL)");
  const insert = db.prepare("INSERT INTO runs (id, parent_id, body) VALUES (?, ?, ?)");
  const legacy = (id: string, state: Run["state"], parentId: string, reportState?: Report["state"]) => {
    const run: Run = {
      ...target(parentId, "/checkout"), id, state, phase: "apply", generation: 0,
      request: { change: "work", brief: "Agreed brief" }, createdAt: "2026-11-25T00:00:00Z",
      reports: reportState ? [{ id: id + "-report", state: reportState, text: "Saved report" }] : undefined,
    };
    insert.run(id, parentId, JSON.stringify(run));
  };
  legacy("running", "running", "active");
  legacy("stopping", "stopping", "active");
  legacy("pending", "paused", "parent", "pending");
  legacy("sending", "stopped", "parent", "sending");
  legacy("queued", "completed", "parent", "queued");
  legacy("delivered", "completed", "parent", "delivered");
  legacy("paused", "paused", "parent");
  legacy("other", "completed", "other", "pending");

  const runs = openRuns(db);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT body FROM attempts WHERE run_id = ?").all("existing");
  assert.match(JSON.stringify(plan), /USING INDEX attempts_by_run/);
  assert.deepEqual(runs.workIds(), ["running", "stopping", "pending", "sending", "queued", "other"]);
  assert.deepEqual(runs.parentReportIds("parent"), ["pending", "sending", "queued"]);
  assert.deepEqual(runs.parentReports("parent").map(({ state }) => state), ["pending", "sending", "queued"]);
  assert.equal(runs.get("delivered")?.reports?.[0].state, "delivered");
  assert.deepEqual(runs.parentReportIds("active"), []);
  runs.bindWorker("stopping", "implementer", "stopping-worker");
  runs.bindWorker("delivered", "verifier", "finished-worker");
  runs.bindWorker("queued", "verifier", "queued-worker");

  const saved = new Database(db.serialize());
  t.after(() => saved.close());
  const reloaded = openRuns(saved);
  assert.deepEqual(reloaded.workIds(), runs.workIds());
  assert.equal(reloaded.workerWorkId("stopping-worker"), "stopping");
  assert.equal(reloaded.workerWorkId("queued-worker"), "queued");
  assert.equal(reloaded.workerWorkId("finished-worker"), undefined);
  assert.equal(reloaded.workerWorkId("unrelated"), undefined);

  const queued = reloaded.get("queued")!;
  reloaded.save({ ...queued, reports: queued.reports!.map((report) => ({ ...report, state: "delivered" })) });
  const stopping = reloaded.get("stopping")!;
  reloaded.save({ ...stopping, state: "stopped" });
  assert.deepEqual(reloaded.workIds(), ["running", "pending", "sending", "other"]);
  assert.deepEqual(reloaded.parentReportIds("parent"), ["pending", "sending"]);
  assert.equal(reloaded.workerWorkId("stopping-worker"), undefined);
  assert.equal(reloaded.workerWorkId("queued-worker"), undefined);
});

test("legacy Sync migration tracks possible writes once and preserves completed receipts", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE runs (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL, body TEXT NOT NULL);
    CREATE TABLE attempts (id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id), body TEXT NOT NULL);
  `);
  const addRun = db.prepare("INSERT INTO runs VALUES (?, ?, ?)");
  const addAttempt = db.prepare("INSERT INTO attempts VALUES (?, ?, ?)");
  const baseline = { mainSpecs: "baseline", mainSpecsIndex: null };
  const plan = { updates: [{ path: "/store/openspec/specs/old/spec.md", baseline: "old contents", expected: null }] };
  for (const id of ["saved-plan", "blocked", "retirement", "staged", "unknown-index", "verified-sync", "archived"]) {
    const phase = id === "verified-sync" || id === "archived" ? "archive" : "sync";
    addRun.run(id, id, JSON.stringify({ ...target(id, "/checkout"), id, phase, state: id === "archived" ? "completed" : "stopped",
      generation: 0, verified: id === "unknown-index" ? { mainSpecs: "baseline" } : baseline, syncPlan: plan,
      synced: id === "verified-sync" ? { ...baseline, mainSpecs: "new" } : undefined,
      archivePath: id === "archived" ? "/store/openspec/changes/archive/2026-11-25-work" : undefined,
    }));
    addAttempt.run(id, id, JSON.stringify({ phase: "sync", state: id === "saved-plan" ? "intent" : "settled",
      clearedRequest: ["retirement", "unknown-index", "verified-sync", "archived"].includes(id) ? "request" : undefined,
      result: id === "blocked" ? { kind: "blocked" } : undefined,
      syncStages: id === "staged" ? [{ path: "reserved" }] : undefined,
    }));
  }

  const runs = openRuns(db);
  for (const id of ["saved-plan", "blocked", "verified-sync", "archived"]) assert.equal(runs.syncWrite(id), null, id);
  for (const id of ["retirement", "staged"]) assert.deepEqual(runs.syncWrite(id)?.baseline, baseline);
  assert.deepEqual(runs.syncWrite("unknown-index")?.baseline, { mainSpecs: "baseline" });
  const old = runs.syncWrite("retirement")!;
  runs.restoreSync("retirement", old, 1);
  assert.deepEqual(runs.syncWrite("retirement"), old);
  runs.restoreSync("retirement", old, 0);
  assert.equal(openRuns(db).syncWrite("retirement"), null);
  runs.recordSyncWrite("retirement", baseline);
  assert.notEqual(runs.syncWrite("retirement")?.id, old.id);
  runs.restoreSync("retirement", old, 0);
  assert.ok(openRuns(db).syncWrite("retirement"));
});

test("concurrent start callers preserve one run and reject an unavailable host", async (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const runs = openRuns(db);
  let remoteReady = true;
  let readers = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  const bb = {
    pluginId: "openspec-loop",
    sdk: {
      threads: { async get({ threadId }: { threadId: string }) {
        return { id: threadId, environmentId: threadId, projectId: "project", providerId: "codex", deletedAt: null, archivedAt: null };
      } },
      environments: { async get({ environmentId }: { environmentId: string }) {
        return { id: environmentId, path: `/checkout/${environmentId}`, projectId: "project", hostId: "host", status: "ready",
          lifecycle: { phase: "active" }, hostLifecycle: "active" };
      } },
      hosts: { async get() { return { id: "host", name: "host", status: remoteReady ? "connected" : "offline", lifecycle: { phase: "active" } }; } },
      projects: { async commands() { return { commands: [] }; } },
    },
    hosts: { experimental_client: () => ({ async call(method: string, { cwd }: { cwd: string }) {
      if (++readers === 2) release();
      await ready;
      const workspace = { checkout: cwd, planningRoot: "/store", changeDir: "/store/openspec/changes/fixture", store: "store" };
      if (method === "admitPlan" && cwd.endsWith("/invalid")) throw new Error("Invalid plan.");
      return method === "admitPlan" ? { workspace, handoff: { identity: "dir", plan: "plan", mainSpecs: "baseline" } } : workspace;
    } }) },
  } as unknown as Parameters<typeof startCommands>[0];
  const cli = startCommands(bb, runs, () => {});
  const request = { change: "fixture", brief: "The original scope" };
  const starts = await Promise.allSettled([cli.start("parent", request), cli.start("other", request)]);
  assert.equal(starts.filter(({ status }) => status === "fulfilled").length, 1);
  const [winnerId] = runs.workIds();
  const winner = runs.get(winnerId)!;
  assert.equal(winner.request.brief, request.brief);
  assert.deepEqual(await cli.start(winner.parentId, request), winner);
  assert.equal(((await cli.start(winner.parentId, { ...request, fromExistingPlan: false })) as Run).id, winner.id);
  runs.release(winner.id);
  runs.save({ ...winner, state: "stopped" });
  const handoff = { ...request, fromExistingPlan: true };
  await assert.rejects(cli.start("invalid", handoff), /Invalid plan/);
  assert.equal(runs.existing("invalid", handoff), null);
  const [first, retry] = await Promise.all([cli.start("parent", handoff), cli.start("parent", handoff)]) as Run[];
  assert.equal(first.id, retry.id);
  assert.equal(first.phase, "review");
  assert.deepEqual(first.handoff, { identity: "dir", plan: "plan", mainSpecs: "baseline" });
  await assert.rejects(cli.start("parent", request), /already owns/);
  await assert.rejects(cli.start("other", handoff), /already claims/);
  runs.save({ ...first, phase: "revise", handoff: undefined });
  const previousReaders = readers;
  assert.equal((await cli.start("parent", handoff) as Run).id, first.id);
  assert.equal(previousReaders, readers);
  remoteReady = false;
  await assert.rejects(cli.start("offline", request), /host is unavailable/);
  assert.deepEqual(runs.workIds(), [first.id]);
});

test("a separate change in the same planning root waits for the closeout claim", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const runs = openRuns(db);
  const first = runs.start(target("first", "/first"), { change: "work", brief: "First" });
  const next = target("second", "/second");
  next.workspace.changeDir = "/store/openspec/changes/next";
  const second = runs.start(next, { change: "next", brief: "Second" });
  runs.claimCloseout(first);
  assert.throws(() => runs.claimCloseout(second), /closeout claim/);
  runs.releaseCloseout(first);
  runs.claimCloseout(second);
  assert.throws(() => runs.claimCloseout(first), /closeout claim/);
});
