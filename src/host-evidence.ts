import { lstat, readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { parser } from "@lezer/markdown";
import { z } from "zod";
import type { Workspace } from "./host-contract.ts";
import { command, inside, scoped, type Command } from "./host-workspace.ts";
import { workspaceEvidence as reader } from "./evidence-reader.ts";
export const { assertDelivery, digest, readPlan, readTree } = reader;

// Verify historically hashed readTree's field order. RPC can reorder object keys.
export function mainSpecDigest(entries: Awaited<ReturnType<typeof readTree>>) {
  return digest(JSON.stringify(entries.map(({ path, mode, content }) => ({ path, mode, content }))));
}

export async function snapshot(workspace: Workspace, archivePath?: string, signal?: AbortSignal) {
  const [{ plan: { artifacts: plan, config }, evidence: delivery }, specs] = await Promise.all([
    reader.readDelivery(workspace, archivePath, signal),
    readTree(join(workspace.planningRoot, "openspec", "specs")),
  ]);
  const trackedTasks = join(archivePath ?? workspace.changeDir, "tasks.md");
  const completedTasks: string[] = [];
  const planMeaning = [...plan];
  const taskIndex = planMeaning.findIndex(({ path }) => path === "tasks.md");
  if (taskIndex >= 0) {
    const captured = new Map<string, Buffer>();
    const actual = await reader.rawFile(trackedTasks, await lstat(trackedTasks), captured);
    if (actual !== planMeaning[taskIndex].content) throw new Error("tasks.md changed during the workspace snapshot.");
    const bytes = captured.get(trackedTasks);
    const tasks = bytes?.toString("utf8");
    if (tasks !== undefined && bytes?.equals(Buffer.from(tasks))) {
      const normalized = normalizeCheckboxes(tasks);
      const lines = tasks.split("\n");
      for (const [i, line] of normalized.split("\n").entries()) {
        if (line !== lines[i] && /\[\s*[xX]\s*\]/.test(lines[i])) completedTasks.push(lines[i].trim());
      }
      planMeaning[taskIndex] = { ...planMeaning[taskIndex], content: digest(normalized) };
    }
  }
  const evidence = {
    version: delivery.version,
    implementation: delivery.implementation,
    plan: delivery.plan,
    artifacts: digest(JSON.stringify(plan)),
    meaning: digest(JSON.stringify([planMeaning, config])),
    mainSpecs: mainSpecDigest(specs),
    mainSpecsIndex: delivery.mainSpecsIndex,
    index: delivery.index,
    changeIndex: delivery.changeIndex,
    archiveIndex: delivery.archiveIndex,
  };
  return { ...evidence, full: digest(JSON.stringify(evidence)),
    completedTasks, gitStatus: delivery.gitStatus };
}

// The change's own text as it stands, kept so a later Review can compare a revision with what was approved.
export async function approvedPlan(workspace: Workspace) {
  const captured = new Map<string, Buffer>();
  await readTree(workspace.changeDir, "", captured);
  return [...captured].map(([path, bytes]) => ({ path, content: bytes.toString("utf8") }))
    .sort((a, b) => a.path.localeCompare(b.path));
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
      apply.tasks.length !== apply.progress.total || apply.tasks.some((task) => !task.done || !task.description.trim() || resolveArtifact(task.sourcePath) !== taskPath))) {
    throw new Error("OpenSpec tracked work is incomplete at " + taskPath + ": " + apply.tasks.filter(task => !task.done || !task.description.trim()).map(task => task.description || "blank task").join(", "));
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
