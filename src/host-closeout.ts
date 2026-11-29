import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { parser } from "@lezer/markdown";
import { parse } from "yaml";
import { z } from "zod";
import { sameWorkspace, type Evidence, type PreflightInput, type SyncPlan, type SyncStage, type Workspace } from "./host-contract.ts";
import { checkSyncInventory, digest, planStatus, readPlan, readTree, syncGuard } from "./host-evidence.ts";
import { archiveName } from "./worker-helpers.ts";
import { command, directoryIdentity, resolveWorkspace, exists, inside, scoped, type Command } from "./host-workspace.ts";

type SpecUpdate = SyncPlan["updates"][number];

interface Heading {
  level: number;
  title: string;
  start: number;
  end: number;
}

interface SourceSpan {
  start: number;
  end: number;
}

type SourceCopy = SourceSpan & { outputStart: number; retainedScenario?: true };
type ProtectedKind = "raw HTML block" | "Markdown reference definition" | "HTML comment" | "processing instruction";
const protectedNodes = new Map<string, ProtectedKind>([
  ["HTMLBlock", "raw HTML block"],
  ["LinkReference", "Markdown reference definition"],
  ["Comment", "HTML comment"],
  ["CommentBlock", "HTML comment"],
  ["ProcessingInstruction", "processing instruction"],
  ["ProcessingInstructionBlock", "processing instruction"],
]);

function referenceKey(label: string) {
  // Treat Unicode folding and container-prefixed multiline labels as
  // potentially overlapping instead of approximating the renderer's rules.
  if (/[^\x00-\x7f]|[\r\n]/.test(label)) return undefined;
  return label.replace(/^[ \t]+|[ \t]+$/g, "").replace(/[ \t]+/g, " ").toLowerCase();
}

