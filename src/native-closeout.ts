import { isDeepStrictEqual } from "node:util";
import { constants } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { parser } from "@lezer/markdown";
import { workspaceEvidence } from "./evidence-reader.ts";
import { missingScenarios } from "./retained-scenarios.ts";
import { parse } from "yaml";
import {
  archiveRun,
  declaration,
  declarationFile,
  declarationShape,
  evidence,
  missingRuns,
  sameWorkspace,
  type ArchiveRun,
  type CheckRun,
  type Evidence,
  type PreflightInput,
  type Workspace,
} from "./host-contract.ts";
import { assertDelivery, digest, mainSpecDigest, planStatus, readPlan, readTree, snapshot } from "./host-evidence.ts";
import { archiveName } from "./worker-helpers.ts";
import {
  command,
  directoryIdentity,
  resolveWorkspace,
  exists,
  inside,
  scoped,
  type Command,
} from "./host-workspace.ts";

export function archiveDestination(workspace: Workspace, change: string, time = new Date(), zone?: string) {
  return join(dirname(workspace.changeDir), "archive", archiveName(change, time, zone));
}

export async function checkDestination(workspace: Workspace, change: string, time?: Date, zone?: string) {
  const path = archiveDestination(workspace, change, time, zone);
  if (await exists(path)) throw new Error(`OpenSpec archive destination already exists at ${path}.`);
  if ((await exists(dirname(path))) && (await realpath(dirname(path))) !== dirname(path)) {
    throw new Error("The OpenSpec archive directory resolves outside the pinned planning layout.");
  }
  return path;
}

async function trustedSpecPath(root: string, path: string) {
  if (!inside(root, path)) throw new Error(`Spec path is outside the pinned root: ${path}`);
  for (let parent = path; inside(root, parent); parent = dirname(parent)) {
    if ((await exists(parent)) && (await realpath(parent)) !== parent)
      throw new Error(`Spec path resolves through a symlink: ${parent}`);
    if (parent === root) break;
  }
}

async function writeCapturedTree(
  root: string,
  entries: Awaited<ReturnType<typeof readTree>>,
  bytes: Map<string, Buffer>,
) {
  await mkdir(root, { recursive: true });
  for (const { path, mode } of entries) {
    const content = bytes.get(path);
    if (!path || !content)
      throw new Error(`Native archive requires regular captured input files at ${path || root}.`);
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, { mode: mode & 0o777, flag: "wx" });
    await chmod(target, mode & 0o777);
  }
}

async function capturePlanningInputs(workspace: Workspace, retainBytes = true) {
  const specs = join(workspace.planningRoot, "openspec", "specs");
  for (const path of [workspace.changeDir, specs]) await trustedSpecPath(workspace.planningRoot, path);
  const capture = {
    artifacts: new Map<string, Buffer>(),
    config: new Map<string, Buffer>(),
    specs: new Map<string, Buffer>(),
  };
  const [{ artifacts, config, planDigest }, tree] = await Promise.all([
    readPlan(workspace, workspace.changeDir, retainBytes ? capture : undefined),
    readTree(specs, "", retainBytes ? capture.specs : undefined),
  ]);
  for (const name of ["config.yaml", "config.yml"]) {
    const data = capture.config.get(name);
    if (data && parse(data.toString("utf8"))?.store)
      throw new Error("The planning root config redirects to a store: " + name);
  }
  const baselineDigest = mainSpecDigest(tree);
  return { capture, artifacts, config, tree, specs, planDigest, baselineDigest };
}

