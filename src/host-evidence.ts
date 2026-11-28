import { lstat, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { parser } from "@lezer/markdown";
import { z } from "zod";
import type { AuthorScope, ScopeReceipt, Workspace } from "./host-contract.ts";
import { command, inside, scoped, workspaceEvidence as reader, type Command } from "./host-workspace.ts";
import { storeImplementationPath } from "./workspace-paths.ts";
export const evidenceVersion = reader.version;
export const { assertDelivery, digest, readPlan, readTree, checkSyncInventory, syncGuard } = reader;

function storePartition(root: string, path: string) {
  const parts = relative(root, path).split(sep);
  const depth = parts[0] !== "openspec" ? 1 : parts[1] !== "changes" ? 2 : parts[2] === "archive" ? 4 : 3;
  return join(root, ...parts.slice(0, depth));
}

async function readStoreIndex(workspace: Workspace, signal?: AbortSignal, paths = [workspace.planningRoot]) {
  const { planningRoot: root, checkout } = workspace;
  const repository = await reader.repositoryRoot(root, signal);
  const groups = new Map<string, string[]>();
  if (!repository) return new Map<string, string>();
  if (!inside(repository, root)) throw new Error("The planning store is outside its Git repository.");
  const relativePaths = paths.map((path) => relative(repository, path).split(sep).join("/"));
  const pathspec = relativePaths.includes("") ? [] : ["--", ...relativePaths.map((path) => `:(top,literal)${path}`)];
  const { records } = await reader.gitInventory(["ls-files", "--stage", "-z", ...pathspec], repository, signal);
  for (const record of records) {
    const tab = record.indexOf("\t");
    const path = join(repository, record.slice(tab + 1));
    if (checkout !== root && inside(root, checkout) && inside(checkout, path)) continue;
    const partition = storePartition(root, path);
    const local = record.slice(0, tab + 1) + relative(partition, path);
    const group = groups.get(partition);
    if (group) group.push(local);
    else groups.set(partition, [local]);
  }
  return new Map([...groups].map(([path, records]) => [path, digest(JSON.stringify(records))]));
}

async function readAuthorScope(workspace: Workspace, otherPaths: readonly string[], signal?: AbortSignal, implementationOnly = false): Promise<AuthorScope> {
  const { planningRoot: root, checkout, changeDir } = workspace;
  const changes = join(root, "openspec", "changes");
  const archive = join(changes, "archive");
  const specs = join(root, "openspec", "specs");
  const excluded = otherPaths.filter((path) =>
    (dirname(path) === changes && path !== changeDir && path !== archive) || dirname(path) === archive);
  const skip = new Set([...excluded, changeDir, specs]);
  if (checkout !== root && inside(root, checkout)) skip.add(checkout);
  const localPlanning = checkout === root && !implementationOnly;
  if (implementationOnly) skip.add(join(root, "openspec"));
  const [scoped, index] = await Promise.all([
    readTree(root, localPlanning ? relative(root, changes) : "", undefined, (child) => basename(child) === ".git" || skip.has(join(root, child))),
    readStoreIndex(workspace, signal, localPlanning ? [changes] : undefined),
  ]);
  const groups = new Map<string, typeof scoped>();
  for (const entry of scoped) {
    const path = join(root, entry.path);
    const partition = storePartition(root, path);
    const local = { ...entry, path: relative(partition, path) };
    const group = groups.get(partition);
    if (group) group.push(local);
    else groups.set(partition, [local]);
  }
  index.delete(specs);
  return { paths: [...groups].map(([path, entries]) => [path, digest(JSON.stringify(entries))]), indexPaths: [...index], excluded };
}

export function implementationScopeDigest(root: string, scope: AuthorScope) {
  const implementation = (paths: AuthorScope["paths"] = []) => paths.filter(([path]) => storeImplementationPath(root, path)).sort();
  return digest(JSON.stringify([implementation(scope.paths), implementation(scope.indexPaths)]));
}

export async function implementationScope(workspace: Workspace, signal?: AbortSignal) {
  if (workspace.checkout !== workspace.planningRoot) throw new Error("Implementation scope requires a local OpenSpec checkout.");
  return implementationScopeDigest(workspace.checkout, await readAuthorScope(workspace, [], signal, true));
}

export async function planningArtifacts(workspace: Workspace, archivePath?: string, signal?: AbortSignal): Promise<ScopeReceipt[]> {
  const paths = [workspace.changeDir];
  if (archivePath) {
    if (dirname(archivePath) !== join(workspace.planningRoot, "openspec", "changes", "archive")) {
      throw new Error("The archive receipt path is outside the pinned planning store.");
    }
    paths.push(archivePath);
  }
  const index = await readStoreIndex(workspace, signal, paths);
  return Promise.all(paths.map(async (path) => [
    path, digest(JSON.stringify(await readTree(path, "", undefined, (child) => basename(child) === ".git"))),
    index.get(path) ?? digest("[]"),
  ]));
}

export async function snapshot(workspace: Workspace, archivePath?: string, signal?: AbortSignal, otherAuthorPaths?: string[], archiveEvidenceVersion?: 3 | 5) {
  const [{ plan: { artifacts: plan, config }, evidence: delivery }, specs, authorScope] = await Promise.all([
    reader.readDelivery(workspace, archivePath, signal, archiveEvidenceVersion),
    readTree(join(workspace.planningRoot, "openspec", "specs")),
    otherAuthorPaths === undefined ? undefined : readAuthorScope(workspace, otherAuthorPaths, signal),
  ]);
  const trackedTasks = join(archivePath ?? workspace.changeDir, "tasks.md");
  const planMeaning = [...plan];
  const taskIndex = planMeaning.findIndex(({ path }) => path === "tasks.md");
  if (taskIndex >= 0) {
    const captured = new Map<string, Buffer>();
    const actual = await reader.rawFile(trackedTasks, await lstat(trackedTasks), captured);
    if (actual !== planMeaning[taskIndex].content) throw new Error("tasks.md changed during the workspace snapshot.");
    const bytes = captured.get(trackedTasks);
    const tasks = bytes?.toString("utf8");
    if (tasks !== undefined && bytes?.equals(Buffer.from(tasks))) {
      planMeaning[taskIndex] = { ...planMeaning[taskIndex], content: digest(normalizeCheckboxes(tasks)) };
    }
  }
  const evidence = {
    version: delivery.version,
    implementation: delivery.implementation,
    plan: delivery.plan,
    artifacts: digest(JSON.stringify(plan)),
    meaning: digest(JSON.stringify([planMeaning, config])),
    mainSpecs: digest(JSON.stringify(specs)),
    mainSpecsIndex: delivery.mainSpecsIndex,
    index: delivery.index,
  };
  return { ...evidence, full: digest(JSON.stringify(evidence)), legacyMainSpecsIndex: delivery.legacyMainSpecsIndex,
    gitStatus: delivery.gitStatus, authorScope };
}

export function normalizeCheckboxes(tasks: string) {
  // Keep source offsets stable while letting Markdown recognize bare CR line
  // breaks. OpenSpec itself matches checkbox markers one LF-delimited line at a time.
  const tree = parser.parse(tasks.replace(/\r(?!\n)/g, "\n"));
  const references = new Set<string>();
  tree.iterate({ enter(entry) {
    if (entry.name === "LinkLabel" && entry.node.parent?.name === "LinkReference") {
      references.add(tasks.slice(entry.from, entry.to).toLowerCase());
    }
  } });
  let offset = 0;
  return tasks.split("\n").map((line) => {
    const start = offset;
    offset += line.length + 1;
    return line.replace(
      /^(\s*(?:[-*+]|\d{1,9}[.)])\s*)\[(?:\s*[^\]\s]?\s*\](?![([])|\s+\])/,
      (marker: string, prefix: string) => {
        const cursor = tree.cursorAt(start + prefix.length, 1);
        do {
          if (literalMarkdown.has(cursor.name) || (cursor.name === "Link" &&
              references.has(tasks.slice(cursor.from, cursor.to).toLowerCase()))) return marker;
        } while (cursor.parent());
        return prefix + "[ ]";
      },
    );
  }).join("\n");
}

