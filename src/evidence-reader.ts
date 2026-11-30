import { workspaceContains } from "./workspace-paths.ts";
import type { Stats } from "node:fs";
import type { Evidence, Workspace } from "./host-contract.ts";

export type DeliveryEvidence = Pick<Evidence, "version" | "implementation" | "plan" | "index" | "mainSpecsIndex" | "changeIndex" | "archiveIndex">;
type Entry = { path: string; mode: number; content: string };
type WorktreeEntry = { path: string; mode: number | null; content?: string; obstructedBy?: string };
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, readlink, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { execFile, spawn } from "node:child_process";

// Git literal pathspecs always use slash, including on a Windows worktree.
export function gitExclusions(excluded: readonly string[], separator: string) {
  return ["--", ".", ...excluded.map(path => `:(top,literal,exclude)${path.split(separator).join("/")}`)];
}

const exec = promisify(execFile);
const fileWaiters: (() => void)[] = [];
let openFiles = 0;
export const workspaceEvidence = {
  // Version 7 also binds the planning-store index at the original change path.
  version: 7,
  gitEnv() {
    return { ...process.env, GIT_OPTIONAL_LOCKS: "0", NO_COLOR: "1" };
  },
  digest(value: string | Buffer) {
    return createHash("sha256").update(value).digest("hex");
  },
  async fileInfo(path: string) {
    return lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
  },
  async readTree(root: string, subpath = "", capture?: Map<string, Buffer>, excluded?: (path: string) => boolean): Promise<Entry[]> {
    const path = resolve(root, subpath);
    const child = relative(root, path);
    if (isAbsolute(child) || child === ".." || child.startsWith(".." + sep)) throw new Error(`Path is outside the captured tree: ${path}.`);
    if (excluded?.(child)) return [];
    const info = await workspaceEvidence.fileInfo(path);
    if (!info) return [];
    if (info.isDirectory()) {
      if (await realpath(path) !== path) throw new Error(`A directory resolves through a symlink: ${path}.`);
      const names = (await readdir(path)).sort();
      const entries: Entry[] = [];
      for (const name of names) {
        for (const entry of await workspaceEvidence.readTree(root, join(subpath, name), capture, excluded)) entries.push(entry);
      }
      return entries;
    }
    return [{ path: subpath, mode: info.mode, content: await workspaceEvidence.rawFile(path, info, capture, subpath) }];
  },
  async readConfigs(root: string, capture?: Map<string, Buffer>) {
    return Promise.all(["config.yaml", "config.yml"].map(async (name): Promise<Entry[]> => {
      const path = join(root, "openspec", name);
      const info = await workspaceEvidence.fileInfo(path);
      if (!info) return [];
      if (!info.isFile()) throw new Error(`OpenSpec config must be a regular file at ${path}.`);
      return [{ path: name, mode: info.mode, content: await workspaceEvidence.rawFile(path, info, capture, name) }];
    }));
  },
  async readPlan(workspace: Workspace, planDir: string, capture?: { artifacts: Map<string, Buffer>; config: Map<string, Buffer> }) {
    if (workspace.checkout !== workspace.planningRoot) await workspaceEvidence.readConfigs(workspace.checkout);
    const [artifacts, config] = await Promise.all([
      workspaceEvidence.readTree(planDir, "", capture?.artifacts),
      workspaceEvidence.readConfigs(workspace.planningRoot, capture?.config),
    ]);
    return { artifacts, config, planDigest: workspaceEvidence.digest(JSON.stringify([artifacts, config])) };
  },
  async git(args: string[], cwd: string, signal?: AbortSignal) {
    const { stdout } = await exec("git", args, {
      cwd, signal, timeout: 25_000, maxBuffer: 8 * 1024 * 1024, encoding: "buffer",
      env: workspaceEvidence.gitEnv(),
    });
    const text = stdout.toString("utf8");
    if (!Buffer.from(text).equals(stdout)) throw new Error(`Git ${args[0]} returned non-UTF-8 output in ${cwd}.`);
    return text;
  },
  gitPath(output: string) {
    // A POSIX directory name can end in a literal CR immediately before Git's LF.
    const delimiter = sep === "\\" && output.endsWith("\r\n") ? "\r\n" : "\n";
    if (!output.endsWith(delimiter) || output.length === delimiter.length) throw new Error("Git returned an invalid path record.");
    return output.slice(0, -delimiter.length);
  },
  async streamGit<T>(args: string[], cwd: string, signal: AbortSignal | undefined, read: (stdout: AsyncIterable<Buffer>) => Promise<T>) {
    const deadline = AbortSignal.timeout(25_000);
    const cancellation = signal ? AbortSignal.any([signal, deadline]) : deadline;
    cancellation.throwIfAborted();
    const child = spawn("git", args, {
      cwd, signal: cancellation, env: workspaceEvidence.gitEnv(), stdio: ["ignore", "pipe", "pipe"],
    });
    let diagnostic = "";
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { diagnostic += chunk.slice(0, 4096 - diagnostic.length); });
    const closed = new Promise<number | null>((resolve, reject) => {
      child.on("error", reject);
      child.once("close", resolve);
    });
    try {
      const [code, output] = await Promise.all([closed, read(child.stdout)]);
      if (code !== 0) throw new Error(`Git ${args[0]} failed in ${cwd}. ${diagnostic.trim()}`);
      return output;
    } catch (error) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      throw error;
    }
  },
  gitPatchDigest(args: string[], cwd: string, signal?: AbortSignal) {
    return workspaceEvidence.streamGit(args, cwd, signal, async (stdout) => {
      const hash = createHash("sha256");
      for await (const chunk of stdout) hash.update(chunk);
      return hash.digest("hex");
    });
  },
  gitInventory(args: string[], cwd: string, signal?: AbortSignal, keep?: (record: string) => boolean) {
    return workspaceEvidence.streamGit(args, cwd, signal, async (stdout) => {
      const records: string[] = [];
      const hash = createHash("sha256");
      const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      let tail = "";
      for await (const chunk of stdout) {
        hash.update(chunk);
        const parts = (tail + decode.decode(chunk, { stream: true })).split("\0");
        tail = parts.pop()!;
        for (const record of parts) {
          if (!keep || keep(record)) records.push(record);
        }
      }
      if (tail + decode.decode()) throw new Error(`Git ${args[0]} returned an incomplete inventory in ${cwd}.`);
      return { records, digest: hash.digest("hex") };
    });
  },
  async gitHead(cwd: string, signal?: AbortSignal) {
    return workspaceEvidence.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd, signal).catch((error: { code?: number | string }) => {
      if (error.code === 1) return null;
      throw error;
    });
  },
  async gitTree(cwd: string, head: string | null, signal?: AbortSignal, keep?: (record: string) => boolean) {
    return head === null ? [] : (await workspaceEvidence.gitInventory(["ls-tree", "-r", "-z", head.trimEnd()], cwd, signal, keep)).records;
  },
  async repositoryRoot(path: string, signal?: AbortSignal) {
    for (let directory = path; ; directory = dirname(directory)) {
      if (await workspaceEvidence.fileInfo(join(directory, ".git"))) {
        const top = await workspaceEvidence.git(["rev-parse", "--show-toplevel"], directory, signal);
        return realpath(workspaceEvidence.gitPath(top));
      }
      if (dirname(directory) === directory) return null;
    }
  },
  async gitStatuses(workspace: Workspace, signal?: AbortSignal) {
    const { checkout, planningRoot } = workspace;
    const roots = new Set([checkout]);
    if (planningRoot !== checkout) {
      if (await realpath(planningRoot) !== planningRoot) throw new Error("The pinned planning root changed.");
      const root = await workspaceEvidence.repositoryRoot(planningRoot, signal);
      if (root) roots.add(root);
    }
    return Promise.all([...roots].map(async (root) => ({
      root,
      status: await workspaceEvidence.streamGit(["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"], root, signal, async (stdout) => {
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        const parts: string[] = [];
        for await (const chunk of stdout) parts.push(decoder.decode(chunk, { stream: true }));
        parts.push(decoder.decode());
        return parts.join("").replace(/\r?\n$/, "");
      }),
    })));
  },
  async rawFile(path: string, info: Stats, capture?: Map<string, Buffer>, key = path): Promise<string> {
    if (await realpath(dirname(path)) !== dirname(path)) throw new Error(`A worktree ancestor changed while reading ${path}.`);
    if (info.isSymbolicLink()) return workspaceEvidence.digest(await readlink(path, { encoding: "buffer" }));
    if (!info.isFile()) throw new Error(`Unexpected worktree entry ${path}.`);
    if (openFiles < 32) openFiles++;
    else await new Promise<void>((ready) => fileWaiters.push(ready));
    try {
      const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      try {
        const initial = await file.stat();
        if (!initial.isFile() || !workspaceEvidence.sameFile(info, initial) || await realpath(dirname(path)) !== dirname(path)) {
          throw new Error(`Worktree file changed before reading ${path}.`);
        }
        const hash = createHash("sha256");
        if (capture) {
          const bytes = await file.readFile();
          capture.set(key, bytes);
          hash.update(bytes);
        } else {
          for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk);
        }
        if (!workspaceEvidence.sameFile(initial, await file.stat())) throw new Error(`Worktree file changed while reading ${path}.`);
        return hash.digest("hex");
      } finally {
        await file.close();
      }
    } finally {
      const ready = fileWaiters.shift();
      if (ready) ready();
      else openFiles--;
    }
  },
  sameFile(a: Stats, b: Stats) {
    return a.dev === b.dev && a.ino === b.ino && a.mode === b.mode && a.size === b.size &&
      a.mtimeMs === b.mtimeMs && a.ctimeMs === b.ctimeMs;
  },
  gitlinks(index: string[], headTree: string[]): Map<string, string | undefined> {
    const links = new Map<string, string | undefined>();
    for (const record of headTree) {
      if (record.startsWith("160000 ")) links.set(record.slice(record.indexOf("\t") + 1), undefined);
    }
    for (const record of index) {
      if (!record.startsWith("160000 ")) continue;
      const link = /^160000 ([0-9a-f]+) 0\t([\s\S]+)$/.exec(record);
      if (!link) throw new Error("An unmerged Git submodule index entry must be resolved before continuing.");
      links.set(link[2], link[1]);
    }
    return links;
  },
  isExcluded(path: string, excluded: readonly string[]) {
    return excluded.some((prefix) => path === prefix || path.startsWith(prefix + sep));
  },
  storePartition(root: string, path: string) {
    const parts = relative(root, path).split(sep);
    const depth = parts[0] !== "openspec" ? 1 : parts[1] !== "changes" ? 2 : parts[2] === "archive" ? 4 : 3;
    return join(root, ...parts.slice(0, depth));
  },

  async indexPartitions(root: string, repository: string, paths: string[], signal?: AbortSignal) {
    const groups = new Map<string, string[]>();
    if (paths.some(path => !workspaceContains(repository, path) || !workspaceContains(root, path))) {
      throw new Error("The requested index paths are outside the planning store or its Git repository.");
    }
    const relativePaths = paths.map((path) => relative(repository, path).split(sep).join("/"));
    const pathspec = relativePaths.includes("") ? [] : ["--", ...relativePaths.map((path) => `:(top,literal)${path}`)];
    const { records } = await workspaceEvidence.gitInventory(["ls-files", "--stage", "-z", ...pathspec], repository, signal);
    for (const record of records) {
      const tab = record.indexOf("\t");
      const path = join(repository, record.slice(tab + 1));
      const partition = workspaceEvidence.storePartition(root, path);
      const local = record.slice(0, tab + 1) + relative(partition, path);
      const group = groups.get(partition);
      if (group) group.push(local);
      else groups.set(partition, [local]);
    }
    return new Map([...groups].map(([path, records]) => [path, workspaceEvidence.digest(JSON.stringify(records))]));
  },
  async changeIndex(root: string, path: string, signal?: AbortSignal) {
    let repository = await workspaceEvidence.repositoryRoot(path, signal);
    if (!repository) return null;
    // Enclosing repositories can still track files beneath an independent nested worktree.
    const entries: [string, string][] = [];
    while (repository) {
      const partitions = await workspaceEvidence.indexPartitions(root, repository, [path], signal);
      const staged = partitions.get(path);
      if (staged) entries.push([relative(root, repository), staged]);
      if (workspaceContains(repository, root)) break;
      const parent = dirname(repository);
      repository = await workspaceEvidence.repositoryRoot(parent, signal);
      if (repository && !workspaceContains(repository, parent)) throw new Error("Unexpected enclosing Git worktree.");
    }
    if (entries.length === 1 && entries[0][0] === "") return entries[0][1];
    return workspaceEvidence.digest(JSON.stringify(entries));
  },
  async mainSpecsIndex(root: string, checkout: string, checkoutIndex: readonly string[], signal?: AbortSignal) {
    const repository = await workspaceEvidence.repositoryRoot(root, signal);
    if (!repository) return { mainSpecsIndex: null };
    const prefix = relative(repository, root).split(sep).join("/");
    if (prefix === ".." || prefix.startsWith("../") || isAbsolute(prefix)) throw new Error("Main specs are outside their Git repository.");
    const paths = prefix ? ["--", `:(top,literal)${prefix}`] : [];
    const records = repository === checkout ? checkoutIndex :
      (await workspaceEvidence.gitInventory(["ls-files", "--stage", "-z", ...paths], repository, signal)).records;
    const rootPrefix = repository + "\0";
    const canonical = createHash("sha256").update(rootPrefix);
    for (const record of records) {
      const path = record.slice(record.indexOf("\t") + 1);
      if (prefix && path !== prefix && !path.startsWith(prefix + "/")) continue;
      canonical.update(record).update("\0");
    }
    return { mainSpecsIndex: canonical.digest("hex") };
  },
  async readTracked(checkout: string, index: string[], headTree: string[], links: ReadonlyMap<string, string | undefined>,
    excluded: string[], signal?: AbortSignal) {
    const paths = new Set<string>();
    // Keep HEAD paths as well, so a staged deletion cannot hide a file
    // still on disk even if Git now considers it untracked and ignored.
    for (const records of [index, headTree]) {
      for (const record of records) {
        if (record.startsWith("160000 ")) continue;
        const path = record.slice(record.indexOf("\t") + 1);
        if (links.has(path)) continue;
        if (!workspaceEvidence.isExcluded(path.split("/").join(sep), excluded)) paths.add(path);
      }
    }
    const seen = new Map<string, Promise<WorktreeEntry>>();
    const names = [...paths].sort();
    const hash = createHash("sha256");
    for (let offset = 0; offset < names.length; offset += 32) {
      signal?.throwIfAborted();
      const batch = await Promise.all(names.slice(offset, offset + 32).map((path) => workspaceEvidence.readWorktreePath(checkout, path, seen)));
      for (const entry of batch) hash.update(JSON.stringify(entry)).update("\0");
    }
    return hash.digest("hex");
  },
  async readUntracked(checkout: string, paths: string[], links: ReadonlyMap<string, string | undefined>,
    excluded: string[], signal?: AbortSignal) {
    const names = paths.filter((path) => !links.has(path.replace(/\/$/, ""))).sort();
    const hash = createHash("sha256");
    for (let offset = 0; offset < names.length; offset += 32) {
      signal?.throwIfAborted();
      const batch = await Promise.all(names.slice(offset, offset + 32).map((path) =>
        workspaceEvidence.readTree(checkout, path, undefined, (child) => workspaceEvidence.isExcluded(child, excluded))));
      for (const tree of batch) {
        for (const entry of tree) hash.update(JSON.stringify(entry)).update("\0");
      }
    }
    return hash.digest("hex");
  },
  async readWorktreePath(checkout: string, path: string, seen: Map<string, Promise<WorktreeEntry>>): Promise<WorktreeEntry> {
    const components = path.split("/");
    if (components.some((part) => !part || part === ".." || part === "." || isAbsolute(part))) {
      throw new Error(`Invalid worktree path ${JSON.stringify(path)}.`);
    }
    let subpath = "";
    let entry: WorktreeEntry = { path, mode: null };
    const requested = join(...components);
    for (const component of components) {
      subpath = join(subpath, component);
      let pending = seen.get(subpath);
      if (!pending) {
        const name = subpath;
        const target = join(checkout, name);
        pending = workspaceEvidence.fileInfo(target).then(async (info) => ({
          path: name,
          mode: info?.mode ?? null,
          content: info && !info.isDirectory() ? await workspaceEvidence.rawFile(target, info) : undefined,
        }));
        if (name !== requested) seen.set(name, pending);
      }
      entry = await pending;
      // Record the obstructing path (or absence). Never traverse a symlink
      // or a file that replaced a directory containing tracked paths.
      if (entry.mode === null || (entry.mode & constants.S_IFMT) !== constants.S_IFDIR) break;
    }
    return { ...entry, path: requested, obstructedBy: entry.path === requested ? undefined : entry.path };
  },
  async inspectGitlinks(checkout: string, links: ReadonlyMap<string, string | undefined>, prefix: string,
    excluded: readonly string[], signal?: AbortSignal, managed = excluded): Promise<{ path: string; head?: string; worktree: string }[]> {
    const heads: { path: string; head?: string; worktree: string }[] = [];
    const seen = new Map<string, Promise<WorktreeEntry>>();
    for (const [path, indexedHead] of links) {
      signal?.throwIfAborted();
      const label = join(prefix, path);
      const name = JSON.stringify(label);
      const node = await workspaceEvidence.readWorktreePath(checkout, path, seen);
      const directory = join(checkout, node.path);
      const isDirectory = !node.obstructedBy && node.mode !== null && (node.mode & constants.S_IFMT) === constants.S_IFDIR;
      if (isDirectory && await realpath(directory) !== directory) throw new Error(`Git submodule ${name} resolves through a symlink.`);
      const dotGit = isDirectory ? await workspaceEvidence.fileInfo(join(directory, ".git")) : null;
      if ((indexedHead || dotGit) && (workspaceEvidence.isExcluded(label, managed) || managed.some((path) => workspaceEvidence.isExcluded(path, [label])))) {
        throw new Error(`Git submodule ${name} overlaps a managed OpenSpec path.`);
      }
      if (!dotGit) {
        if (indexedHead) {
          if (node.mode !== null && (!isDirectory || (await readdir(directory)).length)) {
            throw new Error(`Git submodule ${name} is uninitialized or does not have a regular checkout.`);
          }
          heads.push({ path: label, head: indexedHead, worktree: workspaceEvidence.digest(JSON.stringify(node)) });
          continue;
        }
        // Former gitlinks are ordinary worktree paths. Read ignored
        // replacements, but leave plan and spec trees to their own evidence.
        if (workspaceEvidence.isExcluded(label, excluded)) continue;
        const files = isDirectory ? await workspaceEvidence.readTree(checkout, node.path, undefined,
          (child) => workspaceEvidence.isExcluded(prefix ? join(prefix, child) : child, excluded)) : [];
        heads.push({ path: label, worktree: workspaceEvidence.digest(JSON.stringify([node, files])) });
        continue;
      }
      if (!dotGit.isFile() && !dotGit.isDirectory()) throw new Error(`Git submodule ${name} does not have regular Git metadata.`);
      const top = await workspaceEvidence.git(["rev-parse", "--show-toplevel"], directory, signal);
      if (await realpath(workspaceEvidence.gitPath(top)) !== directory) throw new Error(`Git submodule ${name} is uninitialized.`);

      const [head, childIndex, headTree, status] = await Promise.all([
        workspaceEvidence.git(["rev-parse", "--verify", "HEAD"], directory, signal),
        workspaceEvidence.gitInventory(["ls-files", "--stage", "-z"], directory, signal),
        workspaceEvidence.gitTree(directory, "HEAD", signal),
        workspaceEvidence.streamGit(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"], directory, signal,
          async (stdout) => {
            let dirty = false;
            for await (const chunk of stdout) dirty ||= chunk.length > 0;
            return dirty;
          }),
      ]);
      if (prefix && indexedHead && head.trimEnd() !== indexedHead) {
        throw new Error(`Nested Git submodule ${name} has a HEAD that differs from its parent index.`);
      }
      const childLinks = workspaceEvidence.gitlinks(childIndex.records, headTree);
      const nested = await workspaceEvidence.inspectGitlinks(directory, childLinks, label, excluded, signal, managed);
      if (status) {
        throw new Error(`Git submodule ${name} has staged, modified or untracked contents. Commit or clear its changes before continuing the OpenSpec loop.`);
      }
      const raw = await workspaceEvidence.readTracked(directory, childIndex.records, headTree, childLinks, [], signal);
      const index = childIndex.digest;
      heads.push({ path: label, head: head.trimEnd(), worktree: workspaceEvidence.digest(JSON.stringify([node, index, raw])) }, ...nested);
    }
    return heads;
  },
  async readDelivery(workspace: Workspace, archivePath?: string, signal?: AbortSignal) {
    const { checkout, planningRoot, changeDir } = workspace;
    if (await realpath(checkout) !== checkout) throw new Error("The pinned implementation checkout changed.");
    const managed = [changeDir, join(planningRoot, "openspec", "specs"), ...(archivePath ? [archivePath] : [])]
      .map((path) => relative(checkout, path))
      .filter((path) => !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
    const store = relative(checkout, planningRoot);
    const nestedStore = !!store && !isAbsolute(store) && store !== ".." && !store.startsWith(".." + sep);
    const localChanges = store === "" ? join("openspec", "changes") : undefined;
    const excluded = nestedStore ? [store] : localChanges ? [...managed, localChanges] : managed;
    const paths = gitExclusions(excluded, sep);
    const diffArgs = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--binary", "--no-renames", "--ignore-submodules=none"];
    const [head, staged, unstaged, files, plan, gitStatus, index] = await Promise.all([
      workspaceEvidence.gitHead(checkout, signal),
      workspaceEvidence.gitPatchDigest([...diffArgs, "--cached", ...paths], checkout, signal),
      workspaceEvidence.gitPatchDigest([...diffArgs, ...paths], checkout, signal),
      workspaceEvidence.gitInventory(["ls-files", "--others", "--exclude-standard", "-z", ...paths], checkout, signal),
      workspaceEvidence.readPlan(workspace, archivePath ?? changeDir),
      workspaceEvidence.gitStatuses(workspace, signal),
      workspaceEvidence.gitInventory(["ls-files", "--stage", "-z"], checkout, signal),
    ]);
    const headTree = await workspaceEvidence.gitTree(checkout, head, signal);
    const links = workspaceEvidence.gitlinks(index.records, headTree);
    const [modules, tracked, untracked, specsIndex, activeIndex, destinationIndex] = await Promise.all([
      workspaceEvidence.inspectGitlinks(checkout, links, "", excluded, signal, managed),
      workspaceEvidence.readTracked(checkout, index.records, headTree, links, excluded, signal),
      workspaceEvidence.readUntracked(checkout, files.records, links, excluded, signal),
      workspaceEvidence.mainSpecsIndex(join(planningRoot, "openspec", "specs"), checkout, index.records, signal),
      // The active path and the destination may belong to different nested worktrees.
      workspaceEvidence.changeIndex(planningRoot, changeDir, signal),
      archivePath ? workspaceEvidence.changeIndex(planningRoot, archivePath, signal) : undefined,
    ]);
    let implementationIndex = index.digest;
    if (nestedStore || localChanges) {
      const hash = createHash("sha256");
      const indexScope = localChanges ? [localChanges] : excluded;
      // The planning boundary covers sibling paths. Keep this run's staged plan in delivery evidence.
      const ownPlan = [changeDir, ...(archivePath ? [archivePath] : [])].map((path) => relative(checkout, path));
      for (const record of index.records) {
        const path = record.slice(record.indexOf("\t") + 1).split("/").join(sep);
        if (!workspaceEvidence.isExcluded(path, indexScope) || (localChanges && workspaceEvidence.isExcluded(path, ownPlan))) hash.update(record).update("\0");
      }
      implementationIndex = hash.digest("hex");
    }
    return {
      plan,
      evidence: {
        version: workspaceEvidence.version,
        implementation: workspaceEvidence.digest(JSON.stringify([head, staged, unstaged, tracked, untracked, modules])),
        plan: plan.planDigest,
        index: implementationIndex,
        changeIndex: activeIndex,
        archiveIndex: destinationIndex && destinationIndex !== workspaceEvidence.digest("[]") ? destinationIndex : undefined,
        ...specsIndex,
        gitStatus,
      },
    };
  },
  assertDelivery<T extends DeliveryEvidence>(verified: T | undefined, current: DeliveryEvidence) {
    if (current.version !== workspaceEvidence.version || (verified && verified.version !== current.version)) {
      throw new Error("The verification evidence version changed. Fresh verification is required.");
    }
    if (!verified || current.implementation !== verified.implementation || current.plan !== verified.plan ||
        (typeof verified.index !== "string" || current.index !== verified.index)) {
      throw new Error("Verification evidence changed in the implementation checkout or change artifacts.");
    }
    if (verified.changeIndex === undefined || current.changeIndex !== verified.changeIndex || current.archiveIndex !== verified.archiveIndex) {
      throw new Error("Verification evidence changed in the planning-store index for the change or its archive.");
    }
    if (verified.mainSpecsIndex === undefined || current.mainSpecsIndex !== verified.mainSpecsIndex) {
      throw new Error("Verification evidence changed in the main-spec index.");
    }
    return verified;
  },
};
