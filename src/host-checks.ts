import { spawn } from "node:child_process";
import type { CheckRun, CheckSpec, Workspace } from "./host-contract.ts";
import { snapshot } from "./host-evidence.ts";

const tailLimit = 16 * 1024;

export interface Deps {
  // The workspace fingerprint.
  fingerprint: (workspace: Workspace) => Promise<string>;
  kill: (pid: number, signal: NodeJS.Signals | 0) => void;
  // How long a group gets after SIGTERM, and how long to wait for a group to disappear.
  graceMs: number;
  settleMs: number;
}
const real: Deps = {
  fingerprint: async workspace => (await snapshot(workspace)).full,
  kill: (pid, signal) => { process.kill(pid, signal); },
  graceMs: 2000,
  settleMs: 5000,
};

type Progress =
  | { state: "running"; runs: CheckRun[]; current: string | null }
  | { state: "finished"; runs: CheckRun[] }
  | { state: "mismatch"; observed: string }
  | { state: "error"; error: string };

interface Job {
  handoff: string;
  fingerprint: string;
  runs: CheckRun[];
  current: string | null;
  // Process group leaders of the check that is running.
  groups: Set<number>;
  stopped: boolean;
  end?: Exclude<Progress, { state: "running" }>;
  done: Promise<void>;
}
const jobs = new Map<string, Job>();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Only a group that is already gone is acceptable. Anything else means a process may survive.
function signalGroup(deps: Deps, pid: number, signal: NodeJS.Signals | 0) {
  try {
    deps.kill(-pid, signal);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

// macOS answers EPERM for a group that only holds zombies awaiting their parent, so that means "not gone yet".
function present(deps: Deps, pid: number) {
  try {
    return signalGroup(deps, pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return true;
    throw error;
  }
}

async function destroyGroup(deps: Deps, pid: number) {
  if (!signalGroup(deps, pid, "SIGKILL")) return;
  for (const deadline = Date.now() + deps.settleMs; present(deps, pid); ) {
    if (Date.now() > deadline) throw new Error("Process group " + pid + " did not exit after SIGKILL.");
    await sleep(20);
  }
}

async function execute(job: Job, spec: CheckSpec, workspace: Workspace, deps: Deps, before: string): Promise<CheckRun> {
  const started = Date.now();
  const child = spawn("/bin/sh", ["-c", spec.command], {
    cwd: workspace.checkout,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const pid = child.pid;
  if (!pid) throw new Error("Could not start check " + spec.id);
  job.groups.add(pid);
  let tail = Buffer.alloc(0);
  const collect = (chunk: Buffer) => { tail = Buffer.concat([tail, chunk]).subarray(-tailLimit); };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  let timedOut = false;
  let timer: NodeJS.Timeout | undefined;
  let escalate: NodeJS.Timeout | undefined;
  let failure: unknown;
  const guard = (fn: () => void) => { try { fn(); } catch (error) { failure ??= error; } };
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => resolve({ code, signal }));
  });
  const closed = new Promise<void>(resolve => child.once("close", () => resolve()));
  timer = setTimeout(() => {
    timedOut = true;
    guard(() => { signalGroup(deps, pid, "SIGTERM"); });
    escalate = setTimeout(() => guard(() => { signalGroup(deps, pid, "SIGKILL"); }), deps.graceMs);
  }, spec.timeoutMs);
  try {
    const { code, signal } = await exited;
    // Nothing the check started may outlive it.
    await destroyGroup(deps, pid);
    await Promise.race([closed, sleep(1000)]);
    if (failure) throw failure;
    const after = await deps.fingerprint(workspace);
    return {
      id: spec.id,
      command: spec.command,
      exitCode: code,
      ...(signal && { signal }),
      timedOut,
      durationMs: Date.now() - started,
      outputTail: tail.toString("utf8"),
      before,
      after,
    };
  } finally {
    clearTimeout(timer);
    clearTimeout(escalate);
    job.groups.delete(pid);
    child.stdout.destroy();
    child.stderr.destroy();
  }
}

async function work(job: Job, input: RunInput, deps: Deps) {
  try {
    for (const [index, spec] of input.checks.entries()) {
      if (job.stopped) return;
      const before = await deps.fingerprint(input.workspace);
      if (index === 0 && before !== input.fingerprint) {
        job.end = { state: "mismatch", observed: before };
        return;
      }
      job.current = spec.id;
      const run = await execute(job, spec, input.workspace, deps, before);
      job.runs.push(run);
    }
    job.current = null;
    job.end = { state: "finished", runs: job.runs };
  } catch (error) {
    job.end = { state: "error", error: error instanceof Error ? error.message : String(error) };
  }
}

export interface RunInput {
  workspace: Workspace;
  handoff: string;
  attempt: string;
  fingerprint: string;
  checks: CheckSpec[];
}

// Start-or-poll. The first call for a handoff and attempt starts a background job on the fingerprint it asked for, and later
// calls report its progress. A call with another fingerprint never starts a second job while one runs.
export function runChecks(input: RunInput, deps: Deps = real): Progress {
  const key = JSON.stringify([input.handoff, input.attempt]);
  let job = jobs.get(key);
  if (job && job.fingerprint !== input.fingerprint) {
    // The candidate moved under a running job, as when a check writes to the checkout: keep reporting that job, and never start
    // a second one. Its own before and after fingerprints decide whether a run passed.
    if (!job.end) return { state: "running", runs: [...job.runs], current: job.current };
    // A finished job whose last run left exactly the observed candidate shows the check changed the checkout.
    if (job.end.state === "finished" && job.end.runs.at(-1)?.after === input.fingerprint) return job.end;
    jobs.delete(key);
    job = undefined;
  }
  if (!job) {
    const created: Job = { handoff: input.handoff, fingerprint: input.fingerprint, runs: [], current: null, groups: new Set(), stopped: false, done: Promise.resolve() };
    created.done = work(created, input, deps);
    jobs.set(key, created);
    job = created;
  }
  return job.end ?? { state: "running", runs: [...job.runs], current: job.current };
}

// Kills every group the handoff's jobs run and waits until they are gone.
export async function stopChecks(handoff: string, deps: Deps = real) {
  const mine = [...jobs].filter(([, job]) => job.handoff === handoff);
  for (const [, job] of mine) {
    job.stopped = true;
    for (const pid of job.groups) await destroyGroup(deps, pid);
  }
  for (const [key, job] of mine) {
    await job.done;
    jobs.delete(key);
  }
  return true as const;
}