const literalMarkdown = new Set(["FencedCode", "CodeBlock", "InlineCode", "HTMLBlock", "HTMLTag", "Comment",
  "CommentBlock", "ProcessingInstruction", "ProcessingInstructionBlock", "LinkReference"]);

const statusSchema = z.object({
  schemaName: z.literal("spec-driven"),
  changeRoot: z.string(),
  isPlanningComplete: z.literal(true),
  artifacts: z.array(z.object({ id: z.string(), status: z.string() })),
  artifactPaths: z.record(z.string(), z.object({ outputPath: z.string(), existingOutputPaths: z.array(z.string()) })),
});
const progressSchema = z.object({
  state: z.string(),
  taskTrackingConfigured: z.literal(true),
  progress: z.object({ total: z.number().int().nonnegative(), remaining: z.number().int().nonnegative() }),
  contextFiles: z.record(z.string(), z.array(z.string())),
  tasks: z.array(z.object({ done: z.boolean(), sourcePath: z.string(), line: z.number().int().positive(), description: z.string() })),
  status: z.array(z.object({ code: z.string().optional(), severity: z.string().optional() })).optional(),
});

export async function planStatus(workspace: Workspace, change: string, complete: boolean | "unstarted", signal?: AbortSignal, run: Command = command) {
  const open = async (args: string[]) => JSON.parse(await run("openspec", scoped([...args, "--json"], workspace.store), workspace.checkout, signal));
  const result = statusSchema.safeParse(await open(["status", "--change", change]));
  if (!result.success) throw new Error("OpenSpec planning artifacts are incomplete or incompatible.");
  const status = result.data;
  if (status.changeRoot !== workspace.changeDir || status.artifactPaths.tasks?.outputPath !== "tasks.md" ||
      status.artifactPaths.specs?.outputPath !== "specs/**/*.md") {
    throw new Error("OpenSpec returned a different change or artifact layout.");
  }
  const apply = progressSchema.parse(await open(["instructions", "apply", "--change", change]));
  const taskPath = join(workspace.changeDir, "tasks.md");
  const resolveArtifact = (path: string) => isAbsolute(path) ? path : join(workspace.checkout, path);
  const tracking = apply.contextFiles.tasks?.map(resolveArtifact);
  if (!tracking || tracking.length !== 1 || tracking[0] !== taskPath ||
      apply.status?.some(({ code, severity }) => severity === "error" || code?.includes("unavailable"))) {
    throw new Error("OpenSpec task tracking is unavailable.");
  }
  const taskInfo = await lstat(taskPath);
  if (!taskInfo.isFile()) throw new Error(`OpenSpec tracking input must be a readable file at ${taskPath}.`);
  await readFile(taskPath);
  if (complete === "unstarted" && apply.tasks.length !== apply.progress.total) {
    throw new Error(`OpenSpec found ${apply.tasks.length} of ${apply.progress.total} described tasks in ${taskPath}.`);
  }
  if (apply.state === "blocked") throw new Error(`OpenSpec task tracking is unavailable at ${taskPath}.`);
  if (complete === "unstarted" && (!apply.progress.total || apply.progress.remaining !== apply.progress.total ||
      apply.tasks.some((task) => task.done || !task.description.trim() || resolveArtifact(task.sourcePath) !== taskPath))) {
    throw new Error(`Existing-plan handoff requires a positive set of described, unchecked tasks from ${taskPath}.`);
  }
  if (complete === true && (apply.state !== "all_done" || apply.progress.total === 0 || apply.progress.remaining !== 0 ||
      apply.tasks.length !== apply.progress.total || apply.tasks.some((task) => !task.done || resolveArtifact(task.sourcePath) !== taskPath))) {
    throw new Error("OpenSpec tracked work is incomplete.");
  }
  const validated = z.object({ summary: z.object({ totals: z.object({ failed: z.literal(0), passed: z.literal(1) }) }) }).safeParse(await open(["validate", change, "--type", "change", "--strict"]));
  if (!validated.success) throw new Error("Strict OpenSpec change validation did not establish readiness.");
  const specs = status.artifactPaths.specs.existingOutputPaths.map(resolveArtifact);
  const specDir = join(workspace.changeDir, "specs");
  const realized = (await readTree(specDir)).filter(({ path }) => path.endsWith(".md")).map(({ path }) => join(specDir, path)).sort();
  const omitted = status.artifacts.some(({ id, status }) => id === "specs" && status === "skipped");
  if (specs.some((path) => !inside(specDir, path)) ||
      JSON.stringify([...specs].sort()) !== JSON.stringify(realized) || (omitted !== (specs.length === 0))) {
    throw new Error("The OpenSpec delta set is unresolved.");
  }
  for (const path of specs) {
    if (!(await lstat(path)).isFile()) throw new Error(`OpenSpec delta must be a readable file at ${path}.`);
    await readFile(path);
  }
  return { total: apply.progress.total, remaining: apply.progress.remaining, specs, omitted, tasks: apply.tasks };
}
