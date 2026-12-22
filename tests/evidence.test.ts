import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { digest, planStatus, snapshot } from "../src/host-evidence.ts";
import { command, resolveWorkspace } from "../src/host-workspace.ts";
import { archiveDestination } from "../src/native-closeout.ts";
import { gitExclusions } from "../src/evidence-reader.ts";
import type { Workspace } from "../src/host-contract.ts";
import { workspaceContains } from "../src/workspace-paths.ts";

test("store paths use workspace-host containment for drive, UNC and POSIX roots", () => {
  const windows = "C:\\Work\\store";
  assert.ok(workspaceContains(windows, "c:/work/store"));
  assert.ok(workspaceContains(windows, "C:\\Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "C:\\Work\\store-other\\src"));
  assert.ok(!workspaceContains(windows, "C:\\Work\\store\\..\\side"));
  assert.ok(!workspaceContains(windows, "D:\\Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "C:Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "\\Work\\store\\src"));

  const unc = "\\\\server\\share\\store";
  assert.ok(workspaceContains(unc, "//server/share/store/src"));
  assert.ok(!workspaceContains(unc, "\\\\server\\other\\store\\src"));

  const posix = "/work/store";
  assert.ok(workspaceContains(posix, "/work/store"));
  assert.ok(workspaceContains(posix, "/work/store/..cache"));
  assert.ok(!workspaceContains(posix, "/work/Store/src"));
  assert.ok(!workspaceContains(posix, "C:\\work\\store\\src"));
});

test("Git literal exclusions accept Windows separators and preserve POSIX backslashes", async (t) => {
  const checkout = await mkdtemp(join(tmpdir(), "bb-loop-exclude-"));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const specs = join(checkout, "openspec", "specs");
  await mkdir(specs, { recursive: true });
  const spec = join(specs, "tracked.md");
  await writeFile(spec, "baseline");
  await writeFile(join(checkout, "implementation"), "baseline");
  await command("git", ["add", "."], checkout);
  await writeFile(spec, "authorized update");
  const args = ["diff", "--name-only", ...gitExclusions(["openspec\\specs"], "\\")];
  assert.equal(await command("git", args, checkout), "");
  await writeFile(join(checkout, "implementation"), "other edit");
  assert.equal(await command("git", args, checkout), "implementation\n");
  assert.equal(gitExclusions(["literal\\name"], "/").at(-1), ":(top,literal,exclude)literal\\name");
});

async function initEvidence(checkout: string) {
  await command("git", ["init", "-q"], checkout);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "fixture"], checkout);
}

