import { constants, promises as fs, type BigIntStats } from "node:fs";
import { lstat, mkdtemp, open, readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import type { ArchiveBinding, ArchiveSetup, ArchiveSource, Workspace } from "./host-contract.ts";
import { archiveName, exists, inside, workspaceEvidence } from "./host-workspace.ts";

export async function prepareArchiveSetup(workspace: Workspace, grantId: string): Promise<ArchiveSetup> {
  const scratch = join(await realpath(tmpdir()), `bb-openspec-archive-${grantId}`);
  if ([workspace.checkout, workspace.planningRoot].some((root) => inside(root, scratch))) {
    throw new Error("Archive scratch must be outside the implementation and planning trees.");
  }
  return { scratch, grantId };
}

export function archiveIdentity(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.birthtimeNs].map(String).join(":");
}

async function scratchDirectory(workspace: Workspace, setup: ArchiveSetup) {
  const { scratch } = await prepareArchiveSetup(workspace, setup.grantId);
  if (scratch !== setup.scratch || await realpath(scratch) !== scratch) throw new Error("The Archive scratch directory changed.");
  const directory = await lstat(scratch, { bigint: true });
  if (!directory.isDirectory()) throw new Error("Archive scratch must be an ordinary directory.");
  return directory;
}

async function readBinding(scratch: string, directory: BigIntStats, path: string, grantId: string): Promise<ArchiveBinding> {
  const info = await lstat(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || info.size > 256n) throw new Error("The Archive permit is not a private regular file.");
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const same = (stat: BigIntStats) => archiveIdentity(stat) === archiveIdentity(info) && stat.isFile() &&
      stat.nlink === info.nlink && stat.size === info.size && stat.mtimeNs === info.mtimeNs && stat.ctimeNs === info.ctimeNs;
    if (!same(await file.stat({ bigint: true }))) throw new Error("The Archive permit changed while opening it.");
    const raw = await file.readFile("utf8");
    const permit = z.object({ grantId: z.uuid(), value: z.uuid() }).parse(JSON.parse(raw));
    if (permit.grantId !== grantId || !same(await file.stat({ bigint: true })) || !same(await lstat(path, { bigint: true })) ||
        archiveIdentity(await lstat(scratch, { bigint: true })) !== archiveIdentity(directory)) {
      throw new Error("The Archive permit changed during claim.");
    }
    return { directory: archiveIdentity(directory), permit: archiveIdentity(info), value: permit.value };
  } finally {
    await file.close();
  }
}

export async function readArchiveBinding(workspace: Workspace, setup: ArchiveSetup) {
  const directory = await scratchDirectory(workspace, setup);
  return readBinding(setup.scratch, directory, join(setup.scratch, "permit.json"), setup.grantId);
}

export async function retireArchivePermit(workspace: Workspace, setup: ArchiveSetup, binding: ArchiveBinding) {
  const absent = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
  const directory = await scratchDirectory(workspace, setup).catch((error) => {
    if (!absent(error)) throw error;
    return null;
  });
  if (!directory) return "retired";
  if (archiveIdentity(directory) !== binding.directory) throw new Error("Cannot retire an Archive permit in replacement scratch.");
  const permit = join(setup.scratch, "permit.json");
  const marker = join(setup.scratch, "started.json");
  async function matches(path: string) {
    const value = await readBinding(setup.scratch, directory!, path, setup.grantId).catch((error) => {
      if (!absent(error)) throw error;
      return null;
    });
    if (value && (value.permit !== binding.permit || value.value !== binding.value)) {
      throw new Error(`Cannot retire a replacement Archive permit or start marker at ${path}.`);
    }
    return !!value;
  }
  const prefix = "retired-";
  let captured = false;
  let staged = false;
  for (const name of await readdir(setup.scratch)) {
    if (!name.startsWith(prefix)) continue;
    staged = true;
    const staging = join(setup.scratch, name);
    if (await realpath(staging) !== staging) throw new Error("The Archive permit retirement directory changed.");
    if (await matches(join(staging, "permit.json"))) captured = true;
  }
  const present = await matches(permit);
  if (present) {
    if (captured) throw new Error("The Archive permit is still present after retirement.");
    const staging = await mkdtemp(join(setup.scratch, prefix));
    staged = true;
    const moved = join(staging, "permit.json");
    // Verify the file that rename captured and keep it as the retirement record.
    const renamed = await fs.rename(permit, moved).then(() => true, (error) => { if (!absent(error)) throw error; return false; });
    if (renamed && !await matches(moved)) throw new Error("The captured Archive permit could not be confirmed.");
    captured = renamed;
  }
  if (await matches(permit)) throw new Error("The Archive permit is still present after retirement.");
  if (await matches(marker)) return "started";
  if (staged && !captured) throw new Error("The Archive permit disappeared during retirement and its identity could not be confirmed.");
  return "retired";
}

