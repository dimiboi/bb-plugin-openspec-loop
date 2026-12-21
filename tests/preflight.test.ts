import { workspaceEvidence } from "../src/evidence-reader.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cp, mkdir, readFile, mkdtemp, readdir, realpath, rename, rm, rmdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { ClaimKeys, PreflightInput } from "../src/host-contract.ts";
import { admitPlan } from "../src/native-closeout.ts";
import { planStatus, snapshot } from "../src/host-evidence.ts";
import { type Command, command, confirmWritable, nativeSkillOrigin, resolveOpenSpec, resolvePlanningWorkspace, resolveWorkspace } from "../src/host-workspace.ts";

async function tempFixture(t: TestContext) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "bb-openspec-preflight-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  for (const variable of ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    const before = process.env[variable];
    process.env[variable] = join(temp, "global");
    t.after(() => {
      if (before === undefined) delete process.env[variable];
      else process.env[variable] = before;
    });
  }
  return temp;
}

async function addPlanningRoot(root: string) {
  await mkdir(join(root, "openspec", "changes"), { recursive: true });
  await mkdir(join(root, "openspec", "specs"), { recursive: true });
  await writeFile(join(root, "openspec", "config.yaml"), "schema: spec-driven\n");
}

const declared = [{ id: "unit", command: "true", timeoutMs: 1000 }];
const writeDeclaration = (root: string, contents: unknown = { checks: declared }) =>
  writeFile(join(root, "openspec-loop.json"), typeof contents === "string" ? contents : JSON.stringify(contents));

async function createRepo(root: string, planning = false) {
  await mkdir(root, { recursive: true });
  await command("git", ["init", "--quiet"], root);
  if (planning) await addPlanningRoot(root);
}

const commit = (cwd: string) => command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
  "commit", "--allow-empty", "-qm", "fixture"], cwd);
async function gitlink(cwd: string, source: string, path: string) {
  await rmdir(join(cwd, path)).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
  await command("git", ["-c", "protocol.file.allow=always", "submodule", "add", source, path], cwd);
}

async function assertOverlap(input: PreflightInput, link: string, affected: string) {
  await assert.rejects(resolveWorkspace(input), (error: Error) => {
    assert.match(error.message, /overlaps Git submodule/);
    assert.ok(error.message.includes(link), error.message);
    assert.ok(error.message.includes(affected), error.message);
    return true;
  });
}

test("host preflight resolves the checkout and registered store without writing the workspace", async (t) => {
  const temp = await tempFixture(t);
  const run = command;
  const checkout = join(temp, "checkout");
  await createRepo(checkout, true);
  const change = "test-loop";
  const local = await resolveWorkspace({ cwd: checkout, change }, undefined, run);
  assert.equal(local.checkout, checkout);
  assert.equal(local.planningRoot, checkout);
  assert.equal(await confirmWritable(local, [checkout], false), true);
  await mkdir(local.changeDir);
  // A plan already on disk is the expected state: resolution succeeds.
  assert.equal((await resolveWorkspace({ cwd: checkout, change }, undefined, run)).changeDir, local.changeDir);
  await rm(local.changeDir, { recursive: true });
  await writeFile(join(checkout, "openspec", "config.yaml"), "schema: custom\n");
  await assert.rejects(resolveWorkspace({ cwd: checkout, change }, undefined, run), /schema custom/);
  assert.deepEqual(await readdir(join(checkout, "openspec", "changes")), []);
  await assert.rejects(resolveWorkspace({ cwd: checkout, change }, undefined, async () => {
    throw new Error("OpenSpec is unavailable on the environment host");
  }), /unavailable on the environment host/);

  const store = join(temp, "store-one");
  const other = join(temp, "store-two");
  for (const [id, path] of [["one", store], ["two", other]]) {
    await createRepo(path, true);
    await run("openspec", ["store", "register", path, "--id", id, "--yes", "--json"], temp);
  }
  const implementation = join(temp, "code");
  await createRepo(implementation, false);
  await assert.rejects(resolveWorkspace({ cwd: implementation, change }, undefined, run), /Registered stores: one, two/);
  await assert.rejects(resolveWorkspace({ cwd: implementation, change, store: "one" }, undefined, run), /explicitly select/);
  const stored = await resolveWorkspace({ cwd: implementation, change, store: "one", checkout: implementation }, undefined, run);
  assert.equal(stored.planningRoot, store);
  assert.equal(stored.store, "one");
  await assert.rejects(confirmWritable(stored, [implementation], false), (error: Error) => {
    assert.match(error.message, /writable scope does not include .*store-one/);
    assert.ok(error.message.includes(`Reported roots: ${implementation}.`));
    return true;
  });
  await assert.rejects(confirmWritable(stored, [], false), (error: Error) => {
    assert.match(error.message, /writable scope does not include .*code/);
    assert.match(error.message, /Reported roots: none\./);
    return true;
  });
  assert.equal(await confirmWritable(stored, [implementation, store], false), true);

  const declaration = join(temp, "declared");
  const nested = join(declaration, "other-checkout");
  await createRepo(nested, false);
  await mkdir(join(declaration, "openspec"));
  await writeFile(join(declaration, "openspec", "config.yaml"), "store: one\n");
  await assert.rejects(resolveWorkspace({ cwd: nested, change, checkout: nested }, undefined, run), /declares implementation.*differs/);
  await createRepo(declaration, false);
  assert.equal((await resolveWorkspace({ cwd: declaration, change }, undefined, run)).planningRoot, store);
  assert.deepEqual(await readdir(join(store, "openspec", "changes")), []);
  assert.deepEqual(await readdir(join(implementation)), [".git"]);
});

