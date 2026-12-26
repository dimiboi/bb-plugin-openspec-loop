import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { readdir, readFile, readlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { detached, linuxProcessPaths, processIdentity, running } from "../src/host-detached.ts";

test("finds a disowned process in the checkout and ignores one that still has its parent", async t => {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), "detached-")));
  const since = Date.now() - 2000;
  const child = spawn("sleep", ["62"], { cwd: checkout, stdio: "ignore" });
  const childExited = once(child, "exit");
  let orphan: number | undefined;
  t.after(async () => {
    child.kill();
    if (orphan) {
      try { process.kill(orphan); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
    await childExited;
    rmSync(checkout, { recursive: true, force: true });
  });
  // Capture the PID from the shell so cleanup also works when the scan fails.
  const { stdout } = await promisify(execFile)(
    "sh", ["-c", 'sleep 61 </dev/null >/dev/null 2>&1 & printf "%s\\n" "$!"'], { cwd: checkout, timeout: 5000 },
  );
  orphan = Number(stdout.trim());
  assert.ok(Number.isSafeInteger(orphan) && orphan > 1);
  let hits: Awaited<ReturnType<typeof detached>> = [];
  for (let attempt = 0; attempt < 20 && !hits.length; attempt++) {
    hits = await detached([checkout], since);
    if (!hits.length) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal(hits.length, 1);
  assert.equal(hits[0].pid, orphan);
  assert.match(hits[0].command, /sleep 61/);
  assert.ok(hits[0].path === checkout || hits[0].path.startsWith(checkout + "/"));
  assert.notEqual(hits[0].pid, child.pid);
  assert.deepEqual(await detached([join(checkout, "elsewhere")], since), []);
  assert.deepEqual(await detached([checkout], Date.now() + 60_000), []);
});

test("a live process ID with another start time or boot identity is a different process", async t => {
  const child = spawn("sleep", ["63"], { stdio: "ignore" });
  const exited = once(child, "exit");
  t.after(async () => {
    child.kill();
    await exited;
  });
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
  await exited;
  assert.equal(await running(pid, recorded), false);
});

const fixturePid = 123456;
const fixtureProc = "/proc/" + fixturePid;
const probeError = (code: string) => Object.assign(new Error("private fixture data"), { code });
const fixtureProbe = {
  readlink: async (path: string) => path === fixtureProc + "/cwd" ? "/fixture/outside" : "/fixture/checkout/open",
  readdir: async () => ["3"],
  readFile: async (path: string) => path === "/proc/self/status" ? `NStgid:\t${process.pid}\n` : "FDSize:\t64\n",
  running: async () => { throw new Error("unexpected liveness check"); },
};

test("Linux scan blocks denied and unexpected procfs reads with bounded diagnostics", async () => {
  for (const [failure, operation, code, suffix] of [
    [fixtureProc + "/cwd", "cwd", "EACCES", ""],
    [fixtureProc + "/fd", "fd-list", "EPERM", ""],
    [fixtureProc + "/fd/3", "fd-link", "EACCES", " fd=3"],
    [fixtureProc + "/fd/3", "fd-link", "EIO", " fd=3"],
    [fixtureProc + "/fd/3", "fd-link", "unexpected error text", " fd=3"],
    [fixtureProc + "/status", "fd-table", "EACCES", ""],
  ]) {
    await assert.rejects(linuxProcessPaths(fixturePid, {
      ...fixtureProbe,
      readlink: async path => {
        if (path === failure) throw probeError(code);
        return fixtureProbe.readlink(path);
      },
      readdir: async path => {
        if (path === failure) throw probeError(code);
        return failure.endsWith("/status") ? [] : ["3"];
      },
      readFile: async path => {
        if (path === failure) throw probeError(code);
        return fixtureProbe.readFile(path);
      },
    }), {
      message: `Linux process coverage incomplete: pid=${fixturePid} operation=${operation} code=${
        code === "unexpected error text" ? "unknown" : code
      }${suffix}`,
    });
  }
});

test("Linux scan requires proof of exit for process-wide absence", async () => {
  for (const operation of ["cwd", "fd-list", "fd-table"]) {
    const code = operation === "fd-table" ? "ESRCH" : "ENOENT";
    let present = true;
    let signals = 0;
    const probe = {
      ...fixtureProbe,
      readlink: async (path: string) => {
        if (operation === "cwd") throw probeError(code);
        return fixtureProbe.readlink(path);
      },
      readdir: async () => {
        if (operation === "fd-list") throw probeError(code);
        return [];
      },
      readFile: async (path: string) => {
        if (path === fixtureProc + "/status") throw probeError(code);
        return fixtureProbe.readFile(path);
      },
      running: async () => { signals++; return present; },
    };
    // Signal zero still reports an unreaped zombie as present.
    await assert.rejects(linuxProcessPaths(fixturePid, probe), {
      message: `Linux process coverage incomplete: pid=${fixturePid} operation=${operation} code=${code}`,
    });
    assert.equal(signals, 1);
    present = false;
    assert.deepEqual(await linuxProcessPaths(fixturePid, probe), []);
    assert.equal(signals, 2);
  }
});

test("Linux scan rejects uncertain signal evidence and NStgid collisions", async () => {
  const missingCwd = { ...fixtureProbe, readlink: async () => { throw probeError("ENOENT"); } };
  const blocker = { message: `Linux process coverage incomplete: pid=${fixturePid} operation=cwd code=ENOENT` };
  await assert.rejects(linuxProcessPaths(fixturePid, {
    ...missingCwd, running: async () => { throw probeError("EPERM"); },
  }), blocker);
  await assert.rejects(linuxProcessPaths(fixturePid, {
    ...missingCwd, readFile: async () => { throw probeError("EACCES"); },
  }), blocker);
  for (const status of [`NStgid:\t${process.pid}\t${process.pid}\n`, "Name:\tfixture\n"]) {
    let signalled = false;
    await assert.rejects(linuxProcessPaths(fixturePid, {
      ...missingCwd,
      readFile: async () => status,
      running: async () => { signalled = true; return false; },
    }), blocker);
    assert.equal(signalled, false);
  }
});

test("Linux scan keeps coverage blocked when the descriptor table disappears after cwd is read", async () => {
  for (const descriptors of [[], ["3"]]) {
    let tableReads = 0;
    await assert.rejects(linuxProcessPaths(fixturePid, {
      ...fixtureProbe,
      readdir: async () => descriptors,
      readlink: async path => {
        if (path !== fixtureProc + "/cwd") throw probeError("ENOENT");
        return "/fixture/outside";
      },
      readFile: async () => { tableReads++; return "State:\tZ (zombie)\nFDSize:\t0\nThreads:\t2\n"; },
    }), { message: `Linux process coverage incomplete: pid=${fixturePid} operation=fd-table code=unknown` });
    assert.equal(tableReads, 1);
  }
  assert.deepEqual(await linuxProcessPaths(fixturePid, {
    ...fixtureProbe, readdir: async () => [],
  }), ["/fixture/outside"]);
});

test("Linux scan keeps the other file when a listed descriptor closes", {
  skip: process.platform !== "linux",
}, async () => {
  const checkout = realpathSync(mkdtempSync(join(tmpdir(), "detached-fd-")));
  const file = join(checkout, "open");
  writeFileSync(file, "");
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { closeSync, openSync, readFileSync } from "node:fs";
    const path = process.argv[1];
    const closed = openSync(path, "r");
    const kept = openSync(path, "r");
    const status = readFileSync("/proc/self/status", "utf8");
    const pid = Number(/^NStgid:\\s+(\\d+)/m.exec(status)[1]);
    process.on("message", () => { closeSync(closed); process.send("closed"); });
    process.send({ pid, closed, kept });
  `, file], { stdio: ["ignore", "ignore", "inherit", "ipc"], timeout: 5000 });
  const exited = once(child, "exit");
  const receive = () => Promise.race([
    once(child, "message").then(([message]) => message),
    exited.then(() => { throw new Error("Fixture exited before acknowledging the descriptor operation"); }),
  ]);
  try {
    const { pid, closed, kept } = await receive();
    const proc = "/proc/" + pid;
    assert.equal(await readlink(proc + "/fd/" + kept), file);
    const paths = await linuxProcessPaths(pid, {
      running, readFile, readlink,
      readdir: async path => {
        const descriptors = await readdir(path);
        assert.ok(descriptors.includes(String(closed)));
        const acknowledged = receive();
        child.send("close");
        assert.equal(await acknowledged, "closed");
        await assert.rejects(readlink(path + "/" + closed), { code: "ENOENT" });
        return descriptors;
      },
    });
    assert.equal(paths.filter(path => path === file).length, 1);
  } finally {
    child.kill();
    try { await exited; } finally { rmSync(checkout, { recursive: true, force: true }); }
  }
});
