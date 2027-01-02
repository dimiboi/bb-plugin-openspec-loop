import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parse } from "yaml";
import { ALL_CHECKS, changedPaths, fullSelection, selectChecks, verifyResults } from "../.github/select-checks.ts";

const root = join(import.meta.dirname, "..");
const all = [...ALL_CHECKS];

test("documentation alone selects the documentation checks", () => {
  for (const path of ["README.md", "CONTRIBUTING.md", "PLUGIN_OVERVIEW.md", "AGENTS.md", "CLAUDE.md", "docs/reference/status.md",
    "openspec/specs/openspec-change-loop/spec.md", "openspec/changes/example/tasks.md"]) {
    assert.deepEqual(selectChecks([path]), { checks: ["checklist"], checklist: ["docs-test", "docs-archived", "validate"] }, path);
  }
});

test("edits confined to tests select the matching suite", () => {
  assert.deepEqual(selectChecks(["tests/docs.test.ts"]), { checks: ["checklist"], checklist: ["unit", "typecheck", "docs-archived"] });
  assert.deepEqual(selectChecks(["tests/test_bb_trial.py"]), { checks: ["harness"], checklist: [] });
});

test("both package files run the same checks", () => {
  const expected = { checks: ["checklist", "harness", "trial-greeting", "stock-fresh"], checklist: ["full"] };
  assert.deepEqual(selectChecks(["package.json"]), expected);
  assert.deepEqual(selectChecks(["package-lock.json"]), expected);
  assert.deepEqual(selectChecks(["package.json", "package-lock.json"]), expected);
});

test("mixed changes combine checks and run each part once", () => {
  assert.deepEqual(selectChecks(["docs/a.md", "tests/docs.test.ts"]), {
    checks: ["checklist"],
    checklist: ["unit", "typecheck", "docs-archived", "validate"],
  });
  assert.deepEqual(selectChecks(["docs/a.md", "tests/test_bb_trial.py"]), {
    checks: ["checklist", "harness"],
    checklist: ["docs-test", "docs-archived", "validate"],
  });
  assert.deepEqual(selectChecks(["README.md", "package.json"]), {
    checks: ["checklist", "harness", "trial-greeting", "stock-fresh"],
    checklist: ["full"],
  });
});

test("anything else selects the full suite", () => {
  for (const path of ["src/loop.ts", "host.ts", "skills/openspec-loop/SKILL.md", "tests/fixtures/workflow-harness.ts",
    "tests/bb_trial.py", "tests/stock-integration.py", "tests/nested/a.test.ts", ".github/verify.sh", ".github/workflows/verify.yml",
    "tsconfig.json", "docs/diagram.png", "openspec/changes/example/.openspec.yaml", "unknown.txt"]) {
    assert.deepEqual(selectChecks([path]), fullSelection(), path);
    assert.deepEqual(selectChecks(["README.md", path]), fullSelection(), `README.md with ${path}`);
  }
  assert.deepEqual(fullSelection().checks, all);
  assert.equal(all.length, 25);
});

test("an empty or unavailable comparison selects the full suite", () => {
  assert.deepEqual(selectChecks([]), fullSelection());
  assert.deepEqual(selectChecks(null), fullSelection());
});

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args], { cwd }).toString().trim();
}

function commit(cwd: string, files: Record<string, string | null>) {
  for (const [file, content] of Object.entries(files)) {
    if (content === null) git(cwd, "rm", "-q", file);
    else {
      mkdirSync(join(cwd, file, ".."), { recursive: true });
      writeFileSync(join(cwd, file), content);
      git(cwd, "add", file);
    }
  }
  git(cwd, "commit", "-q", "-m", "fixture");
  return git(cwd, "rev-parse", "HEAD");
}