test("claim identity collapses a symlink and distinguishes a linked Git worktree", async t => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "primary");
  const linked = join(temp, "linked");
  const alias = join(temp, "alias");
  await createRepo(checkout, true);
  await commit(checkout);
  await command("git", ["worktree", "add", "--detach", linked], checkout);
  await addPlanningRoot(linked);
  await symlink(checkout, alias, "junction");
  const change = "reserved";
  const primary = await resolveWorkspace({ cwd: checkout, change });
  await mkdir(primary.changeDir);
  const identify = (cwd: string) => resolveWorkspace({ cwd, change }, undefined, command, undefined, true);
  assert.deepEqual(await identify(alias), primary);
  assert.equal((await identify(linked)).checkout, linked);
  assert.deepEqual(await resolveWorkspace({ cwd: alias, change }), primary);
});

test("Git checkout roots preserve filename whitespace and still reject a mismatched root", async (t) => {
  const temp = await tempFixture(t);
  const ordinary = join(temp, "Research checkout");
  await createRepo(ordinary, true);
  assert.equal((await resolveWorkspace({ cwd: ordinary, change: "fixture" })).checkout, ordinary);
  await assert.rejects(resolveWorkspace({ cwd: join(ordinary, "openspec"), change: "fixture" }), /root of its checkout/);
  await assert.rejects(resolveWorkspace({ cwd: ordinary, checkout: temp, change: "fixture" }), /checkout differs/);

  if (process.platform === "win32") return;
  for (const [label, suffix] of [["space", " "], ["tab and newline", "\t\n"]]) {
    await t.test(`preflight preserves a trailing ${label}`, async () => {
      const checkout = ordinary + suffix;
      await createRepo(checkout, true);
      const local = await resolveWorkspace({ cwd: checkout, change: "fixture" });
      assert.equal(local.checkout, checkout);
      assert.equal(local.planningRoot, checkout);
    });
  }
  const store = ordinary + "\r";
  await createRepo(store, true);
  await t.test("planning evidence preserves a carriage return before Git's LF", async () => {
    assert.equal(await workspaceEvidence.repositoryRoot(join(store, "openspec")), store);
  });
});