function markdown(source: string) {
  const offset = source.startsWith("\uFEFF") ? 1 : 0;
  // OpenSpec accepts compact requirement headers. Let Markdown recognize
  // them as headings without shifting their offsets in the original text.
  const normalized = source.slice(offset).replace(/\r(?!\n)/g, "\n");
  const literal: { from: number; to: number }[] = [];
  parser.parse(normalized).iterate({ enter(node) {
    if (protectedNodes.has(node.name) || node.name === "HTMLTag" || node.name === "InlineCode") {
      literal.push({ from: node.from, to: node.to });
      return false;
    }
  } });
  let literalIndex = 0;
  let lineStart = 0;
  let fence: string | undefined;
  const input = normalized.split("\n").map((line) => {
    const start = lineStart;
    lineStart += line.length + 1;
    while (literal[literalIndex] && literal[literalIndex].to <= start) literalIndex++;
    // OpenSpec recognizes fences at any indentation. Preserve those literal
    // spans even when Markdown would interpret the opener as indented code.
    const delimiter = /^\s*(`{3,}|~{3,})(.*)/.exec(line);
    if (fence) {
      if (delimiter?.[1].startsWith(fence) && !delimiter[2].trim()) fence = undefined;
      return " ".repeat(line.length);
    }
    const insideLiteral = literal[literalIndex] && literal[literalIndex].from <= start;
    if (delimiter && !insideLiteral && !(delimiter[1].startsWith("`") && delimiter[2].includes("`"))) {
      fence = delimiter[1];
      return " ".repeat(line.length);
    }
    return line.replace(/^(#{1,6})[^\S\r\n]/, "$1 ").replace(/^(###)r(?=equirement:)/i, "$1 ");
  }).join("\n");
  const tree = parser.parse(input);
  const protectedSpans: (SourceSpan & { kind: ProtectedKind; context: string })[] = [];
  const definitions: { label: string | undefined; target: string; source: string }[] = [];
  const references: (SourceSpan & { labels: (string | undefined)[] })[] = [];
  tree.iterate({ enter(node) {
    const start = node.from + offset;
    const end = node.to + offset;
    if (node.name === "LinkReference") {
      const label = node.node.getChild("LinkLabel")!;
      definitions.push({
        label: referenceKey(input.slice(label.from + 1, label.to - 1)),
        source: source.slice(start, end),
        target: JSON.stringify(["URL", "LinkTitle"].map((kind) => {
          const part = node.node.getChild(kind);
          return part && input.slice(part.from, part.to);
        })),
      });
    } else if (node.name === "Link" || node.name === "Image") {
      const marks = node.node.getChildren("LinkMark");
      if (marks.length === 2) {
        const label = node.node.getChild("LinkLabel");
        const shortcut = referenceKey(input.slice(marks[0].to, marks[1].from));
        // The first bracket pair can also be a shortcut if the full
        // reference has no matching definition.
        const labels = label && label.to - label.from > 2
          ? [referenceKey(input.slice(label.from + 1, label.to - 1)), shortcut] : [shortcut];
        references.push({ start, end, labels });
      }
    }
    const first = node.name === "Paragraph" ? node.node.firstChild : null;
    const last = first?.name === "HTMLTag" ? node.node.lastChild : null;
    // Custom HTML can be parsed as a paragraph even when it occupies a block.
    const htmlParagraph = first?.name === "HTMLTag" && first.from === node.from &&
      last?.name === "HTMLTag" && !input.slice(last.to, node.to).trim();
    // A block element can also occur mid-paragraph. Ask Markdown whether
    // its tag interrupts a paragraph rather than maintaining a tag list.
    const interrupts = node.name === "HTMLTag" &&
      parser.parse("Text\n" + input.slice(node.from, node.to)).topNode.firstChild?.nextSibling?.name === "HTMLBlock";
    const kind = protectedNodes.get(node.name) ?? (htmlParagraph || interrupts ? "raw HTML block" : undefined);
    if (kind) {
      const context = [node.name];
      for (let parent = node.node.parent; parent; parent = parent.parent) context.push(parent.name);
      protectedSpans.push({ start, end, kind, context: context.join("/") });
    }
  } });
  const result: Heading[] = [];
  const open: Heading[] = [];
  let thematicBreak = false;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name === "HorizontalRule") thematicBreak = true;
    const heading = /^(ATX|Setext)Heading([1-6])$/.exec(node.name);
    if (!heading) continue;
    const level = Number(heading[2]);
    const start = (node.from === 0 ? 0 : input.lastIndexOf("\n", node.from - 1) + 1) + offset;
    // Setext and indented headings delimit Markdown sections. Only headers
    // recognized by OpenSpec can identify its operations and scenarios.
    const line = heading[1] === "ATX" ? source.slice(start, node.to + offset).replace(/\r$/, "") : "";
    const title = (line.match(/^#{1,6}\s+(.+)$/) ?? line.match(/^###(Requirement:\s*.+)$/i))?.[1] ?? "";
    while (open.length && open[open.length - 1].level >= level) open.pop()!.end = start;
    const entry = { level, title, start, end: source.length };
    open.push(entry);
    result.push(entry);
  }
  return { headings: result, protectedSpans, definitions, references, thematicBreak };
}

function headings(source: string, checkBoundary = false) {
  const parsed = markdown(source);
  if (checkBoundary && parsed.thematicBreak) {
    throw new Error("Cannot establish the requirement boundary across a Markdown thematic break.");
  }
  return parsed.headings;
}

const requirementPrefix = /^Requirement:\s*/i;
const scenarioPrefix = /^Scenario:\s*/i;
// OpenSpec treats only space- or tab-separated hashes as a closing sequence.
const stripClosingSequence = (title: string) => title.replace(/[ \t]+#+[ \t]*$/, "").trim();
const nameOf = (title: string) => stripClosingSequence(title.replace(requirementPrefix, ""));
const foldName = (name: string) => name.toLowerCase().replace(/\s+/g, " ");
const isRequirements = ({ level, title }: Heading) => level === 2 && stripClosingSequence(title).toLowerCase() === "requirements";
const requirementBlocks = (source: string) => headings(source).filter(({ level, title }) => level === 3 && requirementPrefix.test(title));
function namedSections(source: string, title: string) {
  return headings(source).filter((entry) => entry.level === 2 && stripClosingSequence(entry.title).toLowerCase() === title.toLowerCase())
    .map(({ start, end }) => source.slice(start, end));
}
function findSection(source: string, title: string) {
  const sections = namedSections(source, title);
  if (sections.length > 1) throw new Error(`Repeated spec section ${title}.`);
  return sections[0];
}

function paragraphSeparator(source: string) {
  if (/(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r(?!\n)|\n)$/.test(source)) return "";
  return /[\r\n]$/.test(source) ? "\n" : "\n\n";
}

function mergeScenarios(current: string, revised: string) {
  // OpenSpec treats every level-four child as a scenario, including prose headings.
  function scenarios(block: string) {
    const entries = headings(block, true).filter(({ level }) => level === 4).map((heading) => {
      if (!heading.title) throw new Error("Cannot establish the scenario boundary at an unsupported Markdown heading.");
      return { ...heading, name: stripClosingSequence(heading.title).replace(scenarioPrefix, "").trim() };
    });
    if (new Set(entries.map(({ name }) => name)).size !== entries.length) {
      throw new Error("Cannot merge MODIFIED requirement with duplicate scenario names.");
    }
    return entries;
  }
  const authored = scenarios(revised);
  const names = new Set(authored.map(({ name }) => name));
  const original = scenarios(current);
  const retained = original.filter(({ name }) => !names.has(name));
  let result = revised.trimEnd();
  for (const { start, end } of retained) {
    result += paragraphSeparator(result);
    result += current.slice(start, end);
  }
  if (!retained.length) result += current.match(/\s*$/)?.[0] ?? "";
  const planned = [...authored.map(({ start, end }) => revised.slice(start, end).trimEnd()),
    ...retained.map(({ start, end }) => current.slice(start, end).trimEnd())];
  const rendered = scenarios(result);
  if (JSON.stringify(rendered.map(({ start, end }) => result.slice(start, end).trimEnd())) !== JSON.stringify(planned)) {
    throw new Error("Cannot preserve the planned scenario boundaries in the projected spec.");
  }
  const copies: SourceCopy[] = [];
  for (const after of rendered) {
    const before = original.find(({ name }) => name === after.name);
    if (!before) continue;
    const source = current.slice(before.start, before.end);
    const placed = result.slice(after.start, after.end);
    const text = source.trimEnd();
    if (placed.trimEnd() !== text) continue;
    let length = text.length;
    while (length < source.length && source[length] === placed[length]) length++;
    copies.push({ start: before.start, end: before.start + length, outputStart: after.start, retainedScenario: true });
  }
  return { body: result, copies };
}

const requirementBody = (block: string) => block.replace(/^[^\r\n]*(?:\r\n?|\n|$)/, "").replace(/\r\n?/g, "\n").trimEnd();

const parsedDelta = z.union([
  z.object({ spec: z.string(), operation: z.enum(["ADDED", "MODIFIED", "REMOVED"]), requirement: z.object({ name: z.string().min(1) }) }),
  z.object({ spec: z.string(), operation: z.literal("RENAMED"), rename: z.object({ from: z.string().min(1), to: z.string().min(1) }) }),
]);
type DeltaOperation = z.infer<typeof parsedDelta>;

export function projectSpec(baseline: string | null, delta: string, capability: string, retirement: boolean, operations: DeltaOperation[]) {
  if (!operations.length) throw new Error(`No spec operations for ${capability}.`);
  // The CLI supplies operation identities. Slice authored Markdown only where
  // its JSON omits the raw requirement body, then check the slices by name.
  function authored(operation: "ADDED" | "MODIFIED") {
    const blocks = namedSections(delta, `${operation} Requirements`).flatMap((section) => {
      const headers = requirementBlocks(section);
      return headers.map(({ title, start }, index) => ({
        name: nameOf(title), body: section.slice(start, headers[index + 1]?.start),
      }));
    });
    const names = operations.flatMap((entry) => entry.operation === operation ? [entry.requirement.name] : []);
    if (blocks.length !== names.length || blocks.some(({ name }, index) => name !== names[index])) {
      throw new Error(`Cannot match the ${operation} Markdown to OpenSpec's parsed operations in ${capability}.`);
    }
    return blocks;
  }
  const added = authored("ADDED");
  const modified = authored("MODIFIED");
  const removed = operations.flatMap((entry) => entry.operation === "REMOVED" ? [entry.requirement.name] : []);
  const renames = operations.flatMap((entry) => entry.operation === "RENAMED" ? [entry.rename] : []);
  const main = baseline === null ? null : markdown(baseline);
  const copies: SourceCopy[] = [];
  const retainedScenarios = new Map<string, SourceCopy[]>();
  const ambiguous = (kind: ProtectedKind) =>
    new Error(`Cannot preserve an ambiguous ${kind} in ${capability}. Clarify its scope before Sync.`);
  // Compare the rendered result to the result of applying every operation in
  // order. Later operations can consume an earlier rename's target.
  function checked(result: string, planned: { name: string; body: string }[]) {
    const projected = markdown(result);
    const sections = projected.headings.filter(isRequirements);
    const [section] = sections;
    const blocks = section ? projected.headings.filter(({ level, title, start, end }) =>
      level === 3 && start > section.start && end <= section.end && requirementPrefix.test(title)) : [];
    if (sections.length > 1 || blocks.length !== planned.length || blocks.some(({ title, start, end }, index) => {
      const body = planned[index].body.trimEnd();
      if (nameOf(title) !== planned[index].name || result.slice(start, end).trimEnd() !== body) return true;
      const placed = projected.headings.filter((entry) => entry.level === 4 && entry.start > start && entry.start < end);
      const expected = headings(body).filter((entry) => entry.level === 4);
      return placed.length !== expected.length || placed.some((entry, i) => entry.start - start !== expected[i].start);
    })) {
      throw new Error(`The projected spec does not contain the planned requirement bodies for ${capability}.`);
    }
    function scenarioName(headings: Heading[], at: SourceSpan) {
      const heading = headings.find(({ level, start, end }) => level === 4 && start < at.start && end >= at.end);
      return heading && stripClosingSequence(heading.title).replace(scenarioPrefix, "").trim();
    }
    function copiedStart(span: SourceSpan, allowRetained = true) {
      const copy = copies.find(({ start, end, retainedScenario }) =>
        (allowRetained || !retainedScenario) && start <= span.start && end >= span.end);
      return copy && copy.outputStart + span.start - copy.start;
    }
    for (const span of main?.protectedSpans ?? []) {
      const projectedStart = copiedStart(span, span.kind !== "raw HTML block");
      const placed = projected.protectedSpans.find(({ start, end, context, kind }) =>
        start === projectedStart && end - start === span.end - span.start && context === span.context && kind === span.kind);
      if (!placed || scenarioName(main!.headings, span) !== scenarioName(projected.headings, placed)) throw ambiguous(span.kind);
    }
    if (main && (main.definitions.length || projected.definitions.length)) {
      const knownLabels = new Set<string | undefined>();
      const placedReferences = new Map(projected.references.map((reference) => [reference.start, reference]));
      for (const reference of main.references) {
        const start = copiedStart(reference);
        if (start === undefined) continue;
        const placed = placedReferences.get(start);
        if (!placed || placed.end - start !== reference.end - reference.start) {
          throw new Error(`Cannot preserve a Markdown reference in unchanged content in ${capability}.`);
        }
        for (const label of reference.labels) knownLabels.add(label);
      }
      const uncertain = [...main.definitions, ...projected.definitions].some(({ label }) => label === undefined);
      function targets(definitions: typeof projected.definitions, label: string | undefined) {
        if (label !== undefined && !uncertain) return definitions.find((definition) => definition.label === label)?.target;
        return JSON.stringify(definitions.filter((definition) => label === undefined || definition.label === undefined ||
          definition.label === label).map(({ source }) => source));
      }
      for (const label of knownLabels) {
        if (targets(main.definitions, label) !== targets(projected.definitions, label)) {
          throw new Error(`Cannot preserve Markdown reference bindings for unchanged content in ${capability}.`);
        }
      }
    }
    return result;
  }
  if (baseline === null) {
    if (modified.length || renames.length) throw new Error(`Missing main spec for a modification or rename in ${capability}.`);
    if (!added.length) {
      if (retirement && removed.length) return null;
      throw new Error(`Retirement of ${capability} requires an explicit OpenSpec declaration.`);
    }
    const purpose = findSection(delta, "Purpose")?.trimEnd() ?? `## Purpose\nDescribe the required behavior and acceptance scenarios for the ${capability} capability.`;
    return checked(
      `# ${capability} Specification\n\n${purpose}\n\n## Requirements\n\n${added.map(({ body }) => body.trimEnd()).join("\n\n")}\n`,
      added,
    );
  }

  const mainHeadings = main!.headings;
  const sections = mainHeadings.filter(isRequirements);
  if (sections.length !== 1) throw new Error(`Expected exactly one Requirements section in ${capability}.`);
  const [requirements] = sections;
  const existing = mainHeadings.filter(({ level, title, start, end }) =>
    level === 3 && start > requirements.start && end <= requirements.end && requirementPrefix.test(title));
  const entries = new Map(existing.map(({ title, start, end }) => [nameOf(title), baseline.slice(start, end)]));
  if (entries.size !== existing.length) throw new Error(`Duplicate requirement names in ${capability}.`);
  const order = [...entries.keys()];
  for (const { from, to } of renames) {
    const body = entries.get(from);
    if (!body) {
      throw new Error(`Cannot prove preservation of the renamed requirement ${from} in ${capability}.`);
    }
    if (entries.has(to) || [...entries.keys()].some((key) => key !== from && foldName(key) === foldName(to))) {
      throw new Error(`The rename target ${to} already exists or has a near match in ${capability}.`);
    }
    entries.delete(from);
    entries.set(to, body.replace(/^[^\r\n]*/, () => `### Requirement: ${to}`));
    order[order.indexOf(from)] = to;
  }
  for (const name of removed) {
    const body = entries.get(name);
    if (body !== undefined) headings(body, true);
    if (!entries.delete(name) && [...entries.keys()].some((key) => foldName(key) === foldName(name))) {
      throw new Error(`REMOVED requirement ${name} must match the existing heading exactly in ${capability}.`);
    }
  }
  for (const { name, body } of modified) {
    const before = entries.get(name);
    if (!before) throw new Error(`Missing requirement ${name} for MODIFIED in ${capability}.`);
    const merged = mergeScenarios(before, body);
    // Any preceding RENAMED operation changes only the first line. The
    // retained scenario offsets still line up from the end of the block.
    const shift = existing[order.indexOf(name)].end - before.length;
    retainedScenarios.set(name, merged.copies.map(({ start, end, ...copy }) =>
      ({ ...copy, start: start + shift, end: end + shift })));
    entries.set(name, merged.body);
  }
  for (const { name, body } of added) {
    const before = entries.get(name);
    if (before !== undefined) {
      if (requirementBody(before) !== requirementBody(body)) {
        throw new Error(`ADDED requirement ${name} conflicts with existing content in ${capability}. Use MODIFIED for changes to an existing requirement.`);
      }
      continue;
    }
    if ([...entries.keys()].some((key) => foldName(key) === foldName(name))) {
      throw new Error(`ADDED requirement ${name} has a near match in ${capability}.`);
    }
    order.push(name);
    entries.set(name, body);
  }
  if (!entries.size) {
    if (!retirement || !existing.length || !findSection(baseline, "Purpose")) {
      throw new Error(`Retirement of ${capability} requires a complete spec and retire_capabilities: true.`);
    }
    if (baseline.slice(requirements.end).trim() || mainHeadings.some((entry) => entry.level === 2 && entry !== requirements &&
        stripClosingSequence(entry.title).toLowerCase() !== "purpose")) {
      throw new Error(`Cannot retire ${capability} while its main spec contains unrelated sections.`);
    }
    if (main!.protectedSpans.length) throw ambiguous(main!.protectedSpans[0].kind);
    return null;
  }
  const originalSpec = baseline;
  let result = "";
  function copySource(start: number, end: number) {
    if (start === end) return;
    copies.push({ start, end, outputStart: result.length });
    result += originalSpec.slice(start, end);
  }
  let cursor = 0;
  for (const [index, block] of existing.entries()) {
    copySource(cursor, block.start);
    const name = order[index];
    const replacement = entries.get(name);
    const original = baseline.slice(block.start, block.end);
    if (replacement === original) {
      copySource(block.start, block.end);
    } else if (replacement !== undefined) {
      const protectedBlock = main!.protectedSpans.find(({ start, end }) => start < block.end && end > block.start);
      const trailing = original.match(/\s*$/)?.[0] ?? "";
      const retained = retainedScenarios.get(name);
      let output = retained ? replacement : replacement.trimEnd() + trailing;
      if (!trailing && !protectedBlock && !/[\r\n]$/.test(output)) output += "\n";
      for (const copy of retained ?? []) copies.push({ ...copy, outputStart: result.length + copy.outputStart });
      function copyTail(start: number) {
        const tail = originalSpec.slice(start, block.end);
        if (output.endsWith(tail)) copies.push({ start, end: block.end, outputStart: result.length + output.length - tail.length });
      }
      const headerEnd = original.search(/[\r\n]/);
      if (!retained && headerEnd >= 0) copyTail(block.start + headerEnd);
      if (protectedBlock) {
        // Markdown can split one HTML container at blank lines. Preserve
        // the complete source tail, including prose between or after tags.
        const before = protectedBlock.start - 1;
        const lineStart = 1 + Math.max(baseline.lastIndexOf("\n", before), baseline.lastIndexOf("\r", before));
        const start = Math.max(block.start, protectedBlock.kind === "raw HTML block" ? lineStart : protectedBlock.start);
        copyTail(start);
      }
      result += output;
    }
    cursor = block.end;
  }
  copySource(cursor, requirements.end);
  const suffix = baseline.slice(requirements.end);
  const additions = order.slice(existing.length).map((name) => entries.get(name)!.trimEnd());
  if (additions.length) {
    result += paragraphSeparator(result) + additions.join("\n\n") + (suffix ? "\n\n" : "\n");
  }
  if (suffix && !/[\r\n]$/.test(result)) result += "\n";
  copySource(requirements.end, baseline.length);
  const planned = order.flatMap((name) => {
    const body = entries.get(name);
    return body === undefined ? [] : [{ name, body }];
  });
  return checked(result.trimEnd() === baseline.trimEnd() ? baseline : result, planned);
}

function archiveZone(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  try {
    if (!zone || !/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/.test(zone)) throw new Error();
    return new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions().timeZone;
  } catch {
    throw new Error("The workspace host does not have a usable Archive time zone.");
  }
}

export function archiveDestination(workspace: Workspace, change: string, time = new Date(), zone?: string) {
  return join(dirname(workspace.changeDir), "archive", archiveName(change, time, zone));
}

export async function checkDestination(workspace: Workspace, change: string, time?: Date, zone?: string) {
  const path = archiveDestination(workspace, change, time, zone);
  if (await exists(path)) throw new Error(`OpenSpec archive destination already exists at ${path}.`);
  if (await exists(dirname(path)) && await realpath(dirname(path)) !== dirname(path)) {
    throw new Error("The OpenSpec archive directory resolves outside the pinned planning layout.");
  }
  return path;
}

export async function checkArchiveCalendar(workspace: Workspace, change: string, pinnedZone?: string) {
  const zone = archiveZone(pinnedZone);
  return { destination: await checkDestination(workspace, change, undefined, zone), zone };
}

async function trustedSpecPath(root: string, path: string) {
  if (!inside(root, path)) throw new Error(`Spec path is outside the pinned root: ${path}`);
  for (let parent = path; inside(root, parent); parent = dirname(parent)) {
    if (await exists(parent) && await realpath(parent) !== parent) throw new Error(`Spec path resolves through a symlink: ${parent}`);
    if (parent === root) break;
  }
}

async function writeCapturedTree(root: string, entries: Awaited<ReturnType<typeof readTree>>, bytes: Map<string, Buffer>) {
  await mkdir(root, { recursive: true });
  for (const { path, mode } of entries) {
    const content = bytes.get(path);
    if (!path || !content) throw new Error(`Sync requires regular captured input files at ${path || root}.`);
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, { mode: mode & 0o777, flag: "wx" });
  }
}