async function withPlanCopy<T>(
  change: string,
  inputs: Awaited<ReturnType<typeof capturePlanningInputs>>,
  inspect: (workspace: Workspace) => Promise<T>,
) {
  const { capture, artifacts, config, tree } = inputs;
  // Materialize only the regular files that produced the baseline digests.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "openspec-loop-native-")));
  try {
    const openspec = join(scratch, "openspec");
    const copy = join(openspec, "changes", change);
    const copiedSpecs = join(openspec, "specs");
    await writeCapturedTree(copy, artifacts, capture.artifacts);
    await writeCapturedTree(openspec, config.flat(), capture.config);
    await writeCapturedTree(copiedSpecs, tree, capture.specs);
    return await inspect({ checkout: scratch, planningRoot: scratch, changeDir: copy });
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

// The checkout's Loop-owned final checks. Anything but a valid, nonempty declaration refuses the start.
async function readDeclaration(checkout: string) {
  const path = join(checkout, declarationFile);
  const help = " Add " + declarationFile + " at the checkout root, shaped like " + declarationShape + ".";
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new Error(
      (error as NodeJS.ErrnoException).code === "ENOENT"
        ? "No final checks are declared: " + path + " is missing." + help
        : "Cannot read the final checks at " + path + ": " + error + help,
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new Error("The final checks at " + path + " are not valid JSON: " + error + help);
  }
  const parsed = declaration.safeParse(data);
  if (!parsed.success)
    throw new Error("The final checks at " + path + " are invalid: " +
      parsed.error.issues.map(issue => (issue.path.join(".") || "file") + " " + issue.message).join("; ") + "." + help);
  return parsed.data.checks;
}

export async function admitPlan(
  input: PreflightInput,
  signal?: AbortSignal,
  run: Command = command,
  onKeys?: Parameters<typeof resolveWorkspace>[3],
) {
  const workspace = await resolveWorkspace(input, signal, run, onKeys);
  const change = basename(workspace.changeDir);
  const identity = await directoryIdentity(workspace);
  if (!identity) throw new Error(`No active plan at ${workspace.changeDir}. Write the plan in the parent first.`);
  const inputs = await capturePlanningInputs(workspace);
  await withPlanCopy(change, inputs, async (copy) => {
    try {
      await planStatus(copy, change, "unstarted", signal, run);
    } catch (error) {
      if (error instanceof Error)
        throw new Error(error.message.replaceAll(copy.changeDir, workspace.changeDir), { cause: error });
      throw error;
    }
  });
  const checks = await readDeclaration(workspace.checkout);
  const pinned = await resolveWorkspace({ ...input, change, provider: undefined }, signal, run, onKeys);
  const pinnedIdentity = await directoryIdentity(pinned);
  if (!pinnedIdentity) throw new Error(`No active plan at ${pinned.changeDir}. Write the plan in the parent first.`);
  if (!sameWorkspace(workspace, pinned))
    throw new Error("The selected OpenSpec workspace changed during admission.");
  const current = await capturePlanningInputs(pinned, false);
  if (
    pinnedIdentity !== identity ||
    current.planDigest !== inputs.planDigest ||
    current.baselineDigest !== inputs.baselineDigest
  )
    throw new Error("The active plan or main specs changed during admission.");
  return { workspace, handoff: { identity, plan: inputs.planDigest, mainSpecs: inputs.baselineDigest, checks } };
}

type Inventory = Awaited<ReturnType<typeof readTree>>;
export interface ArchiveIntent {
  id: string;
  change: string;
  workspace: Workspace;
  destination: string;
  timeZone: string;
  checks: string[];
  declared: string[];
  checkRuns: ArchiveRun[];
  verified: Evidence;
  baseline: Inventory;
  expected: Inventory;
  invocation: string[];
  lastAction: string;
}

async function checkRoot(workspace: Workspace, change: string, run: Command, env?: NodeJS.ProcessEnv) {
  const data = JSON.parse(
    await run("openspec", scoped(["list", "--json"], workspace.store), workspace.checkout, undefined, env),
  );
  if (
    !data.root ||
    data.root.source === "implicit" ||
    data.root.store_id !== workspace.store ||
    (await realpath(data.root.path)) !== workspace.planningRoot ||
    !data.changes.some((item: { name: string }) => item.name === change) ||
    (await realpath(workspace.changeDir)) !== join(workspace.planningRoot, "openspec", "changes", change)
  ) {
    throw new Error(
      "Native OpenSpec resolved a different active change or planning root at " + workspace.changeDir,
    );
  }
}

// The store identity is owned by OpenSpec. Only redirect registry lookup, never
// use store register (it can create identity metadata in the selected tree).
async function withRegistry<T>(
  workspace: Workspace,
  change: string,
  run: Command,
  action: (env: NodeJS.ProcessEnv) => Promise<T>,
) {
  await checkRoot(workspace, change, run);
  const scratch = await mkdtemp(join(tmpdir(), "openspec-loop-registry-"));
  try {
    const env = { ...process.env, XDG_DATA_HOME: scratch };
    if (workspace.store) {
      const stores = join(scratch, "openspec", "stores");
      await mkdir(stores, { recursive: true });
      await writeFile(
        join(stores, "registry.yaml"),
        JSON.stringify({
          version: 1,
          stores: {
            [workspace.store]: { backend: { type: "git", local_path: workspace.planningRoot } },
          },
        }),
        { mode: 0o600, flag: "wx" },
      );
    }
    await checkRoot(workspace, change, run, env);
    return await action(env);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

export async function assessNative(
  workspace: Workspace,
  change: string,
  complete: boolean | "unstarted",
  run: Command = command,
) {
  const inputs = await capturePlanningInputs(workspace);
  const expected = await withPlanCopy(change, inputs, async (copy) => {
    return withRegistry(copy, change, run, async (env) => {
      const isolated: Command = (file, args, cwd, signal) => run(file, args, cwd, signal, env);
      await planStatus(copy, change, complete, undefined, isolated);
      await isolated("openspec", ["archive", change, "--yes", "--json"], copy.checkout);
      return readTree(join(copy.planningRoot, "openspec", "specs"));
    });
  });
  const after = await capturePlanningInputs(workspace, false);
  if (inputs.planDigest !== after.planDigest || inputs.baselineDigest !== after.baselineDigest) {
    throw new Error("The plan or main specs changed during the scratch archive.");
  }
  return { plan: inputs.planDigest, baseline: inputs.tree, expected };
}

export async function prepareIntent(
  workspace: Workspace,
  change: string,
  id: string,
  checks: string[],
  declared: string[],
  checkRuns: CheckRun[],
  verified: Evidence,
  run: Command = command,
  now = new Date(),
): Promise<ArchiveIntent> {
  const missing = missingRuns(declared, checkRuns, verified.full);
  if (missing.length) throw new Error("Clean Verify requires a passing run of each declared check: " + missing.join(", "));
  const assessment = await assessNative(workspace, change, true, run);
  const current = await snapshot(workspace);
  assertDelivery(verified, current);
  if (
    current.full !== verified.full ||
    assessment.plan !== verified.plan ||
    mainSpecDigest(assessment.baseline) !== verified.mainSpecs
  ) {
    throw new Error("The verified inputs changed before native closeout.");
  }
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const destination = await checkDestination(workspace, change, now, timeZone);
  return {
    id,
    checks,
    declared,
    checkRuns: checkRuns.map(run => archiveRun.parse(run)),
    verified,
    change,
    workspace,
    destination,
    timeZone,
    baseline: assessment.baseline,
    expected: assessment.expected,
    invocation: scoped(["archive", change, "--yes", "--json"], workspace.store),
    lastAction: "Native Archive invocation authorized",
  };
}

// True when every gate holds. False only when the date moved the destination: the caller may then
// refresh the assessment, because nothing else about the verified inputs changed.
export async function checkGate(intent: ArchiveIntent, run: Command = command, now = new Date()) {
  const { workspace, change } = intent;
  // The runner has already fixed its private mapping. Check the verified
  // physical files here even if the shared store registry was just remapped.
  const captured = await capturePlanningInputs(workspace);
  await withPlanCopy(change, captured, async (copy) => {
    await planStatus(copy, change, true, undefined, run);
  });
  if (
    missingRuns(intent.declared, intent.checkRuns, intent.verified.full).length ||
    (await snapshot(workspace)).full !== intent.verified.full
  )
    throw new Error("Archive gates changed before invocation.");
  return (await checkDestination(workspace, change, now, intent.timeZone)) === intent.destination;
}

export async function reviewPlan(workspace: Workspace, change: string, unstarted: boolean) {
  const inputs = await capturePlanningInputs(workspace);
  const findings = [];
  for (const [path, bytes] of inputs.capture.artifacts) {
    const relative = path.split(/[\\/]/);
    if (relative.length < 3 || relative[0] !== "specs" || relative.at(-1) !== "spec.md") continue;
    const main = inputs.capture.specs.get(join(...relative.slice(1)));
    if (main)
      findings.push(
        ...missingScenarios(join(workspace.changeDir, path), main.toString("utf8"), bytes.toString("utf8")),
      );
  }
  try {
    await assessNative(workspace, change, unstarted ? "unstarted" : false);
  } catch (error) {
    findings.push({
      location: workspace.changeDir,
      evidence: String(error),
      expected: "Make the complete plan pass strict validation and native archive on the isolated copy.",
    });
  }
  return findings;
}

type Proof = Pick<ArchiveIntent, "verified" | "checks" | "expected" | "baseline" | "declared" | "checkRuns">;

async function matchesPurposeSpacing(path: string, entry: Inventory[number], expectedContent: string) {
  const info = await workspaceEvidence.fileInfo(path);
  if (!info?.isFile() || info.mode !== entry.mode) return false;
  const capture = new Map<string, Buffer>();
  const observedContent = await workspaceEvidence.rawFile(path, info, capture);
  const bytes = capture.get(path);
  if (observedContent !== entry.content || !bytes) return false;
  const markdown = bytes.toString("utf8");
  if (!bytes.equals(Buffer.from(markdown))) return false;

  const headings = [];
  for (let node = parser.parse(markdown).topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "ATXHeading2" && /^##[ \t]+Purpose(?:[ \t]+#+)?[ \t\r]*$/.test(markdown.slice(node.from, node.to))) {
      headings.push(node);
    }
  }
  const [heading] = headings;
  if (headings.length !== 1 || heading.nextSibling?.name !== "Paragraph" ||
      markdown.slice(heading.from, heading.to) !== "## Purpose" ||
      (heading.from > 0 && markdown[heading.from - 1] !== "\n")) return false;
  const paragraph = heading.nextSibling.from;
  const gap = markdown.slice(heading.to, paragraph);
  if (gap !== "\n" && gap !== "\n\n") return false;
  // The saved digest proves the rest of the spec byte for byte.
  return digest(markdown.slice(0, heading.to) + (gap === "\n" ? "\n\n" : "\n") + markdown.slice(paragraph)) === expectedContent;
}

export async function reconcile(
  intent: Omit<ArchiveIntent, keyof Proof> & Partial<Omit<Proof, "verified">> & { verified?: unknown },
) {
  const { workspace, change, destination, checks = [], checkRuns = [], lastAction } = intent;
  const declared = intent.declared;
  const specRoot = join(workspace.planningRoot, "openspec", "specs");
  const differences: string[] = [];
  const differencesFor = async <T>(read: () => Promise<T>) => {
    try {
      return await read();
    } catch (error) {
      differences.push(String(error));
      return undefined;
    }
  };
  const proof = evidence.safeParse(intent.verified);
  const verified = proof.success ? proof.data : undefined;
  if (!proof.success)
    differences.push(
      "Incomplete verified snapshot for " +
        destination +
        ": " +
        proof.error.issues.map((issue) => issue.path.join(".") || "verified").join(", "),
    );
  let gitStatus: Evidence["gitStatus"] = [];
  const lockPath = join(dirname(destination), ".openspec-archive.lock");
  const lock = await differencesFor(() => exists(lockPath));
  if (lock) differences.push("Native archive claim still present: " + lockPath);
  for (const path of [workspace.changeDir, destination, specRoot]) {
    await differencesFor(() => trustedSpecPath(workspace.planningRoot, path));
  }
  const active = await differencesFor(() => exists(workspace.changeDir));
  const archived = await differencesFor(() => exists(destination));
  if (active) differences.push("Active path still present: " + workspace.changeDir);
  if (!archived) differences.push("Expected archive absent: " + destination);
  const [current, activeTree, archivedTree, entries] = await Promise.all([
    differencesFor(() => snapshot(workspace, archived ? destination : undefined)),
    differencesFor(() => readTree(workspace.changeDir)),
    differencesFor(() => readTree(destination)),
    differencesFor(() => readTree(specRoot)),
  ]);
  if (current) {
    gitStatus = current.gitStatus;
    if (archived)
      await differencesFor(async () => {
        assertDelivery(verified, current);
        if (current.artifacts !== verified?.artifacts)
          throw new Error("Archived artifacts differ: " + destination);
      });
  }
  if (!Array.isArray(declared)) differences.push("Missing declared checks for " + change);
  else if (verified) {
    const missing = missingRuns(declared, checkRuns, verified.full);
    if (missing.length) differences.push("Missing passing runs of declared checks for " + change + ": " + missing.join(", "));
  }
  if (!Array.isArray(intent.baseline)) differences.push("Missing baseline inventory for " + change);
  else {
    const receipt = evidence.pick({ mainSpecs: true }).safeParse(intent.verified);
    if (receipt.success) {
      const observed = mainSpecDigest(intent.baseline);
      if (observed !== receipt.data.mainSpecs)
        differences.push(`Baseline mismatch for ${specRoot}: expected Verify digest ${receipt.data.mainSpecs}, observed recorded-baseline digest ${observed}`);
    }
  }
  if (!Array.isArray(intent.expected)) differences.push("Missing expected inventory for " + change);
  else if (entries) {
    const expected = new Map(intent.expected.map((entry) => [entry.path, entry]));
    const baselinePaths = Array.isArray(intent.baseline) ? new Set(intent.baseline.map(({ path }) => path)) : undefined;
    for (const entry of entries) {
      const wanted = expected.get(entry.path);
      const path = join(specRoot, entry.path);
      if (!wanted) differences.push(`${path} expected absent, observed ${entry.content}`);
      else {
        if (wanted.content !== entry.content && !(
          wanted.mode === entry.mode &&
          (entry.mode & constants.S_IFMT) === constants.S_IFREG &&
          basename(entry.path) === "spec.md" && dirname(entry.path) !== "." &&
          baselinePaths?.has(entry.path) === false &&
          await differencesFor(() => matchesPurposeSpacing(path, entry, wanted.content))
        ))
          differences.push(`${path} expected content ${wanted.content}, observed ${entry.content}`);
        if (wanted.mode !== entry.mode)
          differences.push(`${path} expected mode ${wanted.mode.toString(8)}, observed ${entry.mode.toString(8)}`);
      }
      expected.delete(entry.path);
    }
    for (const entry of expected.values())
      differences.push(join(specRoot, entry.path) + " expected " + entry.content + ", observed absent");
  }
  // A snapshot and the independent inventories must describe the same layout.
  // Recheck paths after reading their contents: an empty directory has no tree entries.
  const consistent = await differencesFor(async () => {
    const finalSpecs = await readTree(specRoot);
    const finalArchive = await readTree(destination);
    const finalActive = await exists(workspace.changeDir);
    const finalArchived = await exists(destination);
    const finalLock = await exists(lockPath);
    const conflicts = [];
    if (finalActive !== active || (!active && activeTree?.length)) conflicts.push(workspace.changeDir);
    if (
      finalArchived !== archived ||
      !isDeepStrictEqual(finalArchive, archivedTree) ||
      (archived && current?.artifacts !== digest(JSON.stringify(archivedTree)))
    )
      conflicts.push(destination);
    if (!entries || !isDeepStrictEqual(finalSpecs, entries) || current?.mainSpecs !== mainSpecDigest(entries))
      conflicts.push(specRoot);
    if (finalLock !== lock) conflicts.push(lockPath);
    if (conflicts.length)
      throw new Error("Conflicting reads during closeout confirmation at " + conflicts.join(", "));
    return true;
  });
  const observation =
    consistent &&
    lock === false &&
    current &&
    activeTree &&
    archivedTree &&
    entries &&
    active !== undefined &&
    archived !== undefined
      ? digest(JSON.stringify([current.full, active, activeTree, archived, archivedTree, entries]))
      : "";
  return {
    kind: differences.length ? ("inspection" as const) : ("success" as const),
    change,
    intentId: intent.id,
    checks,
    checkRuns,
    active: workspace.changeDir,
    archive: destination,
    specRoot,
    lastAction,
    differences,
    gitStatus,
    observation,
  };
}