test("preflight rejects linked OpenSpec configs in a checkout or a registered store", async (t) => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "checkout");
  await createRepo(checkout, true);
  const target = join(temp, "policy.yaml");
  const config = join(checkout, "openspec", "config.yaml");
  await rename(config, target);
  await symlink(target, config);
  await assert.rejects(resolveWorkspace({ cwd: checkout, change: "fixture" }, undefined, async (file, ...args) => {
    assert.equal(file, "git", "The local config should be checked before calling OpenSpec.");
    return command(file, ...args);
  }), /OpenSpec config must be a regular file.*config.yaml/);
  await rm(config);
  await rename(target, config);

  const store = join(temp, "store");
  await addPlanningRoot(store);
  await command("openspec", ["store", "register", store, "--id", "linked", "--yes", "--json"], checkout);
  const storeConfig = join(store, "openspec", "config.yml");
  await symlink(config, storeConfig);
  await assert.rejects(resolveWorkspace({ cwd: checkout, checkout, store: "linked", change: "fixture" }),
    /OpenSpec config must be a regular file.*config.yml/);
});

test("preflight and concurrent snapshots handle Git inventories above 8 MiB", { timeout: 120_000 }, async (t) => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "checkout");
  await createRepo(checkout, true);
  const git = (args: string[], input?: string) => {
    const result = spawnSync("git", args, { cwd: checkout, input, maxBuffer: 32 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr?.toString() ?? String(result.error));
    return result.stdout;
  };
  const object = git(["hash-object", "-w", "--stdin"], "fixture\n").toString().trim();
  const paths = Array.from({ length: 38_000 }, (_, index) =>
    `tracked/${Math.floor(index / 1000)}/${"x".repeat(216)}-${index}.txt`);
  git(["update-index", "-z", "--index-info"], paths.map((path) => `100644 ${object}\t${path}\0`).join(""));
  git(["checkout-index", "--all"]);
  await command("git", ["add", "openspec/config.yaml"], checkout);
  await commit(checkout);
  const oldLimit = 8 * 1024 * 1024;
  assert.ok(git(["ls-files", "--stage", "-z"]).length > oldLimit);
  assert.ok(git(["ls-tree", "-r", "-z", "HEAD"]).length > oldLimit);
  const workspace = await resolveWorkspace({ cwd: checkout, change: "fixture" });
  const first = await snapshot(workspace);
  assert.equal(first.gitStatus[0].status, "");

  // Leave the committed files on disk after clearing the index so both the
  // untracked-file inventory and the full status exceed the former cap.
  git(["read-tree", "--empty"]);
  assert.ok(git(["ls-files", "--others", "--exclude-standard", "-z"]).length > oldLimit);
  const [second, repeated] = await Promise.all([snapshot(workspace), snapshot(workspace)]);
  assert.notEqual(second.index, first.index);
  assert.notEqual(second.implementation, first.implementation);
  assert.equal(repeated.full, second.full);
  const status = second.gitStatus[0].status;
  assert.ok(Buffer.byteLength(status) > oldLimit);
  assert.ok(status.includes(`?? ${paths.at(-1)}`));
});

test("preflight rejects active gitlinks with an overlapping managed path before clearing a writer", async (t) => {
  const temp = await tempFixture(t);
  const source = join(temp, "source");
  await createRepo(source);
  for (const dir of ["changes", "specs"]) {
    await mkdir(join(source, dir));
    await writeFile(join(source, dir, ".gitkeep"), "");
  }
  await command("git", ["add", "--all"], source);
  await commit(source);
  for (const [path, affected] of [
    ["openspec", "openspec/specs"],
    ["openspec/specs", "openspec/specs"],
    ["openspec/specs/area/capability", "openspec/specs"],
    ["openspec/changes", "openspec/changes/wanted"],
    ["openspec/changes/wanted/specs", "openspec/changes/wanted"],
    ["openspec/changes/archive", "openspec/changes/archive"],
    ["openspec/changes/archive/2042-06-07-wanted/nested", "openspec/changes/archive/2042-06-07-wanted"],
  ]) {
    await t.test(path, async () => {
      const checkout = join(temp, path.replaceAll("/", "-"));
      await createRepo(checkout, path !== "openspec");
      await gitlink(checkout, source, path);
      // The report reproduced a clean, committed specs checkout. Also cover
      // index-only gitlinks before the first commit.
      if (path === "openspec/specs") await commit(checkout);
      const statusArgs = ["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"];
      const before = await command("git", statusArgs, checkout);
      await assertOverlap({ cwd: checkout, change: "wanted" }, join(checkout, path), join(checkout, affected));
      assert.equal(await command("git", statusArgs, checkout), before);
    });
  }

  const checkout = join(temp, "disjoint");
  await createRepo(checkout, true);
  for (const path of ["lib", "openspec/specs-notes", "openspec/changes/wanted-other", "openspec/changes/archive/2042-06-07-other"]) {
    await gitlink(checkout, source, path);
  }
  assert.equal((await resolveWorkspace({ cwd: checkout, change: "wanted" })).planningRoot, checkout);
});