test("host evidence covers staged, unstaged, untracked, missing and store-resident inputs", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-evidence-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "code");
  const planningRoot = join(root, "plan");
  const changeDir = join(planningRoot, "openspec", "changes", "example");
  const specsDir = join(planningRoot, "openspec", "specs");
  await Promise.all([mkdir(checkout), mkdir(changeDir, { recursive: true }), mkdir(specsDir, { recursive: true })]);
  await command("git", ["init", "-q"], checkout);
  await writeFile(join(checkout, "tracked"), "original\n");
  await command("git", ["add", "."], checkout);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture"], checkout);
  const taskRun: typeof command = async (file, args) => {
    assert.equal(file, "openspec");
    assert.deepEqual(args.slice(0, 2), ["instructions", "apply"]);
    const taskPath = join(changeDir, "tasks.md");
    const source = await readFile(taskPath, "utf8");
    const tasks = source.split("\n").flatMap((line, index) => {
      const marker = /^(\s*(?:[-*+]|\d{1,9}[.)])\s*)\[([ xX])\]/.exec(line);
      return marker ? [{ line: index + 1, done: marker[2].toLowerCase() === "x",
        description: line.slice(marker[0].length), sourcePath: taskPath }] : [];
    });
    return JSON.stringify({ state: "ready", taskTrackingConfigured: true,
      progress: { total: tasks.length, remaining: tasks.filter((task) => !task.done).length },
      contextFiles: { tasks: [taskPath] }, tasks });
  };
  await writeFile(join(changeDir, "tasks.md"), "- [ ] check one\n\n```\n- [A] literal\n```\n");
  const workspace = { checkout, planningRoot, changeDir };
  const initial = await snapshot(workspace, undefined, undefined, taskRun);
  await writeFile(join(changeDir, "tasks.md"), "- [x] check one\n\n```\n- [A] literal\n```\n");
  const checked = await snapshot(workspace, undefined, undefined, taskRun);
  assert.equal(checked.meaning, initial.meaning);
  assert.deepEqual(checked.completedTasks, ["- [x] check one"]);
  assert.notEqual(checked.plan, initial.plan);
  await writeFile(join(changeDir, "tasks.md"), "- [x] check one\n\n```\n- [B] literal\n```\n");
  assert.notEqual((await snapshot(workspace, undefined, undefined, taskRun)).meaning, initial.meaning);
  await writeFile(join(checkout, "tracked"), "staged\n");
  await command("git", ["add", "."], checkout);
  const staged = await snapshot(workspace, undefined, undefined, taskRun);
  assert.notEqual(staged.implementation, initial.implementation);
  await writeFile(join(checkout, "tracked"), "unstaged\n");
  const unstaged = await snapshot(workspace, undefined, undefined, taskRun);
  assert.notEqual(unstaged.implementation, staged.implementation);
  await writeFile(join(checkout, "new"), "untracked\n");
  const newFile = await snapshot(workspace, undefined, undefined, taskRun);
  assert.notEqual(newFile.implementation, unstaged.implementation);
  await rm(join(checkout, "tracked"));
  const removed = await snapshot(workspace, undefined, undefined, taskRun);
  assert.notEqual(removed.implementation, newFile.implementation);
  await writeFile(join(specsDir, "baseline.txt"), "baseline unrelated to Git\n");
  const storeEdit = await snapshot(workspace, undefined, undefined, taskRun);
  assert.notEqual(storeEdit.full, removed.full);
  assert.notEqual(storeEdit.mainSpecs, removed.mainSpecs);
  assert.equal(storeEdit.implementation, removed.implementation);
  const archive = archiveDestination(workspace, "example");
  await mkdir(join(planningRoot, "openspec", "changes", "archive"));
  await rename(changeDir, archive);
  const afterMove = await snapshot(workspace, archive);
  assert.equal(afterMove.plan, storeEdit.plan);
  await writeFile(join(specsDir, "baseline.txt"), "late store edit\n");
  const drift = await snapshot(workspace, archive);
  assert.notEqual(drift.mainSpecs, afterMove.mainSpecs);
});

test("a preflighted checkout with unborn HEAD captures staged and untracked files", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-unborn-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await command("git", ["init", "-q"], checkout);
  for (const folder of ["changes", "specs"]) await mkdir(join(checkout, "openspec", folder), { recursive: true });
  const workspace = await resolveWorkspace({ cwd: checkout, change: "fixture" });
  const empty = await snapshot(workspace);
  assert.deepEqual(empty.gitStatus, [{ root: checkout, status: "" }]);

  await writeFile(join(checkout, "staged.txt"), "first version\n");
  await command("git", ["add", "staged.txt"], checkout);
  const staged = await snapshot(workspace);
  assert.notEqual(staged.implementation, empty.implementation);
  assert.notEqual(staged.index, empty.index);

  await writeFile(join(checkout, "untracked.txt"), "uncommitted file\n");
  const untracked = await snapshot(workspace);
  assert.notEqual(untracked.implementation, staged.implementation);
  assert.equal(untracked.index, staged.index);
  assert.deepEqual(untracked.gitStatus, [{ root: checkout, status: "A  staged.txt\n?? untracked.txt" }]);
});

