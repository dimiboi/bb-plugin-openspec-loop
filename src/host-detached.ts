import { execFile } from "node:child_process";
import { readdir, readFile, readlink } from "node:fs/promises";
import { constants } from "node:os";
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

type LinuxProbe = {
  readdir(path: string): Promise<string[]>;
  readFile(path: string, encoding: "utf8"): Promise<string>;
  readlink(path: string): Promise<string>;
  running(pid: number): Promise<boolean>;
};
const linuxProbe: LinuxProbe = { readdir, readFile, readlink, running };
type ProcOperation = "cwd" | "fd-list" | "fd-link" | "fd-table";

function errno(error: unknown) {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === "string" && Object.hasOwn(constants.errno, code) ? code : "unknown";
}

async function linuxPidGone(pid: number, probe: LinuxProbe) {
  try {
    const status = await probe.readFile("/proc/self/status", "utf8");
    // Signal PIDs can differ from procfs PIDs when procfs belongs to an outer namespace.
    const namespacePid = /^NStgid:[ \t]+([1-9]\d*)[ \t]*$/m.exec(status)?.[1];
    return namespacePid === String(process.pid) && !await probe.running(pid);
  } catch {
    return false;
  }
}

export async function linuxProcessPaths(pid: number, probe = linuxProbe): Promise<string[]> {
  const proc = "/proc/" + pid;
  let operation: ProcOperation = "cwd";
  let fd: string | undefined;
  const incomplete = (code: string) => new Error(
    `Linux process coverage incomplete: pid=${pid} operation=${operation} code=${code}` +
    (operation === "fd-link" && fd !== undefined ? ` fd=${fd}` : ""),
  );
  try {
    const found = [await probe.readlink(proc + "/cwd")];
    operation = "fd-list";
    const descriptors = await probe.readdir(proc + "/fd");
    let checkTable = descriptors.length === 0;
    operation = "fd-link";
    for (fd of descriptors) {
      try {
        found.push(await probe.readlink(proc + "/fd/" + fd));
      } catch (error) {
        if (errno(error) !== "ENOENT") throw error;
        checkTable = true;
      }
    }
    if (!checkTable) return found;
    // An exited thread-group leader can leave a live group with no visible descriptor table.
    operation = "fd-table";
    const status = await probe.readFile(proc + "/status", "utf8");
    if (/^FDSize:[ \t]+[1-9]\d*[ \t]*$/m.test(status)) return found;
  } catch (error) {
    const code = errno(error);
    if ((code === "ENOENT" || code === "ESRCH") && await linuxPidGone(pid, probe)) return [];
    throw incomplete(code);
  }
  throw incomplete("unknown");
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
    for (const { pid } of candidates) paths.set(pid, await linuxProcessPaths(pid));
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