test("preflight distinguishes retained managed gitlinks from ordinary replacements", async (t) => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "checkout");
  const source = join(temp, "source");
  await createRepo(source);
  await commit(source);
  await createRepo(checkout, true);
  const specs = join(checkout, "openspec", "specs");
  await gitlink(checkout, source, "openspec/specs");
  await commit(checkout);
  await command("git", ["rm", "--cached", "openspec/specs"], checkout);
  const input = { cwd: checkout, change: "wanted" };
  await assertOverlap(input, specs, specs);
  await rename(specs, join(temp, "retained"));
  await mkdir(specs);
  assert.equal((await resolveWorkspace(input)).planningRoot, checkout);
});

test("store preflight checks the repository that actually contains the managed paths", async (t) => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "implementation");
  const source = join(temp, "source");
  await createRepo(source, true);
  await writeFile(join(source, "openspec", "changes", ".gitkeep"), "");
  await writeFile(join(source, "openspec", "specs", ".gitkeep"), "");
  await command("git", ["add", "--all"], source);
  await commit(source);
  await createRepo(checkout, true);
  await gitlink(checkout, source, "openspec/specs");
  const register = async (store: string, root: string) => {
    await command("openspec", ["store", "register", root, "--id", store, "--yes", "--json"], temp);
    return { cwd: checkout, checkout, change: "wanted", store };
  };

  const gitStore = join(temp, "git-store");
  await createRepo(gitStore, true);
  await gitlink(gitStore, source, "openspec/specs/area/capability");
  await assertOverlap(await register("git-store", gitStore),
    join(gitStore, "openspec/specs/area/capability"), join(gitStore, "openspec/specs"));

  const plain = join(temp, "plain-store");
  await addPlanningRoot(plain);
  // The implementation's separate OpenSpec gitlink is unrelated to this store.
  assert.equal((await resolveWorkspace(await register("plain-store", plain))).planningRoot, plain);

  const inCheckout = join(checkout, "planning", "store");
  await addPlanningRoot(inCheckout);
  const storeLink = "planning/store/openspec/specs/area/capability";
  await gitlink(checkout, source, storeLink);
  await assertOverlap(await register("nested-store", inCheckout), join(checkout, storeLink), join(inCheckout, "openspec/specs"));

  const superproject = join(temp, "superproject");
  await createRepo(superproject);
  await gitlink(superproject, source, "warehouse");
  const underGitlink = join(superproject, "warehouse", "records");
  await addPlanningRoot(underGitlink);
  await assertOverlap(await register("contained-store", underGitlink), join(superproject, "warehouse"), join(underGitlink, "openspec/specs"));
});

test("Codex can select a project-native OpenSpec skill absent from the bb catalog", async (t) => {
  const root = await tempFixture(t);
  const skillDir = join(root, ".agents", "skills", "openspec-apply-change");
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, "SKILL.md"), "---\nname: openspec-apply-change\ndescription: Fixture\n---\n");
  assert.equal(await nativeSkillOrigin(root, "codex", "openspec-apply-change"), "project");
  assert.equal(await nativeSkillOrigin(root, "other", "openspec-apply-change"), null);
});

