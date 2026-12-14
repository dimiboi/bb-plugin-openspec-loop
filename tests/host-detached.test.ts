import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { detached } from "../src/host-detached.ts";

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
