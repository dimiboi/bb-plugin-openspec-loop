import assert from "node:assert/strict";
import { parentPort, workerData } from "node:worker_threads";
import Database from "better-sqlite3";
import { resolvePlanningWorkspace, resolveWorkspace } from "../../src/host-workspace.ts";
import { harness, request } from "./workflow-harness.ts";

const { file, alias, signals, operation = "start" } = workerData as {
  file: string; alias: string; signals: Int32Array; operation?: "start" | "prepare";
};
const db = new Database(file, { timeout: 0 });
const fixture = harness({ after: () => {} }, db);
const statement = Object.getPrototypeOf(db.prepare("SELECT 1"));
const run = statement.run;
let armed = false;
function releaseWinner() {
  Atomics.store(signals, 2, 1);
  Atomics.notify(signals, 2);
}
statement.run = function (...args: unknown[]) {
  if (!armed || !/^BEGIN\b/.test(this.source)) return run.apply(this, args);
  armed = false;
  try {
    return run.apply(this, args);
  } catch (error) {
    if (!(error instanceof Database.SqliteError) || error.code !== "SQLITE_BUSY") throw error;
    // The real BEGIN encountered the uncommitted writer. Let it commit and
    // restore SQLite's normal busy handling for this same BEGIN.
    releaseWinner();
    db.pragma("busy_timeout = 5000");
    return run.apply(this, args);
  }
};
fixture.hooks.environmentPath = () => alias;
function admitted() {
  Atomics.store(signals, 0, 1);
  Atomics.notify(signals, 0);
  assert.notEqual(Atomics.wait(signals, 1, 0, 15000), "timed-out", "winner must insert before contender enters");
  armed = true;
}
fixture.hooks.intake = async ({ identify, ...input }) => {
  const workspace = await resolveWorkspace(input, undefined, undefined, undefined, identify);
  if (!identify) admitted();
  return { workspace, ...(!identify && { handoff: { identity: "admitted", plan: "plan", mainSpecs: "specs", checks: [{ id: "unit", command: "true", timeoutMs: 1000 }] } }) };
};
fixture.hooks.planning = async input => {
  const result = await resolvePlanningWorkspace(input);
  admitted();
  return result;
};

try {
  const result = operation === "prepare"
    ? await fixture.api.prepare("sibling", { ...request, checkout: alias }, "Agreed fixture outcome")
    : await fixture.api.start("sibling", { ...request, checkout: alias });
  parentPort!.postMessage({ result, dispatches: fixture.dispatches.length });
} catch (error) {
  parentPort!.postMessage({ error: String(error), dispatches: fixture.dispatches.length });
} finally {
  releaseWinner();
  db.close();
}