test("existing plan admission requires active, complete, unchecked work on the captured inputs", async (t) => {
  const temp = await tempFixture(t);
  const cwd = join(temp, "code");
  await createRepo(cwd, true);
  const change = "add-greeting";
  const available = ["openspec-update-change", "openspec-apply-change", "openspec-verify-change", "openspec-sync-specs", "openspec-archive-change"];
  const input = { cwd, change, provider: "claude-code", available };
  const changeDir = join(cwd, "openspec", "changes", change);
  const tasks = join(changeDir, "tasks.md");
  const meta = join(changeDir, ".openspec.yaml");
  const source = "- [ ] Create greeting.txt\n";
  const spec = join(cwd, "openspec", "specs", "greeting");
  const deltaDir = join(changeDir, "specs", "greeting");
  await assert.rejects(admitPlan(input), /No active plan at .*\. Write the plan in the parent first\./);
  // Intake needs only the phase skills Loop dispatches, and no Propose skill.
  assert.equal((await resolveWorkspace(input)).changeDir, changeDir);
  await mkdir(changeDir);
  await writeFile(join(changeDir, "proposal.md"), "## Why\nOffer a greeting.\n\n## What Changes\nAdd a greeting file.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nUse a plain text file.\n");
  await writeFile(tasks, source);
  await assert.rejects(admitPlan(input), /incomplete or incompatible/);
  await writeFile(meta, "schema: spec-driven\nskip_specs: true\n");
  await writeDeclaration(cwd);
  const { workspace, handoff } = await admitPlan(input);
  assert.deepEqual(handoff.checks, declared);
  const evidence = await snapshot(workspace);
  assert.equal(handoff.plan, evidence.plan);
  assert.equal(handoff.mainSpecs, evidence.mainSpecs);
  const carried = join(cwd, "openspec", "specs", "carried.txt");
  await writeFile(carried, "Existing canonical input\n");
  const populated = await admitPlan(input);
  assert.equal(populated.handoff.mainSpecs, (await snapshot(workspace)).mainSpecs);
  assert.notEqual(populated.handoff.mainSpecs, handoff.mainSpecs);
  await rm(carried);
  await assert.rejects(admitPlan({ ...input, available: available.slice(1) }), /openspec-update-change/);
  await symlink(tasks, join(changeDir, "extra-note"));
  const status = () => command("git", ["status", "--porcelain", "--untracked-files=all"], cwd);
  const before = await status();
  await assert.rejects(admitPlan(input), /extra-note/);
  assert.equal(await status(), before);
  assert.equal(await readFile(tasks, "utf8"), source);
  await rm(join(changeDir, "extra-note"));
  for (const [contents, error] of [
    ["No tasks.\n", /tracking|unchecked/],
    ["- [ ]\n", /0 of 1 described tasks.*tasks\.md/],
    [source + "- [ ]\n", /1 of 2 described tasks.*tasks\.md/],
    [source + "- [x] Other task\n", /unchecked/],
    [source.replace("[ ]", "[x]"), /unchecked/],
  ] as const) {
    await writeFile(tasks, contents);
    await assert.rejects(planStatus(workspace, change, "unstarted"), error);
  }
  await writeFile(tasks, source);
  for (const variation of ["source", "tracking", "count", "remaining"]) {
    await assert.rejects(planStatus(workspace, change, "unstarted", undefined, async (...args) => {
      const raw = await command(...args);
      if (args[1][0] !== "instructions") return raw;
      const data = JSON.parse(raw);
      if (variation === "source") data.tasks[0].sourcePath = join(cwd, "tasks.md");
      if (variation === "tracking") data.contextFiles.tasks = [];
      if (variation === "count") data.progress.total++;
      if (variation === "remaining") data.progress.remaining--;
      return JSON.stringify(data);
    }), /unchecked|tracking|described/);
  }
  const duringValidation = (action: () => Promise<void>, restore?: () => Promise<void>): Command =>
    async (file, args, at, ...rest) => {
      if (file !== "openspec" || args[0] !== "validate") return command(file, args, at, ...rest);
      assert.notEqual(at, cwd);
      assert.ok(!args.includes("--store"));
      await action();
      try { return await command(file, args, at, ...rest); }
      finally { await restore?.(); }
    };
  const baseline = join(cwd, "openspec", "specs", "note.md");
  for (const path of [tasks, baseline]) {
    await assert.rejects(admitPlan(input, undefined, duringValidation(() => writeFile(path, "Edit\n"))), /changed during admission/);
    if (path === tasks) await writeFile(tasks, source);
    else await rm(path);
  }
  const saved = join(temp, "original");
  await assert.rejects(admitPlan(input, undefined, duringValidation(async () => {
    await rename(changeDir, saved);
    await cp(saved, changeDir, { recursive: true });
  })), /changed during admission/);
  await rm(changeDir, { recursive: true });
  await rename(saved, changeDir);
  await mkdir(spec);
  await mkdir(deltaDir, { recursive: true });
  await writeFile(meta, "schema: spec-driven\n");
  const requirement = "### Requirement: Greeting\nThe file SHALL greet the reader.\n\n#### Scenario: Read greeting\n- **WHEN** opened\n- **THEN** it says hello\n";
  const extra = "\n#### Scenario: Read again\n- **WHEN** reopened\n- **THEN** it still says hello\n";
  await writeFile(join(spec, "spec.md"), "# Greeting Specification\n\n## Purpose\nDescribe the greeting.\n\n## Requirements\n\n" + requirement + extra);
  const delta = join(deltaDir, "spec.md");
  const invalid = "## MODIFIED Requirements\n\n" + requirement;
  await writeFile(delta, invalid);
  await assert.rejects(admitPlan(input, undefined, duringValidation(() => writeFile(delta, invalid + extra),
    () => writeFile(delta, invalid))), /scenario/i);
  const store = join(temp, "store");
  await createRepo(store);
  await cp(join(cwd, "openspec"), join(store, "openspec"), { recursive: true });
  await writeFile(join(store, "openspec", "changes", change, "specs", "greeting", "spec.md"), invalid + extra);
  const implementation = join(temp, "implementation");
  await createRepo(implementation);
  await writeDeclaration(implementation);
  const stored = { ...input, cwd: implementation, checkout: implementation, store: "fixture" };
  const register = (root: string) => command("openspec", ["store", "register", root, "--id", stored.store, "--yes", "--json"], implementation);
  const remap = async (root: string) => {
    await command("openspec", ["store", "unregister", stored.store, "--json"], implementation);
    await register(root);
  };
  await register(cwd);
  await assert.rejects(admitPlan(stored, undefined, duringValidation(() => remap(store), () => remap(cwd))), /scenario/i);
  await writeFile(delta, invalid + extra);
  assert.equal((await admitPlan(stored)).workspace.planningRoot, cwd);
  let keys: ClaimKeys = {};
  const remappedDir = join(store, "openspec", "changes", change);
  await assert.rejects(admitPlan(stored, undefined, duringValidation(async () => {
    await remap(store);
    await rm(remappedDir, { recursive: true });
  }), observed => { keys = observed; }), /No active plan/);
  assert.deepEqual(keys, { checkout: implementation, planningRoot: store, changeDir: remappedDir });
  await remap(cwd);
  await assert.rejects(admitPlan(stored, undefined, duringValidation(async () => {
    await command("openspec", ["store", "unregister", stored.store, "--json"], implementation);
  }), observed => { keys = observed; }), /store/i);
  assert.deepEqual(keys, { checkout: implementation });
  await mkdir(join(cwd, "openspec", "changes", "archive"));
  await rename(changeDir, join(cwd, "openspec", "changes", "archive", "2026-11-27-" + change));
  await assert.rejects(admitPlan(input), /No active plan/);
});