const archiveRoot = (workspace: Workspace) => join(dirname(workspace.changeDir), "archive");

function archiveCandidate(name: string, change: string) {
  if (/^\d{4}-\d{2}-\d{2}-/.test(change)) return name === change;
  const prefix = /^\d{4}-\d{2}-\d{2}-/.exec(name)?.[0];
  if (!prefix || name.slice(prefix.length) !== change) return false;
  const day = new Date(`${prefix.slice(0, -1)}T12:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === prefix.slice(0, -1);
}

async function archiveNames(workspace: Workspace, change: string) {
  const root = archiveRoot(workspace);
  if (!await exists(root)) {
    if (await realpath(dirname(root)) !== dirname(root)) throw new Error("The pinned changes directory changed.");
    return [];
  }
  if (!(await lstat(root)).isDirectory() || await realpath(root) !== root) throw new Error("The archive root is linked or outside the pinned layout.");
  return (await readdir(root)).filter((name) => archiveCandidate(name, change));
}

async function activeIdentity(workspace: Workspace) {
  const path = workspace.changeDir;
  const info = await lstat(path, { bigint: true });
  if (!info.isDirectory() || await realpath(path) !== path) throw new Error("The active Archive source is not a canonical directory.");
  return info.ino !== 0n ? archiveIdentity(info) : null;
}

export async function readArchiveSource(workspace: Workspace, change: string): Promise<ArchiveSource> {
  const identity = await activeIdentity(workspace);
  const occupied = await archiveNames(workspace, change);
  if (await activeIdentity(workspace) !== identity) throw new Error("The Archive source changed during claim.");
  return { identity, occupied };
}

export async function checkArchiveActive(workspace: Workspace, change: string, artifacts: string, source: ArchiveSource): Promise<true> {
  if (!source.identity || await activeIdentity(workspace) !== source.identity) throw new Error("The original active Archive source cannot be confirmed.");
  for (const name of await archiveNames(workspace, change)) {
    if (source.occupied.includes(name)) continue;
    const path = join(archiveRoot(workspace), name);
    if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) throw new Error("A new Archive candidate is linked or cannot be checked.");
    if (workspaceEvidence.digest(JSON.stringify(await workspaceEvidence.readTree(path))) === artifacts) {
      throw new Error("A new archive matching the active change conflicts with a safe retry.");
    }
  }
  if (await activeIdentity(workspace) !== source.identity) throw new Error("The active Archive source changed during the retry check.");
  return true;
}

export async function confirmArchive(workspace: Workspace, change: string, artifacts: string, expected?: string,
  source?: ArchiveSource, window?: { zone: string; start: number; end: number }) {
  if (await exists(workspace.changeDir)) return null;
  const names = await archiveNames(workspace, change);
  const root = archiveRoot(workspace);
  const eligible = (name: string) => {
    if (!window) return true;
    if (window.end < window.start) return false;
    return name >= archiveName(change, new Date(window.start), window.zone) && name <= archiveName(change, new Date(window.end), window.zone);
  };
  const matching: string[] = [];
  for (const name of names) {
    const path = join(root, name);
    if (!eligible(name) || (expected ? path !== expected : !source?.identity || !window || source.occupied.includes(name))) continue;
    if (source && (!source.identity || !window || source.occupied.includes(name))) continue;
    const info = await lstat(path, { bigint: true });
    const identity = archiveIdentity(info);
    if (!info.isDirectory() || await realpath(path) !== path || (source && identity !== source.identity)) continue;
    if (workspaceEvidence.digest(JSON.stringify(await workspaceEvidence.readTree(path))) !== artifacts) continue;
    if (archiveIdentity(await lstat(path, { bigint: true })) === identity && !await exists(workspace.changeDir)) matching.push(path);
  }
  if (matching.length !== 1) {
    const detail = expected ? ` at ${basename(expected)}` : " within the invocation's recorded bounds";
    throw new Error(`The active change is absent and a unique matching archive could not be established${detail}.`);
  }
  return matching[0];
}
