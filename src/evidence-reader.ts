import { workspaceContains } from "./workspace-paths.ts";
import type { Stats } from "node:fs";
import type { Evidence, Workspace } from "./host-contract.ts";

export type DeliveryEvidence = Pick<Evidence, "version" | "implementation" | "plan" | "index" | "mainSpecsIndex" | "changeIndex" | "archiveIndex">;
type Entry = { path: string; mode: number; content: string };
type WorktreeEntry = { path: string; mode: number | null; content?: string; obstructedBy?: string };
type SyncContents = { path: string; baseline: string | null; expected: string | null; baselineMode?: number; creationMode?: number };
type SyncGuard = {
  inventory: string;
  files: { path: string; baselineHash: string | null; expectedHash: string | null; mode?: number }[];
};

// Git literal pathspecs always use slash, including on a Windows worktree.
export function gitExclusions(excluded: readonly string[], separator: string) {
  return ["--", ".", ...excluded.map(path => `:(top,literal,exclude)${path.split(separator).join("/")}`)];
}

// The host and the embedded worker library use this reader with Node and Git.
export function createEvidenceReader(load: NodeJS.Require) {
  const { createHash } = load("node:crypto") as typeof import("node:crypto");
  const { constants } = load("node:fs") as typeof import("node:fs");
  const { lstat, open, readdir, readlink, realpath } = load("node:fs/promises") as typeof import("node:fs/promises");
  const { dirname, isAbsolute, join, relative, resolve, sep } = load("node:path") as typeof import("node:path");
  const { promisify } = load("node:util") as typeof import("node:util");
  const { execFile, spawn } = load("node:child_process") as typeof import("node:child_process");
  const exec = promisify(execFile);
  const fileWaiters: (() => void)[] = [];
  let openFiles = 0;
  const reader = {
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
      const info = await reader.fileInfo(path);
      if (!info) return [];
      if (info.isDirectory()) {
        if (await realpath(path) !== path) throw new Error(`A directory resolves through a symlink: ${path}.`);
        const names = (await readdir(path)).sort();
        const entries: Entry[] = [];
        for (const name of names) {
          for (const entry of await reader.readTree(root, join(subpath, name), capture, excluded)) entries.push(entry);
        }
        return entries;
      }
      return [{ path: subpath, mode: info.mode, content: await reader.rawFile(path, info, capture, subpath) }];
    },
    async readConfigs(root: string, capture?: Map<string, Buffer>) {
      return Promise.all(["config.yaml", "config.yml"].map(async (name): Promise<Entry[]> => {
        const path = join(root, "openspec", name);
        const info = await reader.fileInfo(path);
        if (!info) return [];
        if (!info.isFile()) throw new Error(`OpenSpec config must be a regular file at ${path}.`);
        return [{ path: name, mode: info.mode, content: await reader.rawFile(path, info, capture, name) }];
      }));
    },
    async readPlan(workspace: Workspace, planDir: string, capture?: { artifacts: Map<string, Buffer>; config: Map<string, Buffer> }) {
      if (workspace.checkout !== workspace.planningRoot) await reader.readConfigs(workspace.checkout);
      const [artifacts, config] = await Promise.all([
        reader.readTree(planDir, "", capture?.artifacts),
        reader.readConfigs(workspace.planningRoot, capture?.config),
      ]);
      return { artifacts, config, planDigest: reader.digest(JSON.stringify([artifacts, config])) };
    },
    async git(args: string[], cwd: string, signal?: AbortSignal) {
      const { stdout } = await exec("git", args, {
        cwd, signal, timeout: 25_000, maxBuffer: 8 * 1024 * 1024, encoding: "buffer",
        env: reader.gitEnv(),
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
        cwd, signal: cancellation, env: reader.gitEnv(), stdio: ["ignore", "pipe", "pipe"],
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
      return reader.streamGit(args, cwd, signal, async (stdout) => {
        const hash = createHash("sha256");
        for await (const chunk of stdout) hash.update(chunk);
        return hash.digest("hex");
      });
    },
    gitInventory(args: string[], cwd: string, signal?: AbortSignal, keep?: (record: string) => boolean) {
      return reader.streamGit(args, cwd, signal, async (stdout) => {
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
      return reader.git(["rev-parse", "--verify", "--quiet", "HEAD"], cwd, signal).catch((error: { code?: number | string }) => {
        if (error.code === 1) return null;
        throw error;
      });
    },
    async gitTree(cwd: string, head: string | null, signal?: AbortSignal, keep?: (record: string) => boolean) {
      return head === null ? [] : (await reader.gitInventory(["ls-tree", "-r", "-z", head.trimEnd()], cwd, signal, keep)).records;
    },
    async repositoryRoot(path: string, signal?: AbortSignal) {
      for (let directory = path; ; directory = dirname(directory)) {
        if (await reader.fileInfo(join(directory, ".git"))) {
          const top = await reader.git(["rev-parse", "--show-toplevel"], directory, signal);
          return realpath(reader.gitPath(top));
        }
        if (dirname(directory) === directory) return null;
      }
    },
    async gitStatuses(workspace: Workspace, signal?: AbortSignal) {
      const { checkout, planningRoot } = workspace;
      const roots = new Set([checkout]);
      if (planningRoot !== checkout) {
        if (await realpath(planningRoot) !== planningRoot) throw new Error("The pinned planning root changed.");
        const root = await reader.repositoryRoot(planningRoot, signal);
        if (root) roots.add(root);
      }
      return Promise.all([...roots].map(async (root) => ({
        root,
        status: await reader.streamGit(["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"], root, signal, async (stdout) => {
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
      if (info.isSymbolicLink()) return reader.digest(await readlink(path, { encoding: "buffer" }));
      if (!info.isFile()) throw new Error(`Unexpected worktree entry ${path}.`);
      if (openFiles < 32) openFiles++;
      else await new Promise<void>((ready) => fileWaiters.push(ready));
      try {
        const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
        try {
          const initial = await file.stat();
          if (!initial.isFile() || !reader.sameFile(info, initial) || await realpath(dirname(path)) !== dirname(path)) {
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
          if (!reader.sameFile(initial, await file.stat())) throw new Error(`Worktree file changed while reading ${path}.`);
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

    async readStoreIndex(workspace: Workspace, signal?: AbortSignal, paths = [workspace.planningRoot]) {
      const { planningRoot: root, checkout } = workspace;
      const repository = await reader.repositoryRoot(root, signal);
      if (!repository) return null;
      const excluded = checkout !== root && workspaceContains(root, checkout) ? checkout : undefined;
      return reader.indexPartitions(root, repository, paths, signal, excluded);
    },
    async indexPartitions(root: string, repository: string, paths: string[], signal?: AbortSignal, excluded?: string) {
      const groups = new Map<string, string[]>();
      if (paths.some(path => !workspaceContains(repository, path) || !workspaceContains(root, path))) {
        throw new Error("The requested index paths are outside the planning store or its Git repository.");
      }
      const relativePaths = paths.map((path) => relative(repository, path).split(sep).join("/"));
      const pathspec = relativePaths.includes("") ? [] : ["--", ...relativePaths.map((path) => `:(top,literal)${path}`)];
      const { records } = await reader.gitInventory(["ls-files", "--stage", "-z", ...pathspec], repository, signal);
      for (const record of records) {
        const tab = record.indexOf("\t");
        const path = join(repository, record.slice(tab + 1));
        if (excluded && workspaceContains(excluded, path)) continue;
        const partition = reader.storePartition(root, path);
        const local = record.slice(0, tab + 1) + relative(partition, path);
        const group = groups.get(partition);
        if (group) group.push(local);
        else groups.set(partition, [local]);
      }
      return new Map([...groups].map(([path, records]) => [path, reader.digest(JSON.stringify(records))]));
    },
    async changeIndex(root: string, path: string, signal?: AbortSignal) {
      let repository = await reader.repositoryRoot(path, signal);
      if (!repository) return null;
      // Enclosing repositories can still track files beneath an independent nested worktree.
      const entries: [string, string][] = [];
      while (repository) {
        const partitions = await reader.indexPartitions(root, repository, [path], signal);
        const staged = partitions.get(path);
        if (staged) entries.push([relative(root, repository), staged]);
        if (workspaceContains(repository, root)) break;
        const parent = dirname(repository);
        repository = await reader.repositoryRoot(parent, signal);
        if (repository && !workspaceContains(repository, parent)) throw new Error("Unexpected enclosing Git worktree.");
      }
      if (entries.length === 1 && entries[0][0] === "") return entries[0][1];
      return reader.digest(JSON.stringify(entries));
    },
    async mainSpecsIndex(root: string, checkout: string, checkoutIndex: readonly string[], signal?: AbortSignal, archiveEvidenceVersion?: 5) {
      const repository = await reader.repositoryRoot(root, signal);
      if (!repository) return { mainSpecsIndex: null };
      const prefix = relative(repository, root).split(sep).join("/");
      if (prefix === ".." || prefix.startsWith("../") || isAbsolute(prefix)) throw new Error("Main specs are outside their Git repository.");
      const paths = prefix ? ["--", `:(top,literal)${prefix}`] : [];
      const records = repository === checkout ? checkoutIndex :
        (await reader.gitInventory(["ls-files", "--stage", "-z", ...paths], repository, signal)).records;
      const rootPrefix = repository + "\0";
      const canonical = createHash("sha256").update(rootPrefix);
      const scoped = createHash("sha256");
      for (const record of records) {
        const path = record.slice(record.indexOf("\t") + 1);
        if (prefix && path !== prefix && !path.startsWith(prefix + "/")) continue;
        canonical.update(record).update("\0");
        scoped.update(record).update("\0");
      }
      // Earlier external-store snapshots nested the scoped hash.
      const legacyMainSpecsIndex = reader.digest(rootPrefix + scoped.digest("hex"));
      return {
        mainSpecsIndex: archiveEvidenceVersion === 5 && repository !== checkout ? legacyMainSpecsIndex : canonical.digest("hex"),
        legacyMainSpecsIndex: archiveEvidenceVersion === 5 ? undefined : legacyMainSpecsIndex,
      };
    },
    async readTracked(checkout: string, index: string[], headTree: string[], links: ReadonlyMap<string, string | undefined>,
      excluded: string[], signal?: AbortSignal, v3 = false) {
      const paths = new Set<string>();
      // Keep HEAD paths as well, so a staged deletion cannot hide a file
      // still on disk even if Git now considers it untracked and ignored.
      for (const records of [index, headTree]) {
        for (const record of records) {
          if (record.startsWith("160000 ")) continue;
          const path = record.slice(record.indexOf("\t") + 1);
          if (links.has(path)) continue;
          if (!reader.isExcluded(path.split("/").join(sep), excluded)) paths.add(path);
        }
      }
      const seen = new Map<string, Promise<WorktreeEntry>>();
      const names = [...paths].sort();
      const hash = createHash("sha256");
      const original: WorktreeEntry[] = [];
      for (let offset = 0; offset < names.length; offset += 32) {
        signal?.throwIfAborted();
        const batch = await Promise.all(names.slice(offset, offset + 32).map((path) => reader.readWorktreePath(checkout, path, seen)));
        if (v3) original.push(...batch);
        else for (const entry of batch) hash.update(JSON.stringify(entry)).update("\0");
      }
      return v3 ? original : hash.digest("hex");
    },
    async readUntracked(checkout: string, paths: string[], links: ReadonlyMap<string, string | undefined>,
      excluded: string[], signal?: AbortSignal, v3 = false) {
      const names = paths.filter((path) => !links.has(path.replace(/\/$/, ""))).sort();
      const hash = createHash("sha256");
      const original: Entry[] = [];
      for (let offset = 0; offset < names.length; offset += 32) {
        signal?.throwIfAborted();
        const batch = await Promise.all(names.slice(offset, offset + 32).map((path) =>
          reader.readTree(checkout, path, undefined, (child) => reader.isExcluded(child, excluded))));
        for (const tree of batch) {
          if (v3) original.push(...tree);
          else for (const entry of tree) hash.update(JSON.stringify(entry)).update("\0");
        }
      }
      return v3 ? original : hash.digest("hex");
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
          pending = reader.fileInfo(target).then(async (info) => ({
            path: name,
            mode: info?.mode ?? null,
            content: info && !info.isDirectory() ? await reader.rawFile(target, info) : undefined,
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
      excluded: readonly string[], signal?: AbortSignal, managed = excluded, v3 = false): Promise<{ path: string; head?: string; worktree: string }[]> {
      const heads: { path: string; head?: string; worktree: string }[] = [];
      const seen = new Map<string, Promise<WorktreeEntry>>();
      for (const [path, indexedHead] of links) {
        signal?.throwIfAborted();
        const label = v3 && !prefix ? path : join(prefix, path);
        const name = JSON.stringify(label);
        const node = await reader.readWorktreePath(checkout, path, seen);
        const directory = join(checkout, node.path);
        const isDirectory = !node.obstructedBy && node.mode !== null && (node.mode & constants.S_IFMT) === constants.S_IFDIR;
        if (isDirectory && await realpath(directory) !== directory) throw new Error(`Git submodule ${name} resolves through a symlink.`);
        const dotGit = isDirectory ? await reader.fileInfo(join(directory, ".git")) : null;
        if (!v3 && (indexedHead || dotGit) && (reader.isExcluded(label, managed) || managed.some((path) => reader.isExcluded(path, [label])))) {
          throw new Error(`Git submodule ${name} overlaps a managed OpenSpec path.`);
        }
        if (!dotGit) {
          if (indexedHead) {
            if (v3 || (node.mode !== null && (!isDirectory || (await readdir(directory)).length))) {
              throw new Error(`Git submodule ${name} is uninitialized or does not have a regular checkout.`);
            }
            heads.push({ path: label, head: indexedHead, worktree: reader.digest(JSON.stringify(node)) });
            continue;
          }
          // Former gitlinks are ordinary worktree paths. Read ignored
          // replacements, but leave plan and spec trees to their own evidence.
          if (reader.isExcluded(label, excluded)) continue;
          const files = isDirectory ? await reader.readTree(checkout, node.path, undefined,
            (child) => reader.isExcluded(prefix ? join(prefix, child) : child, excluded)) : [];
          heads.push({ path: label, worktree: reader.digest(JSON.stringify([node, files])) });
          continue;
        }
        if (!dotGit.isFile() && !dotGit.isDirectory()) throw new Error(`Git submodule ${name} does not have regular Git metadata.`);
        const top = await reader.git(["rev-parse", "--show-toplevel"], directory, signal);
        if (await realpath(reader.gitPath(top)) !== directory) throw new Error(`Git submodule ${name} is uninitialized.`);

        const [head, childIndex, headTree, status] = await Promise.all([
          reader.git(["rev-parse", "--verify", "HEAD"], directory, signal),
          reader.gitInventory(["ls-files", "--stage", "-z"], directory, signal),
          reader.gitTree(directory, "HEAD", signal),
          reader.streamGit(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"], directory, signal,
            async (stdout) => {
              let dirty = false;
              for await (const chunk of stdout) dirty ||= chunk.length > 0;
              return dirty;
            }),
        ]);
        if (prefix && indexedHead && head.trimEnd() !== indexedHead) {
          throw new Error(`Nested Git submodule ${name} has a HEAD that differs from its parent index.`);
        }
        const childLinks = reader.gitlinks(childIndex.records, headTree);
        const nested = await reader.inspectGitlinks(directory, childLinks, label, excluded, signal, managed, v3);
        if (status) {
          throw new Error(`Git submodule ${name} has staged, modified or untracked contents. Commit or clear its changes before continuing the OpenSpec loop.`);
        }
        const raw = await reader.readTracked(directory, childIndex.records, headTree, childLinks, [], signal, v3);
        const index = v3 ? childIndex.records.map((record) => record + "\0").join("") : childIndex.digest;
        heads.push({ path: label, head: head.trimEnd(), worktree: reader.digest(JSON.stringify([node, index, raw])) }, ...nested);
      }
      return heads;
    },
    async readDelivery(workspace: Workspace, archivePath?: string, signal?: AbortSignal, archiveEvidenceVersion?: 3 | 5 | 6) {
      const { checkout, planningRoot, changeDir } = workspace;
      if (archiveEvidenceVersion && (!archivePath || dirname(archivePath) !== join(planningRoot, "openspec", "changes", "archive"))) {
        throw new Error("Previous-version evidence requires a path in the pinned archive layout.");
      }
      if (await realpath(checkout) !== checkout) throw new Error("The pinned implementation checkout changed.");
      const managed = [changeDir, join(planningRoot, "openspec", "specs"), ...(archivePath ? [archivePath] : [])]
        .map((path) => relative(checkout, path))
        .filter((path) => !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
      const store = relative(checkout, planningRoot);
      const nestedStore = !!store && !isAbsolute(store) && store !== ".." && !store.startsWith(".." + sep);
      // Version 5 included sibling planning paths in the local checkout digest.
      const v3 = archiveEvidenceVersion === 3;
      const localChanges = !v3 && archiveEvidenceVersion !== 5 && store === "" ? join("openspec", "changes") : undefined;
      const excluded = v3 ? managed : nestedStore ? [store] : localChanges ? [...managed, localChanges] : managed;
      const paths = gitExclusions(excluded, sep);
      const diffArgs = ["diff", "--no-ext-diff", "--no-textconv", "--no-color", "--binary", "--no-renames", "--ignore-submodules=none"];
      const [head, staged, unstaged, files, plan, gitStatus, index] = await Promise.all([
        reader.gitHead(checkout, signal),
        reader.gitPatchDigest([...diffArgs, "--cached", ...paths], checkout, signal),
        reader.gitPatchDigest([...diffArgs, ...paths], checkout, signal),
        reader.gitInventory(["ls-files", "--others", "--exclude-standard", "-z", ...paths], checkout, signal),
        reader.readPlan(workspace, archivePath ?? changeDir),
        reader.gitStatuses(workspace, signal),
        reader.gitInventory(["ls-files", "--stage", "-z"], checkout, signal),
      ]);
      const headTree = await reader.gitTree(checkout, head, signal);
      const links = reader.gitlinks(index.records, headTree);
      const [modules, tracked, untracked, specsIndex, activeIndex, destinationIndex] = await Promise.all([
        reader.inspectGitlinks(checkout, links, "", excluded, signal, managed, v3),
        reader.readTracked(checkout, index.records, headTree, links, excluded, signal, v3),
        reader.readUntracked(checkout, files.records, links, excluded, signal, v3),
        v3 ? { mainSpecsIndex: undefined, legacyMainSpecsIndex: undefined } :
          reader.mainSpecsIndex(join(planningRoot, "openspec", "specs"), checkout, index.records, signal, archiveEvidenceVersion === 5 ? 5 : undefined),
        // The active path and the destination may belong to different nested worktrees.
        archiveEvidenceVersion ? undefined : reader.changeIndex(planningRoot, changeDir, signal),
        !archiveEvidenceVersion && archivePath ? reader.changeIndex(planningRoot, archivePath, signal) : undefined,
      ]);
      let implementationIndex = index.digest;
      if (!v3 && (nestedStore || localChanges)) {
        const hash = createHash("sha256");
        const indexScope = localChanges ? [localChanges] : excluded;
        // The planning boundary covers sibling paths. Keep this run's staged plan in delivery evidence.
        const ownPlan = [changeDir, ...(archivePath ? [archivePath] : [])].map((path) => relative(checkout, path));
        for (const record of index.records) {
          const path = record.slice(record.indexOf("\t") + 1).split("/").join(sep);
          if (!reader.isExcluded(path, indexScope) || (localChanges && reader.isExcluded(path, ownPlan))) hash.update(record).update("\0");
        }
        implementationIndex = hash.digest("hex");
      }
      return {
        plan,
        evidence: {
          version: archiveEvidenceVersion ?? reader.version,
          implementation: reader.digest(JSON.stringify([head, staged, unstaged, tracked, untracked, modules])),
          plan: plan.planDigest,
          index: implementationIndex,
          changeIndex: activeIndex,
          archiveIndex: destinationIndex && destinationIndex !== reader.digest("[]") ? destinationIndex : undefined,
          ...specsIndex,
          gitStatus,
        },
      };
    },
    assertDelivery<T extends DeliveryEvidence>(verified: T | undefined, current: DeliveryEvidence) {
      if (current.version !== reader.version || (verified && verified.version !== current.version)) {
        throw new Error("The verification evidence version changed. Fresh verification is required.");
      }
      if (!verified || current.implementation !== verified.implementation || current.plan !== verified.plan ||
          (verified.index !== undefined && current.index !== verified.index)) {
        throw new Error("Verification evidence changed in the implementation checkout or change artifacts.");
      }
      if (verified.changeIndex === undefined || current.changeIndex !== verified.changeIndex || current.archiveIndex !== verified.archiveIndex) {
        throw new Error("Verification evidence changed in the planning-store index for the change or its archive.");
      }
      if (verified.mainSpecsIndex !== undefined && current.mainSpecsIndex !== verified.mainSpecsIndex) {
        throw new Error("Verification evidence changed in the main-spec index.");
      }
      return verified;
    },
    syncGuard(inventory: string, updates: SyncContents[]): SyncGuard {
      return {
        inventory,
        files: updates.map(({ path, baseline, expected, baselineMode, creationMode }) => ({
          path, mode: baseline === null ? creationMode : baselineMode,
          baselineHash: baseline === null ? null : reader.digest(baseline),
          expectedHash: expected === null ? null : reader.digest(expected),
        })),
      };
    },
    async checkSyncInventory(workspace: Workspace, guard: SyncGuard, ownStage?: string, recoveryBaseline?: string,
      observed?: { mainSpecs: string; stages: { path: string; expected: string }[] }): Promise<string[]> {
      const root = join(workspace.planningRoot, "openspec", "specs");
      if (await realpath(root) !== root) throw new Error("The pinned specs directory changed.");
      const tree = await reader.readTree(root);
      if (observed && reader.digest(JSON.stringify(tree)) !== observed.mainSpecs) {
        throw new Error("The observed shared main specs changed while checking the peer Sync.");
      }
      // Legacy plans may lack modes. Only the read-only recovery check can
      // establish them from the full baseline, including the affected specs.
      if (recoveryBaseline !== undefined && reader.digest(JSON.stringify(tree)) !== recoveryBaseline) {
        throw new Error("The complete main-spec baseline changed during Sync recovery.");
      }
      const affected = new Set(guard.files.map(({ path }) => relative(root, path)));
      const stage = ownStage === undefined ? undefined : relative(root, ownStage);
      const entries = new Map(tree.map((entry) => [entry.path, entry]));
      const staged = new Set<string>();
      for (const { path, expected } of observed?.stages ?? []) {
        const child = relative(root, path);
        const entry = entries.get(child);
        if (!entry) continue;
        const info = await reader.fileInfo(path);
        const capture = new Map<string, Buffer>();
        if (!info?.isFile() || info.mode !== entry.mode || await reader.rawFile(path, info, capture) !== entry.content) {
          throw new Error(`The observed peer Sync stage changed at ${path}.`);
        }
        const bytes = capture.get(path)!;
        if (!Buffer.from(expected).subarray(0, bytes.length).equals(bytes)) throw new Error(`Unexpected peer Sync stage at ${path}.`);
        staged.add(child);
      }
      const unrelated = tree.filter(({ path }) => !affected.has(path) && path !== stage && !staged.has(path));
      if (reader.digest(JSON.stringify(unrelated)) !== guard.inventory) throw new Error("An unrelated main-spec file changed during Sync.");
      const pending: string[] = [];
      for (const { path, baselineHash, expectedHash, mode } of guard.files) {
        const child = relative(root, path);
        if (!child || isAbsolute(child) || child === ".." || child.startsWith(".." + sep)) {
          throw new Error(`Spec path is outside the pinned root: ${path}`);
        }
        for (let parent = dirname(child); parent !== "."; parent = dirname(parent)) {
          if (entries.has(parent)) throw new Error(`A main-spec ancestor changed or is a symlink: ${join(root, parent)}`);
        }
        const entry = entries.get(child);
        if (entry ? (entry.mode & constants.S_IFMT) !== constants.S_IFREG : await reader.fileInfo(path)) {
          throw new Error(`Expected a regular captured spec file or absence at ${path}.`);
        }
        if (mode === undefined && (entry || expectedHash !== null) && recoveryBaseline === undefined) {
          throw new Error(`The saved Sync plan has no recorded file mode for ${path}. Reconcile the affected main spec before resuming.`);
        }
        if (entry && mode !== undefined && (entry.mode & 0o7777) !== mode) {
          throw new Error(`Main spec ${path} differs from its recorded Sync file mode.`);
        }
        const actual = entry?.content ?? null;
        if (recoveryBaseline !== undefined && actual !== baselineHash) {
          throw new Error(`Main spec ${path} differs from its recorded baseline during Sync recovery.`);
        }
        if (actual === expectedHash) continue;
        if (actual !== baselineHash) throw new Error(`Main spec ${path} differs from its recorded baseline and expected Sync result.`);
        pending.push(path);
      }
      return pending;
    },
  };
  return reader;
}