test("an omitted change resolves to the only active change and otherwise refuses", async (t) => {
  const temp = await tempFixture(t);
  const cwd = join(temp, "code");
  await createRepo(cwd, true);
  const input = { cwd };
  await assert.rejects(resolveWorkspace(input), /^Error: No active change\. Write the plan in the parent first\.$/);
  const write = (root: string, name: string) => mkdir(join(root, "openspec", "changes", name), { recursive: true })
    .then(() => writeFile(join(root, "openspec", "changes", name, ".openspec.yaml"), "schema: spec-driven\n"));
  await write(cwd, "first-change");
  assert.equal((await resolveWorkspace(input)).changeDir, join(cwd, "openspec", "changes", "first-change"));
  await write(cwd, "second-change");
  await assert.rejects(resolveWorkspace(input), /Several active changes: first-change, second-change\. Name one\./);
  assert.equal((await resolveWorkspace({ ...input, change: "second-change" })).changeDir,
    join(cwd, "openspec", "changes", "second-change"));

  const store = join(temp, "store");
  await addPlanningRoot(store);
  await write(store, "stored-change");
  const implementation = join(temp, "implementation");
  await createRepo(implementation);
  await command("openspec", ["store", "register", store, "--id", "fixture", "--yes", "--json"], implementation);
  const stored = { cwd: implementation, checkout: implementation, store: "fixture" };
  assert.equal((await resolveWorkspace(stored, undefined, undefined, undefined, true)).changeDir,
    join(store, "openspec", "changes", "stored-change"));
  await write(store, "other-change");
  await assert.rejects(resolveWorkspace(stored, undefined, undefined, undefined, true),
    /Several active changes: other-change, stored-change\. Name one\./);
});

