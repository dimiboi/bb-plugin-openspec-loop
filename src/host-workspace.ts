import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, realpath, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import { promisify } from "node:util";
import { parse } from "yaml";
import { z } from "zod";
import type { PreflightInput, Workspace } from "./host-contract.ts";
import { archiveName, createEvidenceReader } from "./worker-helpers.ts";

import { phaseSkills } from "./phase-skills.ts";

const exec = promisify(execFile);
// Resolve this on the workspace host. COMSPEC and PATH can name a different executable.
let systemCmd: string | undefined;
export async function systemCommandProcessor(signal?: AbortSignal) {
  if (process.platform !== "win32") return null;
  if (systemCmd) return systemCmd;
  const script = `import ctypes, os, sys
directory = ctypes.create_unicode_buffer(32768)
length = ctypes.windll.kernel32.GetSystemDirectoryW(directory, len(directory))
if not 0 < length < len(directory):
    raise OSError('Cannot resolve the Windows system directory.')
path = os.path.join(directory.value, 'cmd.exe')
if not os.path.isfile(path):
    raise FileNotFoundError(path)
sys.stdout.buffer.write(path.encode('utf-8'))`;
  const { stdout } = await exec("python", ["-I", "-S", "-c", script], { encoding: "utf8", windowsHide: true, timeout: 5000, signal });
  systemCmd = stdout;
  return systemCmd;
}

export const workspaceEvidence = createEvidenceReader(createRequire(import.meta.url));
export type Command = (file: "git" | "openspec", args: string[], cwd: string, signal?: AbortSignal, env?: NodeJS.ProcessEnv) => Promise<string>;

export const command: Command = async (file, args, cwd, signal, env = process.env) => {
  try {
    // On Windows npm exposes openspec.cmd. Only identifiers and fixed flags go
    // through cmd.exe. Other arguments retain the native executable path.
    const cmd = process.platform === "win32" && file === "openspec" && args.every(arg => /^[a-z0-9_-]+$/i.test(arg));
    const { stdout } = await exec(cmd ? "cmd.exe" : file, cmd ? ["/d", "/c", "openspec", ...args] : args, {
      cwd,
      signal,
      timeout: 25_000,
      maxBuffer: 8 * 1024 * 1024,
      env: { ...env, GIT_OPTIONAL_LOCKS: "0", OPENSPEC_TELEMETRY: "0", DO_NOT_TRACK: "1", NO_COLOR: "1" },
    });
    return stdout;
  } catch (error) {
    const failure = error as { stdout?: string; stderr?: string; message?: string };
    const issue = z.object({ message: z.string(), fix: z.string().optional() });
    const diagnostic = z.object({
      status: z.array(issue).optional(),
      items: z.array(z.object({ id: z.string().optional(), issues: z.array(issue) })).optional(),
    });
    try {
      const parsed = diagnostic.safeParse(JSON.parse(failure.stdout ?? ""));
      if (parsed.success) {
        const issues = [
          ...(parsed.data.status ?? []).flatMap(({ message, fix }) => [message, fix]),
          ...(parsed.data.items ?? []).flatMap(({ id, issues }) => issues.map(({ message }) => id ? `${id}: ${message}` : message)),
        ].filter(Boolean);
        if (issues.length) throw new Error(issues.join(" ").slice(0, 1700));
      }
    } catch (parseError) {
      if (!(parseError instanceof SyntaxError)) throw parseError;
    }
    throw new Error(`${file} ${args[0]} failed. ${(failure.stderr?.trim() || failure.message || String(error)).slice(0, 1700)}`);
  }
};

export async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export function inside(root: string, path: string): boolean {
  const child = relative(root, path);
  return !isAbsolute(child) && child !== ".." && !child.startsWith(`..${sep}`);
}

export function scoped(args: string[], store?: string): string[] {
  return store ? [...args, "--store", store] : args;
}

function archiveOverlap(link: string, archive: string, change: string) {
  if (inside(link, archive)) return archive;
  if (!inside(archive, link)) return undefined;
  const [name] = relative(archive, link).split(sep);
  // Check the dated name family so a date rollover cannot select a gitlink.
  if (name !== archiveName(change, new Date())) {
    const day = new Date(`${name.slice(0, 10)}T12:00:00`);
    if (Number.isNaN(day.getTime()) || name !== archiveName(change, day)) return undefined;
  }
  return join(archive, name);
}

