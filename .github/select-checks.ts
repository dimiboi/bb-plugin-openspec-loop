// Chooses which hosted verification checks a change needs, from the paths it touches and nothing else.
// Run with `node --experimental-strip-types .github/select-checks.ts select|require`.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

export const ALL_CHECKS = [
  "checklist",
  "harness",
  "trial-greeting",
  "trial-decisions",
  "trial-brief-delivery",
  "trial-brief-guidance",
  "trial-revision-within",
  "trial-revision-beyond",
  "trial-revision-delivered",
  "trial-stock-correction",
  "stock-fresh",
  "stock-phase-models",
  "stock-phase-models-no-primary",
  "stock-content",
  "stock-mode",
  "stock-close-apply",
  "stock-close-archive",
  "stock-ownership",
  "stock-retention",
  "stock-stale-release",
  "stock-verify-only",
  "stock-verify-fallback",
  "stock-archive-dispatch",
  "stock-apply-drift",
  "stock-node-free-path",
] as const;

/** Commands inside `checklist`. `full` runs every one in the original order. */
export const CHECKLIST_PARTS = ["unit", "docs-test", "typecheck", "types-check", "docs-archived", "build", "validate"] as const;

export type Selection = { checks: string[]; checklist: string[] };

const docs = (path: string) =>
  /^(README|CONTRIBUTING|PLUGIN_OVERVIEW|AGENTS|CLAUDE)\.md$/.test(path) ||
  /^(docs|openspec\/specs|openspec\/changes)\/.+\.md$/.test(path);
const manifest = (path: string) => path === "package.json" || path === "package-lock.json";
const tsTest = (path: string) => /^tests\/[^/]+\.test\.ts$/.test(path);
const pyTest = (path: string) => /^tests\/test_bb_[^/]+\.py$/.test(path);

export function fullSelection(): Selection {
  return { checks: [...ALL_CHECKS], checklist: ["full"] };
}

/** Union of the checks each path needs. A null, empty or unrecognised list selects everything. */
export function selectChecks(paths: string[] | null): Selection {
  if (!paths || paths.length === 0) return fullSelection();
  const checks = new Set<string>();
  const parts = new Set<string>();
  for (const path of paths) {
    if (docs(path)) {
      ["docs-test", "docs-archived", "validate"].forEach((part) => parts.add(part));
    } else if (manifest(path)) {
      parts.add("full");
      ["stock-fresh", "harness", "trial-greeting"].forEach((check) => checks.add(check));
    } else if (tsTest(path)) {
      ["unit", "typecheck", "docs-archived"].forEach((part) => parts.add(part));
    } else if (pyTest(path)) {
      checks.add("harness");
    } else {
      return fullSelection();
    }
  }
  // The Node suite already runs the docs test.
  if (parts.has("unit")) parts.delete("docs-test");
  if (parts.size > 0) checks.add("checklist");
  return {
    checks: ALL_CHECKS.filter((check) => checks.has(check)),
    checklist: parts.has("full") ? ["full"] : CHECKLIST_PARTS.filter((part) => parts.has(part)),
  };
}

/** Every path changed between the two commits, or null when the comparison cannot be made. */
export function changedPaths(base: string | undefined, head: string | undefined, cwd = "."): string[] | null {
  if (!base || !head || /^0+$/.test(base)) return null;
  try {
    const output = execFileSync("git", ["diff", "--name-only", "-z", "--no-renames", `${base}^{commit}`, `${head}^{commit}`], {
      cwd,
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.toString().split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

type Needs = Record<string, { result?: string } | undefined>;

/** Problems that keep the aggregate from passing: a bad selection, or a result that differs from what was selected. */
export function verifyResults(selection: Selection | null, needs: Needs): string[] {
  const problems: string[] = [];
  if (needs.select?.result !== "success") problems.push(`selection ${needs.select?.result ?? "missing"}`);
  const { checks, checklist: parts } = selection ?? { checks: [], checklist: [] };
  if (!Array.isArray(checks) || !checks.length || new Set(checks).size !== checks.length ||
      checks.some((check) => !(ALL_CHECKS as readonly string[]).includes(check))) {
    problems.push("selection invalid");
    return problems;
  }
  const full = parts.length === 1 && parts[0] === "full";
  if (checks.includes("checklist") !== (parts.length > 0) ||
      (!full && parts.some((part) => !(CHECKLIST_PARTS as readonly string[]).includes(part)))) {
    problems.push("checklist selection invalid");
  }
  for (const check of ALL_CHECKS) {
    const result = needs[check]?.result;
    const expected = checks.includes(check) ? "success" : "skipped";
    if (result !== expected) problems.push(`${check} ${result ?? "missing"}, expected ${expected}`);
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const command = process.argv[2];
  if (command === "select") {
    const selection = selectChecks(changedPaths(process.env.BASE_SHA, process.env.HEAD_SHA));
    const lines = `checks=${JSON.stringify(selection.checks)}\nchecklist=${selection.checklist.join(" ")}\n`;
    process.stdout.write(lines);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
  } else if (command === "require") {
    let selection: Selection | null = null;
    try {
      const parts = process.env.CHECKLIST_PARTS;
      selection = { checks: JSON.parse(process.env.CHECKS ?? ""), checklist: parts ? parts.split(" ") : [] };
    } catch {}
    const problems = verifyResults(selection, JSON.parse(process.env.NEEDS ?? "{}"));
    if (problems.length > 0) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
  } else {
    console.error("Usage: select-checks.ts select|require");
    process.exit(2);
  }
}