const installer = "curl -fsSL https://openspec.dev/cli/install.sh | sh";

test("a missing openspec on the host's PATH is replaced by installer guidance", async (t) => {
  const bin = join(await tempFixture(t), "empty-bin");
  await mkdir(bin);
  const guidance = (error: Error) => {
    assert.ok(error.message.includes(bin), error.message);
    assert.ok(error.message.includes(installer), error.message);
    assert.match(error.message, /2\.3\.0/);
    assert.match(error.message, /restart BB/);
    assert.doesNotMatch(error.message, /ENOENT|failed\./);
    return true;
  };
  await assert.rejects(command("openspec", ["list"], bin, undefined, { PATH: bin }), guidance);
  await assert.rejects(resolveOpenSpec({ PATH: bin }), guidance);
});

test("the host resolves only a standalone OpenSpec binary at 2.3.0 or newer", {
  skip: !["darwin", "linux"].includes(process.platform),
}, async (t) => {
  const temp = await tempFixture(t);
  const compiler = spawnSync("cc", ["--version"]).status === 0;
  const refused = async (dir: string, ...found: RegExp[]) => {
    await assert.rejects(resolveOpenSpec({ PATH: dir }), (error: Error) => {
      assert.ok(error.message.includes(join(dir, "openspec")) || error.message.includes(dir), error.message);
      assert.ok(error.message.includes(installer), error.message);
      assert.match(error.message, /2\.3\.0/);
      for (const pattern of found) assert.match(error.message, pattern);
      return true;
    });
  };
  const script = join(temp, "script");
  await mkdir(script);
  await writeFile(join(script, "openspec"), "#!/bin/sh\necho 2.3.0\n", { mode: 0o755 });
  await refused(script, /script/);
  if (!compiler) return t.skip("A C compiler is required for the compiled OpenSpec fixtures");
  for (const [name, version, found] of [
    ["below", "2.2.9", /version 2\.2\.9/], ["unreadable", "fixture", /unreadable/],
  ] as const) {
    const dir = join(temp, name);
    await mkdir(dir);
    execFileSync("cc", ["-x", "c", "-", "-o", join(dir, "openspec")],
      { input: `#include <stdio.h>\nint main(void){puts(${JSON.stringify(version)});return 0;}` });
    await refused(dir, found);
  }
  const supported = join(temp, "supported");
  await mkdir(supported);
  execFileSync("cc", ["-x", "c", "-", "-o", join(supported, "openspec")],
    { input: '#include <stdio.h>\nint main(void){puts("2.10.0");return 0;}' });
  assert.deepEqual(await resolveOpenSpec({ PATH: supported }),
    { path: await realpath(join(supported, "openspec")), version: "2.10.0" });
});