async function assertManagedPathsOutsideGitlinks(workspace: Workspace, change: string, signal?: AbortSignal) {
  const { checkout, planningRoot, changeDir } = workspace;
  const archive = join(dirname(changeDir), "archive");
  const managed = [join(planningRoot, "openspec", "specs"), changeDir];
  const repositories = new Set([checkout]);
  // A store can be plain files, its own checkout, or inside a superproject.
  for (const root of new Set([checkout, planningRoot])) {
    for (let directory = root; ; directory = dirname(directory)) {
      if (await exists(join(directory, ".git"))) repositories.add(directory);
      if (dirname(directory) === directory) break;
    }
  }
  for (const repository of repositories) {
    if (![...managed, archive].some((path) => inside(repository, path) || inside(path, repository))) continue;
    const isGitlink = (record: string) => record.startsWith("160000 ");
    const [index, head] = await Promise.all([
      workspaceEvidence.gitInventory(["ls-files", "--stage", "-z"], repository, signal, isGitlink),
      workspaceEvidence.gitHead(repository, signal),
    ]);
    const tree = await workspaceEvidence.gitTree(repository, head, signal, isGitlink);
    for (const [path, indexedHead] of workspaceEvidence.gitlinks(index.records, tree)) {
      const link = join(repository, path);
      const affected = managed.find((target) => inside(target, link) || inside(link, target)) ?? archiveOverlap(link, archive, change);
      if (!affected) continue;
      if (!indexedHead && (
        !await exists(link) || !(await lstat(link)).isDirectory() || await realpath(link) !== link || !await exists(join(link, ".git"))
      )) continue;
      throw new Error(`OpenSpec Loop cannot manage ${affected} because it overlaps Git submodule ${link}. Use ordinary directories for the managed OpenSpec paths.`);
    }
  }
}

async function config(root: string) {
  const captured = new Map<string, Buffer>();
  await workspaceEvidence.readConfigs(root, captured);
  const bytes = captured.get("config.yaml") ?? captured.get("config.yml");
  return z.object({ schema: z.string().optional(), store: z.string().optional() }).parse(bytes ? parse(bytes.toString("utf8")) ?? {} : {});
}

async function declaringRoot(checkout: string, store: string): Promise<string | undefined> {
  for (let path = checkout; ; path = dirname(path)) {
    const hasPlanningShape = await exists(join(path, "openspec", "changes")) || await exists(join(path, "openspec", "specs"));
    if (hasPlanningShape) return undefined;
    if (await exists(join(path, "openspec", "config.yaml")) || await exists(join(path, "openspec", "config.yml"))) {
      return (await config(path)).store === store ? path : undefined;
    }
    if (dirname(path) === path) return undefined;
  }
}

export async function nativeSkillOrigin(checkout: string, provider: string, name: string) {
  if (provider !== "codex" || !Object.values(phaseSkills).some((skill) => skill === name)) return null;
  if (await exists(join(checkout, ".agents", "skills", name, "SKILL.md"))) return "project" as const;
  const userRoots = [join(homedir(), ".agents", "skills"), join(process.env.CODEX_HOME || join(homedir(), ".codex"), "skills")];
  for (const root of userRoots) {
    if (await exists(join(root, name, "SKILL.md"))) return "user" as const;
  }
  return null;
}

export async function directoryIdentity({ changeDir }: Workspace) {
  if (!await exists(changeDir)) return null;
  const info = await lstat(changeDir);
  if (!info.isDirectory()) throw new Error(`The active change path must be a directory at ${changeDir}.`);
  return JSON.stringify([info.dev, info.ino, info.birthtimeMs]);
}

async function confirmWorkflows(checkout: string, provider: string, available: string[], fromExistingPlan?: boolean) {
  for (const [phase, name] of Object.entries(phaseSkills)) {
    if (fromExistingPlan && phase === "propose") continue;
    if (name && !available.includes(name) && !await nativeSkillOrigin(checkout, provider, name)) {
      throw new Error(`The ${phase} phase requires the unavailable ${name} skill for provider ${provider}.`);
    }
  }
}

