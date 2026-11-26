import { archiveIdentity } from "./archive-host.ts";
import { createEvidenceReader, type DeliveryEvidence } from "./evidence-reader.ts";
import type { ArchiveBinding, ArchiveSetup, SyncPlan, Workspace } from "./host-contract.ts";
import { syncGuard } from "./host-evidence.ts";
import { archiveName } from "./host-workspace.ts";
import { workerNodeCommand } from "./sync-write.ts";

type Launch = { binding: ArchiveBinding; verified: DeliveryEvidence; mainSpecs: string; plan: Pick<SyncPlan, "inventory" | "updates">; sourceIdentity?: string | null };

function program(workspace: Workspace, change: string, zone: string, setup: ArchiveSetup | undefined, action: string, launch?: Launch) {
  const payload = JSON.stringify({ workspace, change, zone, setup, launch: launch && {
    binding: launch.binding, mainSpecs: launch.mainSpecs, verified: launch.verified, sourceIdentity: launch.sourceIdentity,
    guard: syncGuard(launch.plan.inventory, launch.plan.updates),
  } });
  return workerNodeCommand(workspace, `const input = ${payload};\nconst archiveName = ${archiveName.toString()};\n` + String.raw`
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const { dirname, join } = require("node:path");
const { workspace, change, zone, setup } = input;
const scoped = workspace.store ? ["--store", workspace.store] : [];
const registry = setup && join(setup.scratch, "openspec", "stores", "registry.yaml");
// JSON is valid YAML. Only the selected store's local mapping is needed for Archive.
const registryContents = JSON.stringify({ version: 1, stores: {
  [workspace.store]: { backend: { type: "git", local_path: workspace.planningRoot } },
} });
const env = { ...process.env, TZ: zone, OPENSPEC_TELEMETRY: "0", DO_NOT_TRACK: "1", NO_COLOR: "1" };
const privateEnv = workspace.store && setup ? { ...env, XDG_DATA_HOME: setup.scratch } : env;
let attemptingArchive = false;

function lstat(path) {
  try { return fs.lstatSync(path); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function canonicalDirectory(path) {
  return lstat(path)?.isDirectory() && fs.realpathSync(path) === path;
}

function openSpec(args, environment, capture = false) {
  // Windows npm installs an openspec.cmd entrypoint. Only validated identifiers reach that shell.
  if ([change, workspace.store].some((value) => value !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value))) {
    throw new Error("Invalid Archive change or store identifier.");
  }
  const result = spawnSync("openspec", [...args, ...scoped], { cwd: workspace.checkout, env: environment,
    shell: process.platform === "win32", encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
  if (result.error) throw result.error;
  return result;
}

function checkRoot(environment) {
  const result = openSpec(["list", "--json"], environment, true);
  if (result.status !== 0) throw new Error("OpenSpec root check failed. " + (result.stdout || result.stderr || "").slice(0, 2000));
  const listing = JSON.parse(result.stdout);
  if (!canonicalDirectory(workspace.checkout) || !canonicalDirectory(workspace.planningRoot) ||
      !canonicalDirectory(workspace.changeDir) || !listing.root || listing.root.source === "implicit" ||
      fs.realpathSync(listing.root.path) !== workspace.planningRoot || listing.root.store_id !== workspace.store ||
      !listing.changes?.some(({ name }) => name === change) || workspace.changeDir !== join(workspace.planningRoot, "openspec", "changes", change)) {
    throw new Error("OpenSpec no longer resolves the pinned checkout, planning root and active change.");
  }
}

function checkRegistry() {
  if (workspace.store && (!lstat(registry)?.isFile() || fs.realpathSync(registry) !== registry ||
      fs.readFileSync(registry, "utf8") !== registryContents)) {
    throw new Error("The private OpenSpec store registration changed.");
  }
}

async function run() {
  const expectedZone = new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  process.env.TZ = zone;
  if (new Intl.DateTimeFormat().resolvedOptions().timeZone !== expectedZone) {
    throw new Error("The worker could not apply the pinned Archive time zone.");
  }
` + action + String.raw`
}

run().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (input.launch && !attemptingArchive) console.log(JSON.stringify({ archiveLauncher: setup.grantId, status: "pre_spawn_refused", message }));
  else console.error(message);
  process.exitCode = 1;
});
`);
}

