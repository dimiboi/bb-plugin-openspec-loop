import { syncStageName } from "./host-closeout.ts";
import type { SyncPlan, Workspace } from "./host-contract.ts";
import { syncGuard } from "./host-evidence.ts";
import { archiveName } from "./host-workspace.ts";
import { createEvidenceReader, type DeliveryEvidence } from "./evidence-reader.ts";

type FilePlan = Pick<SyncPlan, "inventory" | "updates" | "zone"> & Partial<Pick<SyncPlan, "destination">>;

// This program runs in the worker's terminal under its effective BB permissions.
export function syncFileProgram(workspace: Workspace, change: string, path: string, verified: DeliveryEvidence,
  plan: FilePlan, stageToken?: string) {
  const index = plan.updates.findIndex((update) => update.path === path);
  if (index === -1) throw new Error("The main-spec baseline is unavailable.");
  const guard = syncGuard(plan.inventory, plan.updates);
  const data = {
    workspace,
    verified: {
      version: verified.version, implementation: verified.implementation, plan: verified.plan,
      index: verified.index, mainSpecsIndex: verified.mainSpecsIndex,
    },
    guard,
    change,
    destination: plan.destination,
    zone: plan.zone,
    stageName: stageToken && syncStageName(stageToken),
    target: path,
    baseline: guard.files[index].baselineHash,
    mode: guard.files[index].mode,
    expected: plan.updates[index].expected,
    expectedHash: guard.files[index].expectedHash,
  };
  return "const update = " + JSON.stringify(data) + ";\nconst archiveName = " + archiveName.toString() +
    ";\nconst reader = (" + createEvidenceReader.toString() + ")(require);\n" + String.raw`
const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { dirname, isAbsolute, join, relative, resolve, sep } = require("node:path");
const { target, baseline, mode, expected, expectedHash } = update;
const root = join(update.workspace.planningRoot, "openspec", "specs");
const child = relative(root, target);
if (!child || child === ".." || child.startsWith(".." + sep) || isAbsolute(child) || target !== resolve(target)) {
  throw new Error("The main spec is outside the pinned specs directory.");
}

function lstat(path) {
  try { return fs.lstatSync(path, { bigint: true }); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function checkArchive() {
  const directory = join(dirname(update.workspace.changeDir), "archive");
  const destination = join(directory, archiveName(update.change, new Date(), update.zone));
  const info = lstat(directory);
  if (info && (!info.isDirectory() || fs.realpathSync(directory) !== directory)) {
    throw new Error("The OpenSpec archive directory changed.");
  }
  for (const path of new Set([destination, update.destination])) {
    if (path && lstat(path)) throw new Error("OpenSpec archive destination already exists at " + path);
  }
}

function checkParents() {
  if (fs.realpathSync(root) !== root) throw new Error("The pinned specs directory changed.");
  for (let path = dirname(target); path !== root; path = dirname(path)) {
    const info = lstat(path);
    if (info && (!info.isDirectory() || fs.realpathSync(path) !== path)) {
      throw new Error("A main-spec ancestor changed or is a symlink: " + path);
    }
  }
}

function sameFile(a, b) {
  return a && b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mode === b.mode &&
    a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs;
}

function matches({ hash, info }, recordedHash) {
  return hash === recordedHash && (!info || (Number(info.mode) & 0o7777) === mode);
}

function readCurrent() {
  checkParents();
  const info = lstat(target);
  if (!info) return { hash: null, info };
  if (!info.isFile()) throw new Error("Expected a regular main spec at " + target);
  const fd = fs.openSync(target, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const hash = createHash("sha256").update(fs.readFileSync(fd)).digest("hex");
    if (!sameFile(info, fs.fstatSync(fd, { bigint: true }))) throw new Error("Main spec changed while reading " + target);
    return { hash, info };
  } finally {
    fs.closeSync(fd);
  }
}

async function checkInputs(ownStage) {
  reader.assertDelivery(update.verified, (await reader.readDelivery(update.workspace)).evidence);
  await reader.checkSyncInventory(update.workspace, update.guard, ownStage);
}

async function apply() {
  await checkInputs();
  checkArchive();
  const initial = readCurrent();
  if (matches(initial, expectedHash)) return "Already synchronized: " + target;
  const changed = () => new Error("Main spec differs from its recorded baseline and expected Sync result: " + target);
  if (!matches(initial, baseline)) throw changed();

  let staged, stageInfo;
  try {
    if (expected !== null) {
      if (!update.stageName) throw new Error("No staging file was reserved for this Sync update.");
      fs.mkdirSync(dirname(target), { recursive: true });
      checkParents();
      staged = join(dirname(target), update.stageName);
      const fd = fs.openSync(staged, "wx", baseline === null ? mode : 0o600);
      try {
        stageInfo = fs.fstatSync(fd, { bigint: true });
        fs.writeFileSync(fd, expected);
        if (baseline !== null) fs.fchmodSync(fd, mode);
        stageInfo = fs.fstatSync(fd, { bigint: true });
        if ((Number(stageInfo.mode) & 0o7777) !== mode) {
          throw new Error("The Sync staging file differs from its recorded Sync file mode: " + target);
        }
      } finally {
        fs.closeSync(fd);
      }
    }
    if (stageInfo && !sameFile(stageInfo, lstat(staged))) throw new Error("The Sync staging file changed before replacement.");
    await checkInputs(staged);
    const current = readCurrent();
    if (matches(current, expectedHash)) return "Already synchronized: " + target;
    if (!matches(current, baseline) || (current.info && !sameFile(initial.info, current.info))) throw changed();
    checkArchive();
    if (current.info && !sameFile(current.info, lstat(target))) throw changed();
    if (expected === null) fs.unlinkSync(target);
    else {
      if (!sameFile(stageInfo, lstat(staged))) throw new Error("The Sync staging file changed before replacement.");
      if (current.info === null) fs.linkSync(staged, target);
      else fs.renameSync(staged, target);
    }
    return "Synchronized: " + target;
  } finally {
    const leftover = stageInfo && lstat(staged);
    if (leftover && stageInfo.dev === leftover.dev && stageInfo.ino === leftover.ino) fs.rmSync(staged, { force: true });
  }
}

apply().then(console.log, (error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
`;
}

export function syncFileCommand(workspace: Workspace, change: string, path: string, verified: DeliveryEvidence,
  plan: FilePlan, stageToken?: string) {
  return workerNodeCommand(workspace, syncFileProgram(workspace, change, path, verified, plan, stageToken));
}

export function workerNodeCommand(workspace: Workspace, program: string) {
  return /^(?:[A-Za-z]:[\\/]|\\\\)/.test(workspace.planningRoot)
    ? "@'\n" + program + "'@ | node"
    : "node <<'OPEN_SPEC_LOOP_SYNC'\n" + program + "OPEN_SPEC_LOOP_SYNC";
}
