import { execFile } from "node:child_process";
import { readdir, readFile, readlink } from "node:fs/promises";
import { promisify } from "node:util";

const run = promisify(execFile);
export interface Detached { pid: number; command: string; path: string }

// Parents that adopt orphans besides init. One place so more can be added.
const adopters = [/^(?:\S*\/)?systemd --user\b/];
const inside = (path: string, roots: string[]) =>
  roots.find(root => path === root || path.startsWith(root.endsWith("/") ? root : root + "/"));

async function exec(file: string, args: string[], env?: NodeJS.ProcessEnv) {
  try {
    return (await run(file, args, { timeout: 30_000, maxBuffer: 32 * 1024 * 1024, ...(env && { env }) })).stdout;
  } catch (error) {
    // lsof exits 1 when a listed process exited or nothing matched. That is a result, not a failure.
    const e = error as { code?: unknown; stdout?: string };
    if (file === "lsof" && e.code === 1 && typeof e.stdout === "string") return e.stdout;
    throw new Error(file + " failed: " + error);
  }
}

// Orphaned processes that started at or after `since` and work under one of `roots`.
// Throws when the scan cannot complete, so a caller never mistakes a blind scan for an empty one.
export async function detached(roots: string[], since: number): Promise<Detached[]> {
  const listing = await exec("ps", ["-axo", "pid=,ppid=,lstart=,command="]);
  const rows = listing.split("\n").flatMap(line => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\w{3} \w{3}\s+\d+ [\d:]{8} \d{4})\s+(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), started: Date.parse(m[3]), command: m[4] }] : [];
  });
  if (!rows.length) throw new Error("ps returned no processes");
  const commands = new Map(rows.map(row => [row.pid, row.command]));
  // lstart has one-second resolution.
  const floor = Math.floor(since / 1000) * 1000;
  const candidates = rows.filter(row => row.pid !== process.pid && row.started >= floor &&
    (row.ppid === 1 || adopters.some(a => a.test(commands.get(row.ppid) ?? ""))));
  if (!candidates.length) return [];
  const paths = new Map<number, string[]>();
  if (process.platform === "linux") {
    for (const { pid } of candidates) {
      const found: string[] = [];
      try {
        found.push(await readlink("/proc/" + pid + "/cwd"));
        for (const fd of await readdir("/proc/" + pid + "/fd")) found.push(await readlink("/proc/" + pid + "/fd/" + fd).catch(() => ""));
      } catch (error) {
        // The process may have exited during the scan. Anything else is a coverage failure.
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw new Error("Cannot read /proc/" + pid + ": " + error);
      }
      paths.set(pid, found);
    }
  } else {
    let pid = 0;
    for (const line of (await exec("lsof", ["-a", "-p", candidates.map(c => c.pid).join(","), "-Fpn"])).split("\n")) {
      if (line.startsWith("p")) paths.set(pid = Number(line.slice(1)), []);
      else if (line.startsWith("n") && pid) paths.get(pid)!.push(line.slice(1));
    }
  }
  return candidates.flatMap(({ pid, command }) => {
    for (const path of paths.get(pid) ?? []) {
      const root = inside(path, roots);
      if (root) return [{ pid, command, path }];
    }
    return [];
  });
}

export interface ProcessIdentity { started?: string; boot?: string }

// What distinguishes this process from a later one that reuses its ID. A field the host cannot read is left out.
export async function processIdentity(pid: number): Promise<ProcessIdentity> {
  // Fixed zone and locale so the same process and boot read identically after a time zone or locale change.
  const env = { ...process.env, TZ: "UTC", LC_ALL: "C" };
  const read = async (file: string, args: string[]) => (await exec(file, args, env).catch(() => "")).trim() || undefined;
  const boot = process.platform === "linux"
    ? (await readFile("/proc/sys/kernel/random/boot_id", "utf8").catch(() => "")).trim() || undefined
    : process.platform === "darwin" ? (await read("sysctl", ["-n", "kern.boottime"]))?.match(/sec = (\d+)/)?.[1] : undefined;
  const started = await read("ps", ["-o", "lstart=", "-p", String(pid)]);
  return { ...(started && { started }), ...(boot && { boot }) };
}

// Whether the process is still the one recorded. A different start time or boot identity for the same ID is
// a different process. A missing or unreadable identity fails closed as still running.
export async function running(pid: number, expected?: ProcessIdentity, read = processIdentity) {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw e;
  }
  if (!expected?.started && !expected?.boot) return true;
  const now = await read(pid).catch((): ProcessIdentity => ({}));
  // A start time is evidence of exit only when both values parse and differ; unparseable text never proves exit.
  const [was, is] = [expected.started, now.started].map(v => v ? Date.parse(v) : NaN);
  return !((!Number.isNaN(was) && !Number.isNaN(is) && was !== is) ||
    (expected.boot && now.boot && expected.boot !== now.boot));
}
