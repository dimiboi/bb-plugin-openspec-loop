import assert from "node:assert/strict";
import { setTimeout } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import Database from "better-sqlite3";
import { coordinate } from "../src/coordinator.ts";
import type { ScopeReceipt, Workspace } from "../src/host-contract.ts";
import { digest } from "../src/host-evidence.ts";
import { appendReport } from "../src/reports.ts";
import { openRuns, type Runs } from "../src/runs.ts";

type ThreadHandler = (event: { thread: { id: string } }) => void;

function harness(t: TestContext) {
  const db = new Database(":memory:");
  const controller = new AbortController();
  const sent: string[] = [];
  const handlers = new Map<string, ThreadHandler>();
  let startService!: (signal: AbortSignal) => Promise<void>;
  let service: Promise<void> | undefined;
  const bb = {
    pluginId: "openspec-loop",
    agents: { registerTool() {}, configure() {} },
    experimental_hooks: { on() {} },
    hosts: { experimental_client: () => ({
      async call(method: string, { workspace }: { workspace: Workspace }): Promise<ScopeReceipt[]> {
        assert.equal(method, "planningArtifacts");
        const empty = digest("[]");
        return [[workspace.changeDir, empty, empty]];
      },
    }) },
    events: { on(name: string, handler: ThreadHandler) { handlers.set(name, handler); } },
    background: { service(_: string, options: { start: typeof startService }) { startService = options.start; } },
    sdk: { threads: {
      events: { async list() { return []; } },
      async send({ threadId }: { threadId: string }) {
        sent.push(threadId);
        return { delivery: "sent", messageSequence: 1 };
      },
    } },
    log: { warn(message: string) { assert.fail(message); } },
  } as unknown as BbPluginApi;
  t.after(async () => {
    controller.abort();
    try { await service; } finally { db.close(); }
  });
  return {
    runs: openRuns(db), sent,
    load(runs: Runs = openRuns(db)) { return coordinate(bb, runs); },
    start() { service = startService(controller.signal); },
    event(name: string, threadId: string) { handlers.get(name)!({ thread: { id: threadId } }); },
  };
}

function start(runs: Runs, parentId: string) {
  const checkout = "/" + parentId;
  return runs.start({
    parentId, projectId: "project", environmentId: parentId, hostId: "host", providerId: "codex",
    workspace: { checkout, planningRoot: checkout, changeDir: checkout + "/openspec/changes/work" },
  }, { change: "work", brief: "Agreed brief" });
}

function completedWithReport(runs: Runs, parentId: string) {
  const run = start(runs, parentId);
  runs.save(appendReport({ ...run, state: "completed" }, run.id + "-completion", "Archive confirmed"));
  runs.release(run.id);
  return run;
}

async function until(predicate: () => boolean) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await setTimeout(10);
  }
  assert.fail("Expected the coordinator to reconcile the recorded work.");
}

test("polling after reload settles a persisted stop request and delivers a completed run's report", async (t) => {
  const fx = harness(t);
  const stopping = start(fx.runs, "stopping-parent");
  const completed = completedWithReport(fx.runs, "completed-parent");
  const old = fx.load(fx.runs);
  old.controls.stop(stopping.parentId, stopping.id);
  assert.equal(fx.runs.get(stopping.id)?.state, "stopping");
  assert.equal(fx.runs.parentRun(stopping.parentId)?.id, stopping.id);

  fx.load();
  fx.start();
  await until(() => fx.runs.get(stopping.id)?.state === "stopped" &&
    fx.runs.get(completed.id)?.reports?.[0].state === "delivered");
  assert.equal(fx.runs.existing(stopping.parentId, stopping.request), null);
  assert.deepEqual(fx.sent, [completed.parentId]);
  assert.deepEqual(fx.runs.workIds(), []);
});

test("worker and parent events wake only their own runs with work", async (t) => {
  const fx = harness(t);
  const workerRun = completedWithReport(fx.runs, "worker-parent");
  fx.runs.bindWorker(workerRun.id, "verifier", "worker");
  const parentRun = completedWithReport(fx.runs, "parent");
  completedWithReport(fx.runs, "unrelated-parent");
  const idle = start(fx.runs, "idle-parent");
  fx.runs.save({ ...idle, state: "stopped" });
  fx.runs.release(idle.id);
  fx.runs.bindWorker(idle.id, "author", "idle-worker");

  // Disable the polling lookup to isolate work queued by the event handlers.
  t.mock.method(fx.runs, "workIds", () => []);
  const get = t.mock.method(fx.runs, "get");
  fx.load(fx.runs);
  fx.event("thread.idle", "worker");
  fx.event("experimental_thread.events", parentRun.parentId);
  fx.event("thread.failed", "idle-worker");
  fx.event("interaction.pending", "other-thread");
  fx.start();
  await until(() => fx.sent.length === 2);
  assert.deepEqual(fx.sent, [workerRun.parentId, parentRun.parentId]);
  assert.deepEqual(new Set(get.mock.calls.map(({ arguments: [id] }) => id)), new Set([workerRun.id, parentRun.id]));
});
