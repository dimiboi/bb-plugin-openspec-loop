import { constants } from "node:fs";
import { realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { z } from "zod";
import { validatePinnedMainSpecs } from "./host-closeout.ts";
import type { ArchiveGap, Evidence, SyncPlan, Workspace } from "./host-contract.ts";
import { command, inside, workspaceEvidence as reader } from "./host-workspace.ts";

const treeEntry = z.object({ path: z.string(), mode: z.number().int().nonnegative(), content: z.string().regex(/^[0-9a-f]{64}$/) });
const regular = (mode: number) => (mode & constants.S_IFMT) === constants.S_IFREG;

function anchoredGit(args: string[], cwd: string, signal?: AbortSignal) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  return command("git", args, cwd, signal, { ...env, GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
}

export async function readOriginalVerifyTree(workspace: Workspace, blob: string, expected: string, signal?: AbortSignal) {
  const raw = await anchoredGit(["cat-file", "blob", blob], workspace.checkout, signal);
  if (reader.digest(raw) !== expected) throw new Error("The local Git blob does not match the saved v3 Verify-tree digest.");
  const tree = z.array(treeEntry).parse(JSON.parse(raw));
  const root = join(workspace.planningRoot, "openspec", "specs");
  if (new Set(tree.map(({ path }) => path)).size !== tree.length || tree.some(({ path }) =>
    path !== relative(root, join(root, path)) || path === "" || !inside(root, join(root, path)))) {
    throw new Error("The local Git blob has an invalid Verify-tree inventory.");
  }
  return tree;
}

async function originalOwner(workspace: Workspace, specs: string, tree: z.infer<typeof treeEntry>[], signal?: AbortSignal): Promise<ArchiveGap | null> {
  for (let path = specs;; path = join(path, "..")) {
    if (await reader.fileInfo(join(path, ".git"))) break;
    if (path === join(path, "..")) return { kind: "spec-ownership", path: specs, checkpoint: "Verify and post-Sync",
      detail: "The saved v3 records cannot establish historical absence of a Git worktree owning main specs." };
  }
  const root = await realpath(reader.gitPath(await anchoredGit(["rev-parse", "--show-toplevel"], specs, signal)));
  const localGit = join(specs, ".git");
  const nested = tree.find(({ path }) => path.split(/[\\/]/).slice(1).includes(".git"));
  if (nested) return { kind: "spec-ownership", path: join(specs, nested.path), checkpoint: "Verify and post-Sync",
    detail: "A second worktree inside main specs makes historical ownership ambiguous." };
  if (root !== specs || !(await reader.fileInfo(localGit))?.isDirectory() || await realpath(localGit) !== localGit) {
    return { kind: "spec-ownership", path: root, checkpoint: "Verify and post-Sync",
      detail: root === workspace.checkout ? "The saved v3 records cannot establish that the implementation worktree historically owned main specs." :
        "The main specs' owning worktree has Git metadata outside the v3 captured specs tree." };
  }
  const locate = async (args: string[]) => reader.gitPath(await anchoredGit(["rev-parse", "--path-format=absolute", ...args], specs, signal));
  const [gitDir, commonDir, indexPath, configuration] = await Promise.all([
    locate(["--git-dir"]), locate(["--git-common-dir"]), locate(["--git-path", "index"]),
    anchoredGit(["config", "--local", "--no-includes", "--null", "--name-only", "--list"], specs, signal),
  ]);
  const metadata = tree.filter(({ path }) => inside(localGit, join(specs, path)));
  const capturedIndex = tree.find(({ path }) => path === relative(specs, indexPath));
  if (gitDir !== localGit || commonDir !== localGit || indexPath !== join(localGit, "index") ||
      (process.env.GIT_INDEX_FILE && process.env.GIT_INDEX_FILE !== indexPath) || !capturedIndex || !regular(capturedIndex.mode) ||
      metadata.some(({ mode, path }) => !regular(mode) || /(?:^|[\\/])(?:commondir|alternates|http-alternates|worktrees|sharedindex\.[^\\/]+)(?:[\\/]|$)/.test(path)) ||
      configuration.split("\0").some((key) => /^(?:include(?:if)?\.|core\.(?:worktree|splitindex)$|extensions\.)/i.test(key))) {
    return { kind: "spec-index", path: process.env.GIT_INDEX_FILE ?? indexPath, checkpoint: "Verify and post-Sync",
      detail: "The saved v3 inventory cannot authenticate the owning Git worktree and index at both checkpoints." };
  }
  await anchoredGit(["ls-files", "--stage", "-z"], specs, signal);
  return null;
}

export async function checkArchiveV3(workspace: Workspace, archivePath: string, brief: string, plan: SyncPlan, verified: Evidence, synced: Evidence,
  blob: string | undefined, validate: boolean, signal?: AbortSignal): Promise<ArchiveGap | null> {
  const specs = join(workspace.planningRoot, "openspec", "specs");
  if (await realpath(specs) !== specs) throw new Error("The pinned specs directory changed.");
  if (verified.version !== 3 || synced.version !== 3 || !plan.specRulesChecked || plan.planDigest !== verified.plan || plan.baselineDigest !== verified.mainSpecs) {
    throw new Error("The original v3 Sync plan is not bound to its Verify and post-Sync receipts.");
  }
  const tree = await reader.readTree(specs);
  if (reader.digest(JSON.stringify(tree)) !== synced.mainSpecs) throw new Error("Main-spec contents or permissions differ from the saved v3 post-Sync tree.");
  const updates = new Map(plan.updates.map((update) => [relative(specs, update.path), update]));
  if (updates.size !== plan.updates.length || plan.updates.some(({ path }) => path === specs || !inside(specs, path)) ||
      (plan.omitted && (updates.size || synced.mainSpecs !== verified.mainSpecs))) throw new Error("Invalid v3 Sync update or omission evidence.");
  const byPath = new Map(tree.map((entry) => [entry.path, entry]));
  for (const [path, update] of updates) {
    const entry = byPath.get(path);
    if (update.expected === null ? !!entry || !!await reader.fileInfo(update.path) :
        !entry || !regular(entry.mode) || entry.content !== reader.digest(update.expected)) {
      throw new Error(`The saved v3 Sync outcome differs at ${update.path}.`);
    }
  }
  if (reader.digest(JSON.stringify(tree.filter(({ path }) => !updates.has(path)))) !== plan.inventory) {
    return { kind: "spec-index", path: specs, checkpoint: "Verify and post-Sync",
      detail: "Unrelated entries in the v3 Sync inventory changed between Verify and post-Sync, including any captured Git metadata." };
  }
  const implementationIndex = reader.digest(await anchoredGit(["ls-files", "--stage", "-z"], workspace.checkout, signal));
  if (verified.index !== implementationIndex || synced.index !== implementationIndex) throw new Error("The implementation index differs from the saved v3 Verify or post-Sync checkpoint.");

  const owner = await originalOwner(workspace, specs, tree, signal);
  if (owner) return owner;

  const capture = new Map<string, Buffer>();
  const planFiles = await reader.readTree(archivePath, "", capture);
  const text = [brief, ...planFiles.filter(({ path, mode }) => path.endsWith(".md") && regular(mode)).map(({ path }) => capture.get(path)!.toString("utf8"))].join("\n");
  const modeInstructions = text.split(/\r?\n/).map((line) => {
    const paths = [...line.replaceAll("\\", "/").matchAll(/\bopenspec\/specs\/[^\s`"'<>]+?\/spec\.md(?=$|[\s`"'),;:!?]|\.(?=\s|$))/g)].map(([path]) => path);
    const mode = /\bchmod\b|\b(?:file|spec|permission)\s+modes?\b|\b(?:preserve|retain|require|set|keep)\b[^\n.]{0,90}\bpermissions?\b/i.test(line);
    const numeric = /\b(?:chmod|modes?|permissions?)\s*(?:of|[=:]|to|at)?\s*`?(?:0o)?(0?[0-7]{3})\b/gi;
    const values = [...line.matchAll(numeric)];
    if (paths.length) values.push(...line.matchAll(/\b(?:at|be|remain|requires?|use|to)\s+`?(0[0-7]{3}|0o[0-7]{3})\b/gi));
    return { paths, mode: mode || (paths.length > 0 && values.length > 0), values: values.map(([, value]) => parseInt(value.replace(/^0o/i, ""), 8)) };
  }).filter(({ mode }) => mode);
  const required = [...updates].filter(([, { expected }]) => expected !== null).flatMap(([path, update]) => {
    const target = `openspec/specs/${path.replaceAll("\\", "/")}`;
    const instructions = modeInstructions.filter(({ paths, values }) => (!paths.length || paths.includes(target)) &&
      (update.expected !== update.baseline || values.length > 0));
    const modes = new Set(instructions.flatMap(({ values }) => values));
    if (modes.size > 1) throw new Error(`Different approved modes apply to ${update.path}. The original permission requirement is ambiguous.`);
    return instructions.length ? [{ path, update, requiredMode: [...modes][0] }] : [];
  });
  if (required.length) {
    for (const { path, update, requiredMode } of required) {
      const expected = requiredMode ?? update.creationMode;
      if (update.baseline === null && expected === undefined) return { kind: "verify-mode", path: update.path, checkpoint: "Original Sync creation mode",
        detail: "The saved v3 records cannot establish the original umask or intended mode for this new main spec." };
      if (expected !== undefined && (byPath.get(path)!.mode & 0o7777) !== expected) throw new Error(`The approved v3 permission mode differs at ${update.path}.`);
    }
    const modified = required.filter(({ update }) => update.baseline !== null);
    if (modified.length && !blob) return { kind: "verify-mode", path: modified[0].update.path, checkpoint: "Verify",
      detail: "The approved scope refers to file permissions. Supply the original mode-bearing Verify-tree inventory.", source: "git-blob" };
    const original = modified.length ? new Map((await readOriginalVerifyTree(workspace, blob!, verified.mainSpecs, signal)).map((entry) => [entry.path, entry])) : new Map();
    for (const { path, update: { baselineMode, baseline, path: target } } of modified) {
      const before = original.get(path);
      const after = byPath.get(path)!;
      if (!before || !regular(before.mode) || before.content !== reader.digest(baseline!) ||
          (after.mode & 0o7777) !== (baselineMode ?? (before.mode & 0o777))) {
        throw new Error(`The original v3 mode requirement could not be verified at ${target}.`);
      }
    }
  }
  if (validate) await validatePinnedMainSpecs(workspace, signal);
  return null;
}