function capturedText(bytes: Buffer | undefined, path: string) {
  if (!bytes) return null;
  const text = bytes.toString("utf8");
  if (!Buffer.from(text).equals(bytes)) throw new Error(`Expected a UTF-8 OpenSpec input at ${path}.`);
  return text;
}

async function capturePlanningInputs(workspace: Workspace, retainBytes = true) {
  const specs = join(workspace.planningRoot, "openspec", "specs");
  for (const path of [workspace.changeDir, specs]) await trustedSpecPath(workspace.planningRoot, path);
  const capture = { artifacts: new Map<string, Buffer>(), config: new Map<string, Buffer>(), specs: new Map<string, Buffer>() };
  const [{ artifacts, config, planDigest }, tree] = await Promise.all([
    readPlan(workspace, workspace.changeDir, retainBytes ? capture : undefined),
    readTree(specs, "", retainBytes ? capture.specs : undefined),
  ]);
  const baselineDigest = digest(JSON.stringify(tree));
  return { capture, artifacts, config, tree, specs, planDigest, baselineDigest };
}

async function withPlanCopy<T>(change: string, inputs: Awaited<ReturnType<typeof capturePlanningInputs>>,
  inspect: (workspace: Workspace) => Promise<T>) {
  const { capture, artifacts, config, tree } = inputs;
  // The CLI and Markdown projection both use the bytes that produced the
  // recorded digests. No CLI subprocess resolves the live change or store.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "openspec-loop-projection-")));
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

export async function admitPlan(input: PreflightInput, signal?: AbortSignal, run: Command = command) {
  const selection = { ...input, fromExistingPlan: true };
  const workspace = await resolveWorkspace(selection, signal, run);
  const identity = await directoryIdentity(workspace);
  if (!identity) throw new Error(`No active plan at ${workspace.changeDir}.`);
  const inputs = await capturePlanningInputs(workspace);
  await withPlanCopy(input.change, inputs, async (copy) => {
    try {
      await planStatus(copy, input.change, "unstarted", signal, run);
    } catch (error) {
      if (error instanceof Error) throw new Error(error.message.replaceAll(copy.changeDir, workspace.changeDir), { cause: error });
      throw error;
    }
  });
  const pinned = await resolveWorkspace({ ...selection, provider: undefined }, signal, run);
  if (!sameWorkspace(workspace, pinned)) throw new Error("The selected OpenSpec workspace changed during admission.");
  const current = await capturePlanningInputs(pinned, false);
  if (await directoryIdentity(pinned) !== identity || current.planDigest !== inputs.planDigest ||
      current.baselineDigest !== inputs.baselineDigest) throw new Error("The active plan or main specs changed during admission.");
  return { workspace, handoff: { identity, plan: inputs.planDigest, mainSpecs: inputs.baselineDigest } };
}

type Projection = SyncPlan & { approvedTasks?: { line: number; description: string }[] };

async function prepareProjection(workspace: Workspace, change: string, verified: Pick<Evidence, "plan" | "mainSpecs">,
  taskState: boolean | "unstarted", signal?: AbortSignal, run: Command = command): Promise<Projection | null> {
  const complete = taskState === true;
  const calendar = complete ? await checkArchiveCalendar(workspace, change) : { destination: archiveDestination(workspace, change) };
  const inputs = await capturePlanningInputs(workspace);
  const { capture, tree, specs, planDigest, baselineDigest } = inputs;
  if (planDigest !== verified.plan || baselineDigest !== verified.mainSpecs) return null;
  return withPlanCopy(change, inputs, async (copyWorkspace) => {
    const { changeDir: copy, checkout: scratch } = copyWorkspace;
    const copiedSpecs = join(scratch, "openspec", "specs");
    const tracking = await planStatus(copyWorkspace, change, taskState, signal, run);
    const { deltas } = tracking.omitted ? { deltas: [] } : z.object({
      root: z.object({ path: z.literal(scratch) }),
      deltas: z.array(parsedDelta),
    }).parse(JSON.parse(
      await run("openspec", ["show", change, "--type", "change", "--json", "--deltas-only", "--no-interactive"], scratch, signal),
    ));
    const retirement = parse(capturedText(capture.artifacts.get(".openspec.yaml"), ".openspec.yaml") ?? "")?.retire_capabilities === true;
    const affected = new Set<string>();
    const capabilities = new Set<string>();
    const updates: SpecUpdate[] = [];
    const modes = new Map(tree.map(({ path, mode }) => [path, mode & 0o7777]));
    const creationMode = process.platform === "win32" ? 0o666 : 0o666 & ~process.umask();
    for (const delta of tracking.specs) {
      const capabilityFile = relative(join(copy, "specs"), delta);
      if (basename(capabilityFile) !== "spec.md" || dirname(capabilityFile) === ".") {
        throw new Error(`Unresolved capability spec path ${delta}.`);
      }
      const capability = dirname(capabilityFile).split(sep).join("/");
      const source = capturedText(capture.artifacts.get(join("specs", capabilityFile)), delta);
      if (source === null) throw new Error(`No captured delta for ${capability}.`);
      const path = join(specs, capabilityFile);
      const baseline = capturedText(capture.specs.get(capabilityFile), path);
      const expected = projectSpec(baseline, source, capability, retirement, deltas.filter(({ spec }) => spec === capability));
      updates.push({
        path, delta: join(workspace.changeDir, "specs", capabilityFile), baseline, expected,
        baselineMode: modes.get(capabilityFile),
        creationMode: baseline === null && expected !== null ? creationMode : undefined,
      });
      affected.add(capabilityFile);
      capabilities.add(capability);
    }
    if (deltas.some(({ spec }) => !capabilities.has(spec))) {
      throw new Error("OpenSpec reported operations outside the resolved delta set.");
    }

    const write = updates.find(({ baseline, expected }) => expected !== null && baseline !== expected);
    if (write || (complete && updates.some(({ baseline, expected }) => baseline !== expected))) {
      let rules: string[] | undefined;
      try {
        const instructions = z.object({
          root: z.object({ path: z.literal(scratch) }),
          changeDir: z.literal(copy), changeName: z.literal(change), schemaName: z.literal("spec-driven"),
          artifactId: z.literal("specs"), outputPath: z.literal("specs/**/*.md"),
          skipped: z.literal(false).optional(), rules: z.array(z.string()).optional(),
        }).parse(JSON.parse(await run("openspec", ["instructions", "specs", "--change", change, "--json"], scratch, signal)));
        rules = instructions.rules;
      } catch (error) {
        throw new Error(`Cannot establish OpenSpec specs rules from the captured instructions for ${change}. ${error instanceof Error ? error.message : String(error)}`);
      }
      if (write && rules?.length) {
        throw new Error(`Automatic Sync cannot verify compliance with OpenSpec rules.specs (${rules.length} configured) for ${write.path}.`);
      }
    }

    const inventory = digest(JSON.stringify(tree.filter(({ path }) => !affected.has(path))));
    const plan = { ...calendar, planDigest, baselineDigest, inventory, updates, omitted: tracking.omitted, specRulesChecked: true as const };
    if (taskState === "unstarted") return { ...plan, approvedTasks: tracking.tasks.map(({ line, description }) => ({ line, description })) };
    if (!complete) return plan;

    const retired = updates.filter(({ baseline, expected }) => baseline !== null && expected === null);
    if (retired.length) {
      // Archive checks retirement on the original snapshot. Other operations
      // use Sync's projection rules and are applied to the copy afterwards.
      for (const update of updates) {
        if (!retired.includes(update)) await rm(join(copy, relative(workspace.changeDir, update.delta)));
      }
      await run("openspec", ["archive", change, "--yes", "--json"], scratch, signal);
      for (const { path } of retired) {
        if (await exists(join(copiedSpecs, relative(specs, path)))) throw new Error(`OpenSpec did not confirm retirement for ${path}.`);
      }
    }
    for (const { path, baseline, expected, baselineMode, creationMode } of updates) {
      if (expected === null || expected === baseline) continue;
      const target = join(copiedSpecs, relative(specs, path));
      await mkdir(dirname(target), { recursive: true });
      const mode = baselineMode ?? creationMode;
      if (mode === undefined) throw new Error(`The projected spec has no recorded mode at ${path}.`);
      // Match the writer's replacement semantics even for a read-only baseline.
      await rm(target, { force: true });
      await writeFile(target, expected, { mode: 0o600, flag: "wx" });
      await chmod(target, mode);
    }
    await run("openspec", ["validate", "--specs", "--strict", "--json"], scratch, signal);
    return plan;
  });
}

export function prepareSync(workspace: Workspace, change: string, verified: Pick<Evidence, "plan" | "mainSpecs">,
  signal?: AbortSignal, run?: Command) {
  return prepareProjection(workspace, change, verified, true, signal, run);
}

export async function checkReviewSync(workspace: Workspace, change: string, reviewed: Pick<Evidence, "plan" | "mainSpecs">,
  signal?: AbortSignal, run?: Command, unstarted = false) {
  const plan = await prepareProjection(workspace, change, reviewed, unstarted ? "unstarted" : false, signal, run);
  return plan?.approvedTasks ?? (plan !== null);
}

export async function checkSync(workspace: Workspace, change: string, inventory: string, updates: SpecUpdate[], validate: boolean, signal?: AbortSignal,
  observed?: { mainSpecs: string; stages: SyncStage[] }, pinnedValidation = false) {
  const stages = observed?.stages.map(({ path, token }) => {
    const expected = updates.find((file) => file.path === path)?.expected;
    if (expected == null) throw new Error(`No recorded peer Sync update owns staging for ${path}.`);
    return { path: join(dirname(path), syncStageName(token)), expected };
  });
  const pending = await checkSyncInventory(workspace, syncGuard(inventory, updates), undefined, undefined,
    observed && { mainSpecs: observed.mainSpecs, stages: stages! });
  if (validate) {
    if (pending.length) throw new Error(`Sync has pending main-spec updates: ${pending.join(", ")}.`);
    if (pinnedValidation) await validatePinnedMainSpecs(workspace, signal);
    else await command("openspec", scoped(["validate", "--specs", "--strict", "--json"], workspace.store), workspace.checkout, signal);
  }
  return pending;
}

export async function validatePinnedMainSpecs(workspace: Workspace, signal?: AbortSignal) {
  const listing = JSON.parse(await command("openspec", ["list", "--json"], workspace.planningRoot, signal));
  if (listing.root?.path !== workspace.planningRoot || listing.root.source === "implicit") {
    throw new Error("OpenSpec did not resolve the pinned planning root for strict main-spec validation.");
  }
  await command("openspec", ["validate", "--specs", "--strict", "--json"], workspace.planningRoot, signal);
}

export function checkSyncBaseline(workspace: Workspace, inventory: string, updates: SpecUpdate[], baselineDigest: string) {
  return checkSyncInventory(workspace, syncGuard(inventory, updates), undefined, baselineDigest);
}

export function syncStageName(token: string) {
  return ".openspec-loop-" + token;
}

export async function cleanSyncStages(workspace: Workspace, stages: SyncStage[], updates: SpecUpdate[]) {
  const root = join(workspace.planningRoot, "openspec", "specs");
  for (const { path, token } of stages) {
    const expected = updates.find((update) => update.path === path)?.expected;
    if (expected == null) throw new Error(`No recorded Sync update owns staging for ${path}.`);
    const staged = join(dirname(path), syncStageName(token));
    await trustedSpecPath(root, staged);
    if (!await exists(staged)) continue;
    const info = await lstat(staged);
    const authorized = Buffer.from(expected);
    // A killed writer can leave an empty or partially written exclusive file.
    if (!info.isFile() || info.size > authorized.length || !(await readFile(staged)).equals(authorized.subarray(0, info.size))) {
      throw new Error(`The recorded Sync staging file has unexpected contents: ${staged}.`);
    }
    const current = await lstat(staged);
    if (current.dev !== info.dev || current.ino !== info.ino || current.ctimeMs !== info.ctimeMs || current.size !== info.size) {
      throw new Error(`The recorded Sync staging file changed during recovery: ${staged}.`);
    }
    await rm(staged);
  }
  return true as const;
}

export async function findArchive(workspace: Workspace, change: string, since: number, artifacts: string, destination?: string, signal?: AbortSignal, peer?: boolean) {
  if (await exists(workspace.changeDir)) return null;
  const paths = new Set<string>();
  const end = new Date();
  if (peer) {
    end.setTime(since);
    end.setDate(end.getDate() + 1);
  }
  if (destination !== undefined) {
    const name = basename(destination);
    const day = new Date(`${name.slice(0, 10)}T12:00:00`);
    if (destination !== join(dirname(workspace.changeDir), "archive", name) ||
        (name !== archiveName(change, end) && (Number.isNaN(day.getTime()) || name !== archiveName(change, day)))) {
      throw new Error("The recorded Archive destination is outside the pinned archive layout.");
    }
    paths.add(destination);
  }
  for (const day = new Date(since); day.getTime() <= end.getTime(); day.setDate(day.getDate() + 1)) {
    paths.add(archiveDestination(workspace, change, day));
  }
  paths.add(archiveDestination(workspace, change, end));
  const found: string[] = [];
  const resolvedRoot = dirname(workspace.changeDir);
  if (await realpath(resolvedRoot) !== resolvedRoot) throw new Error("The pinned changes directory changed.");
  for (const path of paths) {
    signal?.throwIfAborted();
    if (await exists(path) && (await lstat(path)).isDirectory() && await realpath(path) === path &&
        digest(JSON.stringify(await readTree(path))) === artifacts) found.push(path);
  }
  if (found.length !== 1) throw new Error("The active change is absent and a unique matching archive could not be established.");
  return found[0];
}