export function archiveSetupCommand(workspace: Workspace, change: string, zone: string, setup: ArchiveSetup) {
  return program(workspace, change, zone, setup, String.raw`
  if (!canonicalDirectory(dirname(setup.scratch))) throw new Error("The Archive scratch parent changed.");
  checkRoot(env);
  fs.mkdirSync(setup.scratch, { mode: 0o700 });
  if (workspace.store) {
    fs.mkdirSync(dirname(registry), { mode: 0o700, recursive: true });
    fs.writeFileSync(registry, registryContents, { mode: 0o600, flag: "wx" });
    checkRegistry();
  }
  checkRoot(privateEnv);
  fs.writeFileSync(join(setup.scratch, "permit.json"), JSON.stringify({ grantId: setup.grantId, value: randomUUID() }), { mode: 0o600, flag: "wx" });
  console.log("Archive setup completed.");
`);
}

export function archiveCommand(workspace: Workspace, change: string, zone: string, setup?: ArchiveSetup, launch?: Launch) {
  const claim = launch ? `const identity = ${archiveIdentity.toString()};\nconst reader = (${createEvidenceReader.toString()})(require);\n` + String.raw`
  const { binding, verified, mainSpecs, guard } = input.launch;
  const permit = join(setup.scratch, "permit.json");
  const marker = join(setup.scratch, "started.json");

  function checkPermit(path) {
    if (!canonicalDirectory(setup.scratch) || identity(fs.lstatSync(setup.scratch, { bigint: true })) !== binding.directory) {
      throw new Error("The Archive scratch directory no longer matches the claim.");
    }
    const file = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const info = fs.fstatSync(file, { bigint: true });
      const matches = (stat) => stat.isFile() && stat.nlink === 1n && identity(stat) === binding.permit &&
        stat.size === info.size && stat.mtimeNs === info.mtimeNs && stat.ctimeNs === info.ctimeNs;
      if (info.size > 256n || !matches(info)) throw new Error("The Archive permit no longer matches the claim.");
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      if (value.grantId !== setup.grantId || value.value !== binding.value || !matches(fs.fstatSync(file, { bigint: true })) ||
          !matches(fs.lstatSync(path, { bigint: true }))) {
        throw new Error("The Archive permit no longer matches the claim.");
      }
    } finally {
      fs.closeSync(file);
    }
  }

  if (lstat(marker)) throw new Error("This Archive permit has already been used.");
  checkPermit(permit);
  fs.renameSync(permit, marker);
  checkPermit(marker);
` : "";
  return program(workspace, change, zone, setup, claim + String.raw`
  if (setup) {
    if (!canonicalDirectory(setup.scratch)) throw new Error("The Archive scratch directory changed.");
    checkRegistry();
    checkRoot(privateEnv);
    checkRegistry();
  }
` + (launch ? String.raw`
  reader.assertDelivery(verified, (await reader.readDelivery(workspace)).evidence);
  const specs = await reader.readTree(join(workspace.planningRoot, "openspec", "specs"));
  if (reader.digest(JSON.stringify(specs)) !== mainSpecs || (await reader.checkSyncInventory(workspace, guard)).length) {
    throw new Error("The original post-Sync main specs changed before Archive.");
  }
  checkRegistry();
` : "") + String.raw`
  const directory = join(dirname(workspace.changeDir), "archive");
  const destination = join(directory, archiveName(change, new Date(), zone));
  const info = lstat(directory);
  if (info && (!info.isDirectory() || fs.realpathSync(directory) !== directory)) {
    throw new Error("The OpenSpec archive directory changed.");
  }
  if (lstat(destination)) throw new Error("OpenSpec archive destination already exists at " + destination);
` + (launch ? String.raw`
  checkPermit(marker);
  if (!canonicalDirectory(workspace.changeDir) || (input.launch.sourceIdentity &&
      identity(fs.lstatSync(workspace.changeDir, { bigint: true })) !== input.launch.sourceIdentity)) {
    throw new Error("The active Archive source changed after claim.");
  }
` : "") + String.raw`
  attemptingArchive = true;
  const result = openSpec(["archive", change, "--skip-specs", "--json"], privateEnv);
  process.exitCode = result.status ?? 1;
`, launch);
}