export async function resolveWorkspace(input: PreflightInput, signal?: AbortSignal, run: Command = command): Promise<Workspace> {
  if (!isAbsolute(input.cwd)) throw new Error("The parent environment has no absolute checkout path.");
  const cwd = await realpath(input.cwd);
  const top = await run("git", ["rev-parse", "--show-toplevel"], cwd, signal);
  const checkout = await realpath(workspaceEvidence.gitPath(top));
  if (checkout !== cwd) throw new Error("The parent environment must point at the root of its checkout.");
  if (input.checkout && (!isAbsolute(input.checkout) || await realpath(input.checkout) !== checkout)) {
    throw new Error("The selected implementation checkout differs from the parent environment.");
  }
  await workspaceEvidence.readConfigs(checkout);

  const open = async (args: string[], store = input.store) => JSON.parse(await run("openspec", scoped(args, store), checkout, signal));
  const listing = z.object({
    root: z.object({ path: z.string(), source: z.string(), store_id: z.string().optional() }).nullable(),
  }).parse(await open(["list", "--json"]));
  if (!listing.root || listing.root.source === "implicit") throw new Error("No usable OpenSpec root. Select a registered store or use an OpenSpec checkout.");
  const planningRoot = await realpath(listing.root.path);
  const store = listing.root.store_id;
  if (store) {
    const declared = await declaringRoot(checkout, store);
    if (declared && declared !== checkout) throw new Error(`OpenSpec declares implementation in ${declared}, which differs from the parent checkout.`);
    if (!declared && !input.checkout) throw new Error(`OpenSpec selected store ${store}. The owner must explicitly select the implementation checkout with --checkout ${checkout}.`);
  } else if (planningRoot !== checkout) {
    throw new Error(`OpenSpec resolved ${planningRoot}, which differs from the parent checkout.`);
  }

  const specRoot = join(planningRoot, "openspec");
  const changeDir = join(specRoot, "changes", input.change);
  const workspace: Workspace = { checkout, planningRoot, changeDir, store };
  if (process.platform === "win32") workspace.workerTransport = "staged";
  await assertManagedPathsOutsideGitlinks(workspace, input.change, signal);
  for (const folder of [specRoot, join(specRoot, "changes"), join(specRoot, "specs")]) {
    if (!(await stat(folder)).isDirectory() || await realpath(folder) !== folder) {
      throw new Error(`OpenSpec requires a directory within the pinned planning root at ${folder}.`);
    }
    await access(folder, constants.R_OK | constants.W_OK | constants.X_OK);
  }
  await access(checkout, constants.R_OK | constants.W_OK | constants.X_OK);

  const { schema = "spec-driven" } = await config(planningRoot);
  if (schema !== "spec-driven") throw new Error(`OpenSpec schema ${schema} does not support the spec-driven loop.`);
  const schemas = z.array(z.object({ name: z.string(), source: z.string(), artifacts: z.array(z.string()) }))
    .parse(await open(["schemas", "--json"], store));
  const selected = schemas.find(({ name }) => name === schema);
  if (!selected || selected.source !== "package" || selected.artifacts.join(",") !== "proposal,specs,design,tasks") {
    throw new Error("The loop requires the built-in spec-driven artifact layout.");
  }
  if (input.fromExistingPlan && !await directoryIdentity(workspace)) throw new Error(`No active plan at ${changeDir}.`);
  if (!input.fromExistingPlan && !input.allowExisting && await exists(changeDir)) throw new Error(`Active change ${input.change} already exists at ${changeDir} without a loop claim.`);
  if (input.provider) await confirmWorkflows(checkout, input.provider, input.available ?? [], input.fromExistingPlan);
  return workspace;
}

export async function confirmWritable(workspace: Workspace, roots: string[], unrestricted: boolean): Promise<true> {
  const canonicalRoots = await Promise.all(roots.filter(isAbsolute).map(async (root) => {
    if (await exists(root)) return realpath(root);
    return null;
  }));
  for (const path of [workspace.checkout, workspace.planningRoot]) {
    if (await realpath(path) !== path) throw new Error(`The pinned path changed: ${path}`);
    if (!unrestricted && !canonicalRoots.some((root) => root && inside(root, path))) {
      throw new Error(`The worker's effective writable scope does not include ${path}.`);
    }
    await access(path, constants.R_OK | constants.W_OK | constants.X_OK);
  }
  return true;
}