test("preparation resolves an absent changes directory without writes and requires explicit partial-plan adoption", async t => {
  const temp = await tempFixture(t);
  const checkout = join(temp, "checkout");
  await createRepo(checkout, true);
  await rm(join(checkout, "openspec", "changes"), { recursive: true });
  const input = { cwd: checkout, change: "feature", existingPlan: false };
  const result = await resolvePlanningWorkspace(input);
  assert.equal(result.identity, null);
  assert.equal(result.workspace.changeDir, join(checkout, "openspec", "changes", "feature"));
  assert.deepEqual((await readdir(join(checkout, "openspec"))).sort(), ["config.yaml", "specs"]);
  await assert.rejects(resolveWorkspace(input), /ENOENT/);
  await command("openspec", ["new", "change", "feature", "--json"], checkout);
  const proposal = join(result.workspace.changeDir, "proposal.md");
  await writeFile(proposal, "# Captured outcome\nPreserve this content.\n");
  await assert.rejects(resolvePlanningWorkspace(input), /active plan already exists.*--existing-plan/);
  const adopted = await resolvePlanningWorkspace({ ...input, existingPlan: true });
  assert.ok(adopted.identity);
  assert.equal(await readFile(proposal, "utf8"), "# Captured outcome\nPreserve this content.\n");
  await rm(join(checkout, "openspec", "changes"), { recursive: true });
  const outside = join(temp, "outside");
  await mkdir(outside);
  await symlink(outside, join(checkout, "openspec", "changes"));
  await assert.rejects(resolvePlanningWorkspace(input), /pinned planning root/);
});

test("start refuses a missing, unreadable, invalid or empty final-check declaration and shows the expected shape", async (t) => {
  const temp = await tempFixture(t);
  const cwd = join(temp, "code");
  await createRepo(cwd, true);
  const change = "add-greeting";
  const available = ["openspec-update-change", "openspec-apply-change", "openspec-verify-change", "openspec-sync-specs", "openspec-archive-change"];
  const input = { cwd, change, provider: "claude-code", available };
  const changeDir = join(cwd, "openspec", "changes", change);
  await mkdir(changeDir);
  await writeFile(join(changeDir, "proposal.md"), "## Why\nOffer a greeting.\n\n## What Changes\nAdd a greeting file.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nUse a plain text file.\n");
  await writeFile(join(changeDir, "tasks.md"), "- [ ] Create greeting.txt\n");
  await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\nskip_specs: true\n");
  const shape = /"checks": \[\{ "id": "unit", "command": "npm test", "timeoutMs": 600000 \}\]/;
  await assert.rejects(admitPlan(input), /missing[\s\S]*openspec-loop\.json/);
  await assert.rejects(admitPlan(input), shape);
  const refusals: [unknown, RegExp][] = [
    ["not json", /not valid JSON/],
    [{ checks: [] }, /checks/],
    [{ checks: [{ id: "Unit Tests", command: "true", timeoutMs: 1000 }] }, /checks\.0\.id/],
    [{ checks: [{ id: "unit", command: "  ", timeoutMs: 1000 }] }, /command/],
    [{ checks: [{ id: "unit", command: "true", timeoutMs: 0 }] }, /timeoutMs/],
    [{ checks: [{ id: "unit", command: "true", timeoutMs: 1.5 }] }, /timeoutMs/],
    [{ checks: [declared[0], declared[0]] }, /unique/],
  ];
  for (const [contents, reason] of refusals) {
    await writeDeclaration(cwd, contents);
    await assert.rejects(admitPlan(input), reason);
    await assert.rejects(admitPlan(input), shape);
  }
  // A directory in the file's place cannot be read.
  await rm(join(cwd, "openspec-loop.json"));
  await mkdir(join(cwd, "openspec-loop.json"));
  await assert.rejects(admitPlan(input), /Cannot read the final checks/);
  await rm(join(cwd, "openspec-loop.json"), { recursive: true });
  await writeDeclaration(cwd);
  assert.deepEqual((await admitPlan(input)).handoff.checks, declared);
});
