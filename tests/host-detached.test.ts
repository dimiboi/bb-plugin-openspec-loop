import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { detached, processIdentity, running } from "../src/host-detached.ts";

test("finds a disowned process in the checkout and ignores one that still has its parent", async t => {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), "detached-")));
  const since = Date.now() - 2000;
  // The shell exits at once, so init adopts the background sleep.
  spawn("sh", ["-c", "exec 3>/dev/null; sleep 61 &"], { cwd: checkout, stdio: "ignore", detached: true }).unref();
  const child = spawn("sleep", ["62"], { cwd: checkout, stdio: "ignore" });
  const found: number[] = [];
  t.after(() => {
    child.kill();
    for (const pid of found) try { process.kill(pid); } catch { /* already gone */ }
    rmSync(checkout, { recursive: true, force: true });
  });
  let hits: Awaited<ReturnType<typeof detached>> = [];
  for (let attempt = 0; attempt < 20 && !hits.length; attempt++) {
    hits = await detached([checkout], since);
    if (!hits.length) await new Promise(resolve => setTimeout(resolve, 100));
  }
  found.push(...hits.map(hit => hit.pid));
  assert.equal(hits.length, 1);
  assert.match(hits[0].command, /sleep 61/);
  assert.ok(hits[0].path === checkout || hits[0].path.startsWith(checkout + "/"));
  assert.notEqual(hits[0].pid, child.pid);
  assert.deepEqual(await detached([join(checkout, "elsewhere")], since), []);
  assert.deepEqual(await detached([checkout], Date.now() + 60_000), []);
});

test("a live process ID with another start time or boot identity is a different process", async t => {
  const child = spawn("sleep", ["63"], { stdio: "ignore" });
  t.after(() => child.kill());
  const pid = child.pid!;
  const recorded = await processIdentity(pid);
  assert.ok(recorded.started, "ps reports the start time");
  assert.ok(recorded.boot, "the host reports a boot identity");
  assert.equal(await running(pid), true);
  assert.equal(await running(pid, recorded), true);
  const parsed = Date.parse(recorded.started!);
  assert.ok(!Number.isNaN(parsed), "the fixed-locale start time parses");
  // Two parseable, different start times are a different process. Unparseable or differently formatted text is no proof of exit.
  assert.equal(await running(pid, { started: new Date(parsed - 5000).toString() }), false);
  assert.equal(await running(pid, { started: recorded.started + " earlier" }), true);
  assert.equal(await running(pid, recorded, async () => ({ started: "not a time" })), true);
  assert.equal(await running(pid, { started: "not a time" }, async () => recorded), true);
  assert.equal(await running(pid, { boot: recorded.boot + " earlier" }), false);
  assert.equal(await running(pid, { started: recorded.started, boot: recorded.boot }), true);
  // An identity the host cannot read keeps the process running.
  assert.equal(await running(pid, recorded, async () => ({})), true);
  assert.equal(await running(pid, recorded, async () => { throw new Error("ps unavailable"); }), true);
  assert.equal(await running(pid, { started: "x" }, async () => ({ boot: recorded.boot })), true);
  // A time zone or locale change does not change the identity of the same live process.
  const saved = { TZ: process.env.TZ, LC_ALL: process.env.LC_ALL };
  process.env.TZ = "America/New_York";
  process.env.LC_ALL = "de_DE.UTF-8";
  t.after(() => {
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  });
  assert.deepEqual(await processIdentity(pid), recorded);
  assert.equal(await running(pid, recorded), true);
  child.kill();
  await new Promise(resolve => child.once("exit", resolve));
  assert.equal(await running(pid, recorded), false);
});