test("snapshot reports full status for each distinct checkout containing a managed root", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-repository-status-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "implementation");
  const repository = join(root, "planning");
  await Promise.all([checkout, repository].map(async (path) => {
    await mkdir(path);
    await command("git", ["init", "-q"], path);
  }));
  const planningRoot = join(repository, "store");
  const changeDir = join(planningRoot, "openspec", "changes", "fixture");
  const archive = join(planningRoot, "openspec", "changes", "archive", "fixture");
  const specs = join(planningRoot, "openspec", "specs");
  await Promise.all([archive, specs].map((path) => mkdir(path, { recursive: true })));
  await writeFile(join(specs, "main.md"), "staged spec\n");
  await command("git", ["add", "-A"], repository);
  await writeFile(join(specs, "main.md"), "unstaged spec\n");
  await writeFile(join(archive, "proposal.md"), "archived proposal\n");
  await writeFile(join(repository, "readme.txt"), "outside the registered store\n");
  const evidence = await snapshot({ checkout, planningRoot, changeDir }, archive);
  assert.deepEqual(evidence.gitStatus, [
    { root: checkout, status: "" },
    { root: repository, status: "AM store/openspec/specs/main.md\n?? readme.txt\n?? store/openspec/changes/archive/fixture/proposal.md" },
  ]);

  for (const store of [join(checkout, "nested-store"), join(root, "plain-store")]) {
    await mkdir(store);
    const { gitStatus } = await snapshot({ checkout, planningRoot: store, changeDir: join(store, "openspec", "changes", "fixture") });
    assert.deepEqual(gitStatus, [{ root: checkout, status: "" }]);
  }
});

test("main-spec index evidence hashes the same staged records in both checkout layouts", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-mixed-layout-index-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const planningRoot = join(root, "store");
  const checkout = join(root, "implementation");
  const specs = join(planningRoot, "openspec", "specs");
  await Promise.all([mkdir(specs, { recursive: true }), mkdir(checkout)]);
  for (const repository of [planningRoot, checkout]) await command("git", ["init", "-q"], repository);
  const path = join(specs, "main.md");
  await writeFile(path, "Staged main spec\n");
  await writeFile(join(planningRoot, "openspec", "specs-extra"), "An unrelated path with the same prefix\n");
  await command("git", ["add", "."], planningRoot);

  const local = { checkout: planningRoot, planningRoot, changeDir: join(planningRoot, "openspec", "changes", "fixture") };
  const external = { ...local, checkout, store: "fixture-store" };
  const [localEvidence, externalEvidence] = await Promise.all([snapshot(local), snapshot(external)]);
  const records = await command("git", ["ls-files", "--stage", "-z", "--", ":(top,literal)openspec/specs"], planningRoot);
  assert.equal(localEvidence.mainSpecsIndex, digest(planningRoot + "\0" + records));
  assert.equal(localEvidence.mainSpecsIndex, externalEvidence.mainSpecsIndex);
});

test("an unrelated deinitialized submodule records its absent worktree and indexed commit", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-deinitialized-gitlink-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const source = join(root, "source");
  for (const path of [checkout, source]) {
    await mkdir(path);
    await initEvidence(path);
  }
  for (const folder of ["changes", "specs"]) await mkdir(join(checkout, "openspec", folder), { recursive: true });
  const module = "vendor/library";
  await command("git", ["-c", "protocol.file.allow=always", "submodule", "add", source, module], checkout);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "submodule"], checkout);
  await command("git", ["submodule", "deinit", "--", module], checkout);
  const workspace = await resolveWorkspace({ cwd: checkout, change: "fixture" });
  const absent = await snapshot(workspace);
  assert.equal(absent.gitStatus[0].status, "");

  const recorded = (await command("git", ["rev-parse", "HEAD"], source)).trim();
  const otherCommit = "a".repeat(recorded.length);
  await command("git", ["update-index", "--cacheinfo", `160000,${otherCommit},${module}`], checkout);
  assert.notEqual((await snapshot(workspace)).implementation, absent.implementation);
  await command("git", ["update-index", "--cacheinfo", `160000,${recorded},${module}`], checkout);
  assert.equal((await snapshot(workspace)).full, absent.full);

  await command("git", ["-c", "protocol.file.allow=always", "submodule", "update", "--init", "--", module], checkout);
  const initialized = await snapshot(workspace);
  assert.equal(initialized.gitStatus[0].status, "");
  assert.equal(initialized.index, absent.index);
  assert.notEqual(initialized.implementation, absent.implementation);
  await command("git", ["submodule", "deinit", "--", module], checkout);
  assert.equal((await snapshot(workspace)).full, absent.full);
});
