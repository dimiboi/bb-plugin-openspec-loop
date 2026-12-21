import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runChecks, stopChecks, type Deps, type RunInput } from "../src/host-checks.ts";

function fixture(t: { after: (fn: () => void) => void }) {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), "checks-")));
  writeFileSync(join(checkout, "tracked.txt"), "one");
  t.after(() => rmSync(checkout, { recursive: true, force: true }));
  const workspace = { checkout, planningRoot: checkout, changeDir: join(checkout, "change") };
  const fingerprint = async () => readFileSync(join(checkout, "tracked.txt"), "utf8");
  const deps: Deps = { fingerprint, kill: (pid, signal) => { process.kill(pid, signal); }, graceMs: 200, settleMs: 3000 };
  let n = 0;
  const handoff = "thr_fixture_" + Math.random().toString(36).slice(2);
  const input = (checks: RunInput["checks"], fp = "one"): RunInput =>
    ({ workspace, handoff, attempt: "attempt-" + n++, fingerprint: fp, checks });
  t.after(() => { void stopChecks(handoff, deps); });
  return { checkout, deps, input };
}
async function finish(input: RunInput, deps: Deps) {
  for (let i = 0; i < 400; i++) {
    const progress = runChecks(input, deps);
    if (progress.state !== "running") return progress;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error("job did not finish");
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("a passing check is recorded with its output, duration and fingerprints", async t => {
  const { deps, input } = fixture(t);
  const first = runChecks(input([{ id: "ok", command: "echo hello", timeoutMs: 10_000 }]), deps);
  assert.equal(first.state, "running");
  const done = await finish(input([{ id: "ok", command: "echo hello", timeoutMs: 10_000 }]), deps);
  assert.equal(done.state, "finished");
  if (done.state !== "finished") return;
  assert.deepEqual(done.runs.map(r => [r.id, r.exitCode, r.timedOut, r.before, r.after]), [["ok", 0, false, "one", "one"]]);
  assert.match(done.runs[0].outputTail, /hello/);
});

test("a nonzero exit is recorded and the next check still runs", async t => {
  const { deps, input } = fixture(t);
  const done = await finish(input([
    { id: "bad", command: "echo oops >&2; exit 3", timeoutMs: 10_000 },
    { id: "ok", command: "true", timeoutMs: 10_000 },
  ]), deps);
  assert.equal(done.state, "finished");
  if (done.state !== "finished") return;
  assert.deepEqual(done.runs.map(r => [r.id, r.exitCode]), [["bad", 3], ["ok", 0]]);
  assert.match(done.runs[0].outputTail, /oops/);
});

test("a check that exceeds its timeout is killed and marked timed out", async t => {
  const { deps, input } = fixture(t);
  const done = await finish(input([{ id: "slow", command: "sleep 30", timeoutMs: 200 }]), deps);
  if (done.state !== "finished") assert.fail(JSON.stringify(done));
  assert.equal(done.runs[0].timedOut, true);
  assert.ok(done.runs[0].durationMs < 10_000);
});

test("a background child the check leaves behind is gone afterwards", async t => {
  const { checkout, deps, input } = fixture(t);
  const pidFile = join(checkout, "child.pid");
  const done = await finish(input([{ id: "leak", command: `sleep 60 & echo $! > ${pidFile}`, timeoutMs: 10_000 }]), deps);
  assert.equal(done.state, "finished");
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(pid > 1);
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(alive(pid), false);
});

test("a check that writes a tracked file changes the fingerprint", async t => {
  const { checkout, deps, input } = fixture(t);
  const done = await finish(input([{ id: "dirty", command: `printf two > ${join(checkout, "tracked.txt")}`, timeoutMs: 10_000 }]), deps);
  if (done.state !== "finished") assert.fail(JSON.stringify(done));
  assert.deepEqual([done.runs[0].exitCode, done.runs[0].before, done.runs[0].after], [0, "one", "two"]);
});

test("a requested fingerprint that is not the checkout's ends the job with a mismatch", async t => {
  const { deps, input } = fixture(t);
  const done = await finish(input([{ id: "ok", command: "true", timeoutMs: 10_000 }], "other"), deps);
  assert.deepEqual(done, { state: "mismatch", observed: "one" });
});

test("stopChecks kills a running check and its children and waits for them", async t => {
  const { checkout, deps, input } = fixture(t);
  const pidFile = join(checkout, "child.pid");
  const request = input([{ id: "long", command: `sleep 60 & echo $! > ${pidFile}; wait`, timeoutMs: 60_000 }]);
  runChecks(request, deps);
  for (let i = 0; i < 100; i++) {
    try { if (readFileSync(pidFile, "utf8").trim()) break; } catch { /* not yet */ }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(alive(pid));
  assert.equal(await stopChecks(request.handoff, deps), true);
  assert.equal(alive(pid), false);
  // The stopped job is forgotten, so a later poll starts over.
  assert.equal(runChecks({ ...request, checks: [{ id: "q", command: "true", timeoutMs: 5000 }] }, deps).state, "running");
  await stopChecks(request.handoff, deps);
});

test("negative control: a kill error other than ESRCH is not swallowed", async t => {
  const { deps, input } = fixture(t);
  const failing: Deps = { ...deps, kill: (pid, signal) => {
    if (signal === "SIGKILL") throw Object.assign(new Error("denied"), { code: "EPERM" });
    deps.kill(pid, signal);
  } };
  const request = input([{ id: "ok", command: "true", timeoutMs: 10_000 }]);
  const done = await finish(request, failing);
  assert.equal(done.state, "error");
  if (done.state === "error") assert.match(done.error, /denied/);
  await stopChecks(request.handoff, deps);
});

test("a poll with another fingerprint never starts a second job while one runs", async t => {
  const { checkout, deps, input } = fixture(t);
  const first = input([{ id: "slow", command: "echo $$ >> " + join(checkout, "starts") + "; printf two > tracked.txt; sleep 1", timeoutMs: 10_000 }]);
  assert.equal(runChecks(first, deps).state, "running");
  await new Promise(resolve => setTimeout(resolve, 300));
  const second = runChecks({ ...first, fingerprint: "two" }, deps);
  assert.equal(second.state, "running");
  const done = await finish(first, deps);
  assert.equal(done.state, "finished");
  assert.equal(readFileSync(join(checkout, "starts"), "utf8").trim().split("\n").length, 1);
  // Once finished, the observed candidate is exactly what the check left, so its runs are returned and show the change.
  const after = runChecks({ ...first, fingerprint: "two" }, deps);
  assert.equal(after.state, "finished");
  if (after.state === "finished") assert.notEqual(after.runs[0].before, after.runs[0].after);
});

test("a check that changes the checkout and restores it is a passing run, whatever a poll observed meanwhile", async t => {
  const { checkout, deps, input } = fixture(t);
  const first = input([{ id: "blip", command: "printf two > tracked.txt; sleep 1; printf one > tracked.txt", timeoutMs: 10_000 }]);
  assert.equal(runChecks(first, deps).state, "running");
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(runChecks({ ...first, fingerprint: "two" }, deps).state, "running");
  const done = await finish(first, deps);
  if (done.state !== "finished") assert.fail(JSON.stringify(done));
  assert.deepEqual([done.runs[0].exitCode, done.runs[0].before, done.runs[0].after], [0, "one", "one"]);
  void checkout;
});