test("the whole candidate is compared, not its last commit", () => {
  const cwd = mkdtempSync(join(tmpdir(), "ci-selection-"));
  try {
    git(cwd, "init", "-q");
    const base = commit(cwd, { "README.md": "a", "src/loop.ts": "a", "docs/a.md": "a", "src/other.ts": "a" });
    // Code, then docs: the last commit alone looks like documentation.
    commit(cwd, { "src/loop.ts": "b" });
    const later = commit(cwd, { "docs/a.md": "b" });
    assert.deepEqual(selectChecks(changedPaths(base, later, cwd)), fullSelection());
    // A deletion of code is a change to code.
    const deleted = commit(cwd, { "src/loop.ts": null });
    assert.deepEqual(selectChecks(changedPaths(later, deleted, cwd)), fullSelection());
    // A move between docs and code contributes both paths.
    git(cwd, "mv", "src/other.ts", "docs/other.md");
    git(cwd, "commit", "-q", "-m", "move");
    const head = git(cwd, "rev-parse", "HEAD");
    assert.deepEqual(changedPaths(deleted, head, cwd)?.sort(), ["docs/other.md", "src/other.ts"]);
    assert.deepEqual(selectChecks(changedPaths(deleted, head, cwd)), fullSelection());
    // A documentation-only span stays reduced.
    const docsOnly = commit(cwd, { "docs/c.md": "a" });
    assert.deepEqual(selectChecks(changedPaths(head, docsOnly, cwd)), selectChecks(["docs/c.md"]));
    // Paths with spaces and newlines stay data.
    const odd = commit(cwd, { "docs/a b\nc.md": "a" });
    assert.deepEqual(changedPaths(docsOnly, odd, cwd), ["docs/a b\nc.md"]);
    // Identical commits, unknown commits and a missing base are not comparable.
    assert.deepEqual(changedPaths(odd, odd, cwd), []);
    assert.equal(changedPaths("f".repeat(40), odd, cwd), null);
    assert.equal(changedPaths("0".repeat(40), odd, cwd), null);
    assert.equal(changedPaths(undefined, odd, cwd), null);
    assert.deepEqual(selectChecks(changedPaths(odd, odd, cwd)), fullSelection());
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

const ok = (names: string[]) =>
  Object.fromEntries([["select", { result: "success" }], ...all.map((check) => [check, { result: names.includes(check) ? "success" : "skipped" }])]);

test("the aggregate accepts full and reduced runs", () => {
  assert.deepEqual(verifyResults({ checks: all, checklist: ["full"] }, ok(all)), []);
  assert.deepEqual(verifyResults({ checks: ["checklist"], checklist: ["unit"] }, ok(["checklist"])), []);
});

test("the aggregate rejects a bad selection and unexpected results", () => {
  const reduced = { checks: ["checklist", "harness"], checklist: ["unit"] };
  const base = ok(reduced.checks);
  assert.ok(verifyResults(reduced, { ...base, select: { result: "failure" } }).length > 0);
  assert.ok(verifyResults(reduced, { ...base, select: undefined }).length > 0);
  assert.ok(verifyResults(null, base).length > 0);
  assert.ok(verifyResults({ checks: ["bogus"], checklist: [] }, base).length > 0);
  for (const result of ["failure", "cancelled", "skipped"]) {
    assert.ok(verifyResults(reduced, { ...base, harness: { result } }).length > 0, `selected ${result}`);
  }
  assert.ok(verifyResults(reduced, { ...base, harness: undefined }).length > 0, "selected missing");
  assert.ok(verifyResults(reduced, { ...base, "stock-fresh": { result: "success" } }).length > 0, "unselected ran");
  assert.ok(verifyResults(reduced, { ...base, "stock-fresh": { result: "failure" } }).length > 0, "unselected failed");
  const failed = { ...ok(all), "trial-decisions": { result: "failure" } };
  assert.deepEqual(verifyResults({ checks: all, checklist: ["full"] }, failed), ["trial-decisions failure, expected success"]);
});

test("the aggregate command fails on a bad selection and passes a good one", () => {
  const run = (checks: string, needs: unknown, parts = "full") =>
    spawnSync(process.execPath, ["--disable-warning=ExperimentalWarning", "--experimental-strip-types", ".github/select-checks.ts", "require"],
      { cwd: root, env: { ...process.env, CHECKS: checks, CHECKLIST_PARTS: parts, NEEDS: JSON.stringify(needs) }, stdio: "pipe" }).status;
  assert.equal(run(JSON.stringify(all), ok(all)), 0);
  assert.equal(run('["harness"]', ok(["harness"]), ""), 0);
  assert.equal(run("[]", ok([]), ""), 1);
  assert.equal(run('["checklist"]', ok(["checklist"]), "bogus"), 1);
  assert.equal(run('["checklist"]', ok(["checklist"]), ""), 1);
  assert.equal(run('["checklist","checklist"]', ok(["checklist"]), "unit"), 1);
  assert.equal(run("", ok(all)), 1);
  assert.equal(run("not json", ok(all)), 1);
  assert.equal(run(JSON.stringify(all), { ...ok(all), select: { result: "failure" } }), 1);
});

const workflow = parse(readFileSync(join(root, ".github/workflows/verify.yml"), "utf8"));

test("the workflow keeps every required name and triggers unconditionally", () => {
  assert.deepEqual(workflow.on, { pull_request: null, push: { branches: ["main"] } });
  for (const check of all) {
    const job = workflow.jobs[check];
    assert.equal(job.name, check);
    assert.equal(job.needs, "select");
    assert.equal(job.if, `\${{ contains(fromJSON(needs.select.outputs.checks), '${check}') }}`);
    assert.deepEqual(job.steps, workflow.jobs.checklist.steps, check);
  }
  const jobs = Object.keys(workflow.jobs);
  assert.deepEqual(jobs.filter((name) => !all.includes(name as never)).sort(), ["required", "select"]);
  assert.equal(workflow.jobs.required.name, "Repository verification");
  assert.equal(workflow.jobs.required.if, "always()");
  assert.equal(workflow.jobs.required.steps.at(-1).env.CHECKLIST_PARTS, "${{ needs.select.outputs.checklist }}");
  assert.deepEqual([...workflow.jobs.required.needs].sort(), ["select", ...all].sort());
});

test("hosted jobs run the existing isolated command with the selected checklist scope", () => {
  const run = workflow.jobs.harness.steps.find((step: { name?: string }) => step.name === "Run verification");
  assert.equal(run.run, 'bash .github/verify-isolated.sh "$CHECK"');
  assert.equal(run.env.CHECK, "${{ github.job }}");
  assert.equal(run.env.CHECKLIST_PARTS, "${{ needs.select.outputs.checklist }}");
  assert.match(readFileSync(join(root, ".github/verify-isolated.sh"), "utf8"), /CHECKLIST_PARTS="\$\{CHECKLIST_PARTS:-full\}"/);
  const select = workflow.jobs.select;
  assert.equal(select.steps[0].with["fetch-depth"], 0);
  const env = select.steps.find((step: { id?: string }) => step.id === "select").env;
  assert.match(env.BASE_SHA, /pull_request\.base\.sha/);
  assert.match(env.BASE_SHA, /github\.event\.before/);
  assert.equal(env.HEAD_SHA, "${{ github.sha }}");
  assert.equal(workflow.permissions.contents, "read");
});

function checklistCommands(parts?: string) {
  const dir = mkdtempSync(join(tmpdir(), "ci-commands-"));
  try {
    const log = join(dir, "log");
    for (const name of ["bb", "openspec", "npm", "node"]) {
      const file = join(dir, name);
      writeFileSync(file, `#!/bin/sh\nif [ "$1" = -v ]; then echo "v$(cat "${root}/.node-version")"; exit 0; fi\necho "${name} $*" >> "${log}"\n`);
      chmodSync(file, 0o755);
    }
    const env = { ...process.env, PATH: `${dir}:${process.env.PATH}` } as Record<string, string | undefined>;
    if (parts === undefined) delete env.CHECKLIST_PARTS;
    else env.CHECKLIST_PARTS = parts;
    const result = spawnSync("bash", [".github/verify.sh", "checklist"], { cwd: root, env, stdio: "pipe" });
    assert.equal(result.status, 0, result.stderr.toString());
    return readFileSync(log, "utf8").trim().split("\n").filter((line) => !/--version$/.test(line));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the checklist runs every command unless narrowed", () => {
  const full = ["npm test", "npm run typecheck", "bb plugin types --check", "npm run test:docs:archived", "bb plugin build",
    "openspec validate --all --strict"];
  assert.deepEqual(checklistCommands(), full);
  assert.deepEqual(checklistCommands("full"), full);
  assert.throws(() => checklistCommands("bogus"), /Unknown checklist part/);
});

test("documentation alone omits the unit suite, build and trials", () => {
  const commands = checklistCommands("docs-test docs-archived validate");
  assert.deepEqual(commands, [
    "node --disable-warning=ExperimentalWarning --experimental-strip-types --test tests/docs.test.ts",
    "npm run test:docs:archived",
    "openspec validate --all --strict",
  ]);
});

test("a test edit runs the suite, type check and archived documentation only", () => {
  assert.deepEqual(checklistCommands("unit typecheck docs-archived"), ["npm test", "npm run typecheck", "npm run test:docs:archived"]);
});

test("the hosted table and commands in the contributor guide match the selector", () => {
  const guide = readFileSync(join(root, "CONTRIBUTING.md"), "utf8");
  for (const check of ["stock-fresh", "harness", "trial-greeting"]) assert.ok(guide.includes(`\`${check}\``), check);
  assert.ok(guide.includes("select-checks.ts"));
});
