import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import host from "../host.ts";
import { archiveDestination, checkArchiveCalendar, checkDestination, checkReviewSync, checkSync, cleanSyncStages, findArchive, prepareSync, projectSpec, syncStageName } from "../src/host-closeout.ts";
import { digest, normalizeCheckboxes, planStatus, snapshot } from "../src/host-evidence.ts";
import { command, resolveWorkspace } from "../src/host-workspace.ts";
import { gitExclusions } from "../src/evidence-reader.ts";
import { syncFileProgram } from "../src/sync-write.ts";
import { archiveProgram, archiveSetupProgram } from "../src/archive-launch.ts";
import { posixWorkerCommand } from "../src/worker-transport.ts";
import { confirmArchive } from "../src/archive-host.ts";
import type { SyncPlan, Workspace } from "../src/host-contract.ts";
import { storeImplementationPath, workspaceContains } from "../src/workspace-paths.ts";

test("store paths use workspace-host containment for drive, UNC and POSIX roots", () => {
  const windows = "C:\\Work\\store";
  assert.ok(workspaceContains(windows, "c:/work/store"));
  assert.ok(workspaceContains(windows, "C:\\Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "C:\\Work\\store-other\\src"));
  assert.ok(!workspaceContains(windows, "C:\\Work\\store\\..\\side"));
  assert.ok(!workspaceContains(windows, "D:\\Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "C:Work\\store\\src"));
  assert.ok(!workspaceContains(windows, "\\Work\\store\\src"));
  assert.ok(!storeImplementationPath(windows, "c:/work/store/openspec/changes/fixture"));
  assert.ok(storeImplementationPath(windows, "c:/work/store/openspec-tool"));

  const unc = "\\\\server\\share\\store";
  assert.ok(workspaceContains(unc, "//server/share/store/src"));
  assert.ok(!workspaceContains(unc, "\\\\server\\other\\store\\src"));
  assert.ok(!storeImplementationPath(unc, "\\\\server\\share\\store\\openspec"));

  const posix = "/work/store";
  assert.ok(workspaceContains(posix, "/work/store"));
  assert.ok(workspaceContains(posix, "/work/store/..cache"));
  assert.ok(!workspaceContains(posix, "/work/Store/src"));
  assert.ok(!workspaceContains(posix, "C:\\work\\store\\src"));
  assert.ok(storeImplementationPath(posix, "/work/store/openspec\\src"));
  assert.ok(!storeImplementationPath(posix, "/work/store/openspec/specs"));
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

function requirement(name: string, statement: string, scenario = name) {
  return `### Requirement: ${name}\nThe fixture SHALL ${statement}.\n\n#### Scenario: ${scenario}\n- **WHEN** called\n- **THEN** return a result\n`;
}

const operation = (name: string, operation: "ADDED" | "MODIFIED" | "REMOVED") =>
  ({ spec: "fixture", operation, requirement: { name } });

const singleSpecPlan = (path: string, baseline: string | null, expected: string | null, mode = 0o644) => ({
  inventory: digest("[]"), updates: [{
    path, baseline, expected, delta: "",
    baselineMode: baseline === null ? undefined : mode, creationMode: baseline === null && expected !== null ? mode : undefined,
  }],
});

async function initEvidence(checkout: string) {
  await command("git", ["init", "-q"], checkout);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "fixture"], checkout);
}

async function prepareVerified(workspace: Workspace, change: string) {
  const prepared = await prepareSync(workspace, change, await snapshot(workspace));
  assert.ok(prepared);
  return prepared;
}

test("plan meaning preserves literal checkbox examples and changes only list task markers", () => {
  const source = [
    "- [x] first task",
    "  1. [X] nested task",
    "-[X] compact task",
    "",
    "~~~md",
    "- [A] status\rmore sample output",
    "~~~",
    "",
    "    - [x] indented example",
    "",
    "Expected output is ``the following:",
    "-[A] status",
    "including the brackets``.",
    "",
    "<!--",
    "- [x] quoted example",
    "-->",
    "",
    "- [A](https://example.org)",
    "- [B] linked label",
    "",
    "[B]: /reference",
    "",
  ].join("\r\n");
  assert.equal(normalizeCheckboxes(source), source.replace("[x] first", "[ ] first")
    .replace("[X] nested", "[ ] nested").replace("[X] compact", "[ ] compact"));
});

test("Sync preview retains unrelated sections and requirements and the body of a rename", () => {
  const original = requirement("Original", "retain this original body", "Original checks");
  const unchanged = requirement("Unchanged", "remain unaffected");
  const removable = requirement("Retire this requirement", "be removed");
  const tail = "Maintainer Notes\n----------------\nKeep this entire section unchanged.\n";
  const primary = `# Fixture Specification\n\n## Purpose\nTest the loop.\n\n## Requirements\n\n${original}\n${unchanged}\n${removable}\n${tail}`;
  const delta = `## RENAMED Requirements\n- FROM: \`### Requirement: Original\`\n- TO: \`### Requirement: Renamed\`\n\n## REMOVED Requirements\n${removable}\n## MODIFIED Requirements\n${requirement("Unchanged", "contain a new statement", "New scenario")}\n## ADDED Requirements\n${requirement("Added", "accept another input")}`;
  const operations = [
    { spec: "fixture", operation: "RENAMED" as const, rename: { from: "Original", to: "Renamed" } },
    operation("Retire this requirement", "REMOVED"), operation("Unchanged", "MODIFIED"), operation("Added", "ADDED"),
  ];
  const expected = projectSpec(primary, delta, "fixture", false, operations);
  assert.ok(expected?.includes(original.replace("Requirement: Original", "Requirement: Renamed").trimEnd()));
  assert.ok(expected?.includes("#### Scenario: Unchanged"));
  assert.ok(expected?.includes("#### Scenario: New scenario"));
  assert.ok(expected?.endsWith(tail));
  assert.doesNotMatch(expected ?? "", /Requirement: Retire this requirement/);
  assert.throws(() => projectSpec(expected, delta, "fixture", false, operations), /Cannot prove preservation/);
  assert.throws(() => projectSpec(primary.replace("Requirement: Original", "Requirement: Different"), delta, "fixture", false, operations),
    /Cannot prove preservation/);
  assert.throws(() => projectSpec(primary, delta, "fixture", false, [...operations, operation("Missing", "ADDED")]), /Cannot match/);
  const additions = `## ADDED Requirements\n${requirement("Added", "accept another input")}`;
  const add = [operation("Added", "ADDED")];
  const created = projectSpec(null, additions, "fixture", false, add);
  assert.equal(projectSpec(created, additions, "fixture", false, add), created);
  const retire = `## REMOVED Requirements\n${requirement("Added", "accept another input")}`;
  const remove = [operation("Added", "REMOVED")];
  assert.throws(() => projectSpec(created, retire, "fixture", false, remove), /retire_capabilities/);
  assert.equal(projectSpec(created, retire, "fixture", true, remove), null);
});

test("Sync fails closed on ambiguous identities and preserves untouched scenario content", () => {
  const header = "# Fixture Specification\n\n## Purpose\nExercise exact names and scenario preservation.\n\n## Requirements\n\n";
  const shared = requirement("Existing", "return a result", "Parse C ###");
  const legacy = "\n#### Scenario: Parse C#\n- **WHEN** given C# input\n- **THEN** keep the distinct parser\n";
  const notes = "\n#### Legacy notes\nKeep the prose and fenced example.\n\n    ~~~md\n#### Scenario: Fake\n    ~~~\n";
  const baseline = header + shared + legacy + notes;
  const added = [operation("Existing", "ADDED")];
  assert.throws(() => projectSpec(baseline, "## ADDED Requirements\n" + shared, "fixture", false, added), /conflicts with existing content/);
  const identical = (shared + legacy + notes).replace("Requirement: Existing", "Requirement: Existing ###").replaceAll("\n", "\r\n");
  assert.equal(projectSpec(baseline, "## ADDED Requirements\n" + identical, "fixture", false, added), baseline);
  const crlf = (baseline + "## Maintainer Notes\nKeep exact whitespace.\n").replaceAll("\n", "\r\n");
  assert.equal(projectSpec(crlf, "## ADDED Requirements\n" + identical, "fixture", false, added), crlf);
  assert.throws(() => projectSpec(baseline, "## ADDED Requirements\n" + shared.replace("Existing", "existing"), "fixture", false,
    [operation("existing", "ADDED")]), /near match/);

  const modified = "## MODIFIED Requirements\n" + requirement("Existing", "return an updated result", "Parse C");
  const merged = projectSpec(baseline, modified, "fixture", false, [operation("Existing", "MODIFIED")]);
  assert.match(merged!, /return an updated result/);
  assert.doesNotMatch(merged!, /Scenario: Parse C ###/);
  assert.ok(merged?.includes(legacy.trimEnd()));
  assert.ok(merged?.includes(notes.trimEnd()));
  assert.throws(() => projectSpec(baseline + "\n#### Scenario: Legacy notes\nDuplicate name.\n", modified, "fixture", false,
    [operation("Existing", "MODIFIED")]), /duplicate scenario names/);

  const name = "Literal $& target";
  const renameTo = [{ spec: "fixture", operation: "RENAMED" as const, rename: { from: "Existing", to: name } }];
  const renamed = projectSpec(baseline, "", "fixture", false, renameTo);
  assert.equal(renamed, baseline.replace("Requirement: Existing", () => `Requirement: ${name}`));
  assert.throws(() => projectSpec(header + requirement(name, "do unrelated work"), "", "fixture", false, renameTo),
    /Cannot prove preservation/);
  assert.throws(() => projectSpec(baseline + requirement("Literal $& Target", "do unrelated work"), "", "fixture", false, renameTo),
    /rename target.*near match/);
  const renameAndModify = projectSpec(baseline, modified.replace("Requirement: Existing", () => `Requirement: ${name}`), "fixture", false,
    [...renameTo, operation(name, "MODIFIED")]);
  assert.ok(renameAndModify?.includes(notes.trimEnd()));
  assert.match(renameAndModify!, /return an updated result/);
  assert.throws(() => projectSpec(null, "## ADDED Requirements\n" + shared + "\n### Unexplained divider\nAuthored content.\n",
    "fixture", false, added), /does not contain the planned requirement bodies/);

  const literal = "\n~~~html\n<h2>Fenced example</h2>\n~~~\n\n    <h2>Indented example</h2>\n\n"
    + "`<h2>Inline example</h2>` and <span title='<h2>'>an attribute example</span>\n\n<!--\n<h2>Commented example</h2>\n~~~\n-->\n";
  assert.match(projectSpec(baseline + literal, modified, "fixture", false, [operation("Existing", "MODIFIED")])!,
    /return an updated result/);
  const nested = "\n- A note\n\n  <section>\n  ~~~\n  <h2>Nested notes</h2>\n  ~~~\n  </section>\n";
  assert.ok(projectSpec(baseline + nested, modified, "fixture", false, [operation("Existing", "MODIFIED")])?.endsWith(nested));
  assert.throws(() => projectSpec(header + shared + nested, modified, "fixture", false, [operation("Existing", "MODIFIED")]),
    /ambiguous raw HTML block/);
  const custom = "\n<operations-note>Keep these notes.</operations-note>\n";
  assert.throws(() => projectSpec(header + shared + custom, modified, "fixture", false, [operation("Existing", "MODIFIED")]),
    /ambiguous raw HTML block/);
  assert.ok(projectSpec(header + shared + custom, "", "fixture", false, renameTo)?.endsWith(custom));
  assert.throws(() => projectSpec(header + shared + custom + "\n" + requirement("Other", "remain supported"), "",
    "fixture", false, [operation("Existing", "REMOVED")]), /ambiguous raw HTML block/);
  assert.throws(() => projectSpec(header + shared + "\nNotes follow. <aside>Keep these notes.</aside>\n", modified,
    "fixture", false, [operation("Existing", "MODIFIED")]), /ambiguous raw HTML block/);
  const inline = "\n<kbd>Enter</kbd> submits the form.\n";
  const revisedInline = inline.replace("Enter", "Space");
  assert.ok(projectSpec(header + shared + inline, modified + revisedInline, "fixture", false,
    [operation("Existing", "MODIFIED")])?.endsWith(revisedInline));
  const fenced = "\n~~~html\n<operations-note>Editable example</operations-note>\n~~~\n";
  const revisedFence = fenced.replace("Editable example", "Revised example");
  assert.ok(projectSpec(header + shared + fenced, modified + revisedFence, "fixture", false,
    [operation("Existing", "MODIFIED")])?.endsWith(revisedFence));
  assert.throws(() => projectSpec(baseline, modified + "\n<pre>\nAn unclosed example.\n", "fixture", false,
    [operation("Existing", "MODIFIED")]), /planned scenario boundaries/);
});

test("Sync tracks protected reference and comment bytes in a retained scenario that moves", () => {
  const header = "# Fixture Specification\n\n## Purpose\nExercise reference bindings across scenarios.\n\n## Requirements\n\n";
  const original = requirement("Fixture", "return the old value").replaceAll("\n", "\r\n");
  const retained = "#### Scenario: Operations\r\n- **WHEN** called for support\r\n- **THEN** use [Support][]\r\n\r\n"
    + "[support]: /guide \"Support\"  \r\n\r\n<!-- Ops: keep the audit marker. -->  \r\n\r\n";
  const late = "#### Scenario: Closing\r\n- **WHEN** closing\r\n- **THEN** return the old result\r\n";
  const baseline = header + original + "\r\n" + retained + late;
  const revisedLate = late.replace("the old result", "the new result");
  const modify = [operation("Fixture", "MODIFIED")];
  const revision = "## MODIFIED Requirements\r\n\r\n" + original.replace("old value", "new value") + "\r\n" + revisedLate;
  const result = projectSpec(baseline, revision, "fixture", false, modify);
  assert.ok(result?.endsWith(retained));
  assert.ok(result?.includes(revisedLate.trimEnd()));
  assert.throws(() => projectSpec(baseline, revision + "\r\n[SUPPORT]: /different\r\n", "fixture", false, modify),
    /reference bindings for unchanged content/);
  const explicit = revision.replace(revisedLate, "[SUPPORT]: /different\r\n\r\n" + retained + revisedLate);
  assert.throws(() => projectSpec(baseline, explicit, "fixture", false, modify), /reference bindings for unchanged content/);

  const unresolved = header + requirement("Reader", "show [unconfigured]") + "\n" + original;
  const activate = "## MODIFIED Requirements\n\n" + original + "\r\n[unconfigured]: /different\r\n";
  assert.throws(() => projectSpec(unresolved, activate, "fixture", false, modify), /reference bindings for unchanged content/);
  const rename = { spec: "fixture", operation: "RENAMED" as const, rename: { from: "Reader", to: "Updated reader" } };
  assert.throws(() => projectSpec(unresolved, activate, "fixture", false, [rename, ...modify]),
    /reference bindings for unchanged content/);
  const wrapped = header + requirement("Reader", "show the warning") + "\n<notice>[Help][unconfigured]</notice>\n\n" + original;
  assert.throws(() => projectSpec(wrapped, activate, "fixture", false, modify), /reference bindings for unchanged content/);
  assert.match(projectSpec(unresolved, activate.replace("[unconfigured]:", "[new guide]:"), "fixture", false, modify)!, /\[new guide\]:/);
});

test("Sync protects shared definitions and operational comments with real OpenSpec", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-markdown-references-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "reference-fixture";
  const changeDir = join(checkout, "openspec", "changes", change);
  const workspace = { checkout, planningRoot: checkout, changeDir };
  const mainDir = join(checkout, "openspec", "specs", "fixture");
  const deltaDir = join(changeDir, "specs", "fixture");
  await mkdir(mainDir, { recursive: true });
  await mkdir(deltaDir, { recursive: true });
  await writeFile(join(changeDir, "proposal.md"), "## Why\nExercise references across requirements.\n\n## What Changes\nUpdate the fixture result.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nPreserve shared links and maintainer notes.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the link destination\n");
  const root = "# Fixture Specification\r\n\r\n## Purpose\r\nRecord behavior and shared support links for the disposable fixture.\r\n\r\n## Requirements\r\n\r\n";
  const reader = requirement("Reader", "show the [Support guide][SuPpOrT page]").replaceAll("\n", "\r\n") + "\r\n";
  const original = requirement("Producer", "return the old result").replaceAll("\n", "\r\n");
  const revision = "## MODIFIED Requirements\r\n\r\n" + original.replace("old result", "new result");
  const definition = '[support  page]: /stable-guide "Support"  \r\n';
  const comment = "<!-- Operations: the contact route is audited.\r\nKeep this note with the published spec. -->  \r\n";
  const main = join(mainDir, "spec.md");
  const delta = join(deltaDir, "spec.md");
  await writeFile(delta, revision);
  for (const [tail, blocker] of [[definition, /ambiguous Markdown reference definition/], [comment, /ambiguous HTML comment/]] as const) {
    const baseline = root + reader + original + "\r\n" + tail;
    await writeFile(main, baseline);
    await command("openspec", ["validate", "--specs", "--strict", "--json"], checkout);
    await command("openspec", ["validate", change, "--type", "change", "--strict", "--json"], checkout);
    await assert.rejects(prepareVerified(workspace, change), blocker);
    assert.equal(await readFile(main, "utf8"), baseline);
  }

  const tail = "\r\n" + definition + "\r\n" + comment;
  const baseline = root + reader + original + tail;
  await writeFile(main, baseline);
  await writeFile(delta, revision + tail);
  const preserved = await prepareVerified(workspace, change);
  assert.equal(preserved.updates[0].expected, root + reader + original.replace("old result", "new result") + tail);
  await writeFile(delta, revision + "\r\n[SUPPORT PAGE]: /changed-guide\r\n" + tail);
  await assert.rejects(prepareVerified(workspace, change), /reference bindings for unchanged content/);

  await writeFile(delta, "## REMOVED Requirements\n\n### Requirement: Producer\n**Reason**: The output is obsolete.\n\n**Migration**: Use the current reader.\n");
  await assert.rejects(prepareVerified(workspace, change), /ambiguous Markdown reference definition/);
  await writeFile(main, root + reader + original + "\r\n" + comment);
  await assert.rejects(prepareVerified(workspace, change), /ambiguous HTML comment/);
  await writeFile(main, baseline);
  await writeFile(delta, "## RENAMED Requirements\n\n- FROM: `### Requirement: Producer`\n- TO: `### Requirement: Updated producer`\n");
  const renamed = await prepareVerified(workspace, change);
  assert.equal(renamed.updates[0].expected, baseline.replace("Requirement: Producer", "Requirement: Updated producer"));
  assert.equal(await readFile(main, "utf8"), baseline);
});

test("Sync protects source and projected Markdown spans with real OpenSpec", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-markdown-sync-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "markdown-fixture";
  const changeDir = join(checkout, "openspec", "changes", change);
  const workspace = { checkout, planningRoot: checkout, changeDir };
  const mainDir = join(checkout, "openspec", "specs", "fixture");
  const deltaDir = join(changeDir, "specs", "fixture");
  await mkdir(mainDir, { recursive: true });
  await mkdir(deltaDir, { recursive: true });
  await writeFile(join(changeDir, "proposal.md"), "## Why\nExercise source boundaries.\n\n## What Changes\nUpdate the fixture scenario.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nPreserve the notes exactly.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the scenario\n");
  const root = "\uFEFF# Fixture Specification\r\n\r\n## Purpose\r\nRecord the required behavior of the disposable fixture.\r\n\r\n## Requirements\r\n\r\n";
  const original = requirement("Fixture", "return the old result").replaceAll("\n", "\r\n");
  const tail = "Operations notes\r\n---------------\r\nKeep these exact bytes.  \r\n\r\n";
  const baseline = root + original + "\r\n" + tail;
  const updated = requirement("Fixture", "return the new result");
  const main = join(mainDir, "spec.md");
  await writeFile(main, baseline);
  await chmod(main, 0o444);
  await writeFile(join(deltaDir, "spec.md"), "\uFEFF## MODIFIED Requirements\r\n\r\n" + updated.replaceAll("\n", "\r\n"));
  await command("openspec", ["validate", "--specs", "--strict", "--json"], checkout);
  const verified = await snapshot(workspace);
  const plan = await prepareSync(workspace, change, verified);
  assert.ok(plan);
  const [update] = plan.updates;
  assert.equal(update.baselineMode, 0o444);
  assert.ok(update.expected?.startsWith(root));
  assert.ok(update.expected?.endsWith(tail));
  assert.match(update.expected!, /return the new result/);
  assert.equal(await readFile(main, "utf8"), baseline);

  const run = () => spawnSync(process.execPath, [], {
    input: "process.umask(0o077);\n" + syncFileProgram(workspace, change, main, verified, plan, randomUUID()), encoding: "utf8",
  });
  const check = () => checkSync(workspace, change, plan.inventory, plan.updates, false);
  assert.deepEqual(await check(), [main]);
  const legacyUpdates = [{ ...update, baselineMode: undefined }];
  const recoveryInput = { workspace, inventory: plan.inventory, updates: legacyUpdates, baselineDigest: verified.mainSpecs };
  const context = { signal: t.signal } as Parameters<typeof host.handlers.checkSyncBaseline>[1];
  assert.deepEqual(await host.handlers.checkSyncBaseline(recoveryInput, context), [main]);
  await assert.rejects(checkSync(workspace, change, plan.inventory, legacyUpdates, false),
    /saved Sync plan has no recorded file mode/);
  await chmod(main, 0o600);
  await assert.rejects(async () => host.handlers.checkSyncBaseline(recoveryInput, context), /complete main-spec baseline changed/);
  await assert.rejects(check(), /differs from its recorded Sync file mode/);
  assert.match(run().stderr, /differs from its recorded Sync file mode/);
  assert.equal(await readFile(main, "utf8"), baseline);
  await chmod(main, 0o444);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal((await stat(main)).mode & 0o7777, 0o444);
  assert.equal(await readFile(main, "utf8"), update.expected);
  assert.deepEqual(await check(), []);
  await chmod(main, 0o600);
  await assert.rejects(check(), /differs from its recorded Sync file mode/);
  assert.match(run().stderr, /differs from its recorded Sync file mode/);
  assert.equal(await readFile(main, "utf8"), update.expected);

  // Without the separating blank line, the notes become a lazy list
  // continuation followed by a rule. There is no proven section boundary.
  const ambiguous = root + original + tail;
  await writeFile(main, ambiguous);
  await command("openspec", ["validate", "--specs", "--strict", "--json"], checkout);
  await assert.rejects(prepareVerified(workspace, change), /requirement boundary.*Markdown thematic break/);
  assert.equal(await readFile(main, "utf8"), ambiguous);

  const html = root + original + "\r\n<section>\r\n~~~\r\n<H2 id='operations'>Operations notes</H2>\r\nPreserve this.\r\n~~~\r\n</section>\r\n";
  await writeFile(main, html);
  await command("openspec", ["validate", "--specs", "--strict", "--json"], checkout);
  await assert.rejects(prepareVerified(workspace, change), /ambiguous raw HTML block/);
  assert.equal(await readFile(main, "utf8"), html);

  const deltaPath = join(deltaDir, "spec.md");
  const details = "<details>\r\n<summary>Operations notes</summary>\r\n\r\nKeep this Markdown between the tags.\r\n\r\n</details>\r\n";
  const withDetails = root + original + "\r\n" + details;
  await writeFile(main, withDetails);
  await command("openspec", ["validate", "--specs", "--strict", "--json"], checkout);
  await assert.rejects(checkReviewSync(workspace, change, await snapshot(workspace)), /ambiguous raw HTML block/);
  const revision = "\uFEFF## MODIFIED Requirements\r\n\r\n" + updated.replaceAll("\n", "\r\n") + "\r\n";
  await writeFile(deltaPath, revision + details.replace("Keep this Markdown between the tags.", "Changed notes."));
  await assert.rejects(prepareVerified(workspace, change), /ambiguous raw HTML block/);
  assert.equal(await readFile(main, "utf8"), withDetails);
  await writeFile(deltaPath, revision + details);
  const carrying = await prepareVerified(workspace, change);
  assert.ok(carrying.updates[0].expected?.endsWith(details));
  assert.match(carrying.updates[0].expected!, /return the new result/);

  // An authored block can swallow a separate Markdown section when the
  // pieces are joined, even though OpenSpec accepts the delta.
  const secondary = "\r\n## Maintainer Notes\r\nKeep these notes outside the requirement.\r\n";
  await writeFile(main, root + original + secondary);
  await writeFile(deltaPath, revision + "<pre>\r\nIncomplete example.\r\n");
  await command("openspec", ["validate", change, "--type", "change", "--strict", "--json"], checkout);
  await assert.rejects(prepareVerified(workspace, change), /planned requirement bodies/);

  await rm(deltaDir, { recursive: true });
  const additions = join(changeDir, "specs", "new");
  await mkdir(additions);
  await writeFile(join(additions, "spec.md"), "## ADDED Requirements\n\n" + requirement("New", "record the new result"));
  const newVerified = await snapshot(workspace);
  const newPlan = await prepareVerified(workspace, change);
  const [creation] = newPlan.updates;
  assert.ok(creation.creationMode !== undefined);
  const create = (umask: number) => spawnSync(process.execPath, [], {
    input: `process.umask(${umask});\n` + syncFileProgram(workspace, change, creation.path, newVerified, newPlan, randomUUID()), encoding: "utf8",
  });
  if (creation.creationMode & 0o077) {
    assert.match(create(0o077).stderr, /staging file differs from its recorded Sync file mode/);
    await assert.rejects(stat(creation.path), { code: "ENOENT" });
  }
  const created = create(0);
  assert.equal(created.status, 0, created.stderr);
  assert.equal((await stat(creation.path)).mode & 0o7777, creation.creationMode);
  const checkCreation = () => checkSync(workspace, change, newPlan.inventory, newPlan.updates, false);
  assert.deepEqual(await checkCreation(), []);
  await chmod(creation.path, creation.creationMode ^ 0o040);
  await assert.rejects(checkCreation(), /differs from its recorded Sync file mode/);
  assert.match(create(0).stderr, /differs from its recorded Sync file mode/);
});

test("Archive recovery includes the host-checked destination across midnight and still requires uniqueness", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-archive-clock-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "clock-fixture";
  const changeDir = join(checkout, "openspec", "changes", change);
  const workspace = { checkout, planningRoot: checkout, changeDir };
  await mkdir(changeDir, { recursive: true });
  await writeFile(join(changeDir, "proposal.md"), "# Recorded change\n");
  const { artifacts } = await snapshot(workspace);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(23, 59, 0, 0);
  const destination = await checkDestination(workspace, change, yesterday);
  await mkdir(join(changeDir, "..", "archive"));
  await rename(changeDir, destination);

  const input = { workspace, change, artifacts, since: today.getTime(), destination };
  const context = { signal: t.signal } as Parameters<typeof host.handlers.findArchive>[1];
  await assert.rejects(async () => host.handlers.findArchive({ ...input, destination: undefined }, context), /unique matching archive/);
  assert.equal(await host.handlers.findArchive(input, context), destination);
  await assert.rejects(async () => host.handlers.findArchive({ ...input, destination: changeDir }, context), /outside the pinned archive layout/);
  const duplicate = archiveDestination(workspace, change, today);
  await mkdir(duplicate);
  await writeFile(join(duplicate, "proposal.md"), "# Recorded change\n");
  await assert.rejects(async () => host.handlers.findArchive(input, context), /unique matching archive/);
});

test("legacy Archive proof checks only the named canonical destination", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-archive-proof-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "fixture";
  const changes = join(checkout, "openspec", "changes");
  const workspace = { checkout, planningRoot: checkout, changeDir: join(changes, change) };
  const checked = join(changes, "archive", "2026-11-25-fixture");
  const recorded = join(changes, "archive", "2026-11-24-fixture");
  await mkdir(workspace.changeDir, { recursive: true });
  const artifacts = await writeFile(join(workspace.changeDir, "tasks.md"), "- [x] Verified\n").then(() => snapshot(workspace));
  await mkdir(checked, { recursive: true });
  await writeFile(join(checked, "tasks.md"), "- [x] Verified\n");
  assert.equal(await confirmArchive(workspace, change, artifacts.artifacts, recorded), null);
  await rename(workspace.changeDir, recorded);
  await assert.rejects(confirmArchive(workspace, change, artifacts.artifacts), /unique matching archive/);
  assert.equal(await confirmArchive(workspace, change, artifacts.artifacts, recorded), recorded);
  await rm(recorded, { recursive: true });
  await assert.rejects(confirmArchive(workspace, change, artifacts.artifacts, recorded), /unique matching archive/);
  if (process.platform !== "win32") {
    await symlink(checked, recorded);
    await assert.rejects(confirmArchive(workspace, change, artifacts.artifacts, recorded), /unique matching archive/);
  }
});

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
  await writeFile(join(changeDir, "tasks.md"), "- [ ] check one\n\n```\n- [A] literal\n```\n");
  const workspace = { checkout, planningRoot, changeDir };
  const initial = await snapshot(workspace);
  await writeFile(join(changeDir, "tasks.md"), "- [x] check one\n\n```\n- [A] literal\n```\n");
  const checked = await snapshot(workspace);
  assert.equal(checked.meaning, initial.meaning);
  assert.notEqual(checked.plan, initial.plan);
  await writeFile(join(changeDir, "tasks.md"), "- [x] check one\n\n```\n- [B] literal\n```\n");
  assert.notEqual((await snapshot(workspace)).meaning, initial.meaning);
  await writeFile(join(checkout, "tracked"), "staged\n");
  await command("git", ["add", "."], checkout);
  const staged = await snapshot(workspace);
  assert.notEqual(staged.implementation, initial.implementation);
  await writeFile(join(checkout, "tracked"), "unstaged\n");
  const unstaged = await snapshot(workspace);
  assert.notEqual(unstaged.implementation, staged.implementation);
  await writeFile(join(checkout, "new"), "untracked\n");
  const newFile = await snapshot(workspace);
  assert.notEqual(newFile.implementation, unstaged.implementation);
  await rm(join(checkout, "tracked"));
  const removed = await snapshot(workspace);
  assert.notEqual(removed.implementation, newFile.implementation);
  await writeFile(join(specsDir, "baseline.txt"), "baseline unrelated to Git\n");
  const storeEdit = await snapshot(workspace);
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
  assert.equal(await findArchive(workspace, "example", Date.now() - 86_400_000, afterMove.artifacts), archive);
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

test("host and terminal evidence stream staged and unstaged patches above 8 MiB", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-large-patch-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await command("git", ["init", "-q"], checkout);
  const workspace = { checkout, planningRoot: checkout, changeDir: join(checkout, "openspec", "changes", "fixture") };
  const specs = join(checkout, "openspec", "specs");
  await mkdir(specs, { recursive: true });
  const path = join(specs, "spec.md");
  const body = "Fixture spec\n";
  await writeFile(path, body);
  const large = "Generated output ".repeat(64) + "\n";
  const largeFile = join(checkout, "generated.txt");
  await writeFile(largeFile, large.repeat(9000));
  await command("git", ["add", "generated.txt"], checkout);
  const staged = await snapshot(workspace);
  await writeFile(largeFile, large.toUpperCase().repeat(9000));
  const verified = await snapshot(workspace);
  assert.notEqual(verified.implementation, staged.implementation);
  assert.equal(verified.index, staged.index);
  assert.deepEqual(verified.gitStatus, [{ root: checkout, status: "AM generated.txt\n?? openspec/specs/spec.md" }]);

  const program = syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, body, body));
  const terminal = () => spawnSync(process.execPath, [], { input: program, cwd: checkout, encoding: "utf8" });
  const accepted = terminal();
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.match(accepted.stdout, /Already synchronized/);
  await command("git", ["add", "generated.txt"], checkout);
  const refused = terminal();
  assert.equal(refused.status, 1, refused.stderr);
  assert.match(refused.stderr, /Verification evidence changed/);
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

test("main-spec index evidence follows the actual repository and ignores unrelated staging", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-spec-index-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const storeRepo = join(root, "store-repo");
  const plainStore = join(root, "plain-store");
  for (const repository of [checkout, storeRepo]) {
    await mkdir(repository);
    await command("git", ["init", "-q"], repository);
  }
  for (const [planningRoot, repository] of [[checkout, checkout], [join(storeRepo, "nested-store"), storeRepo], [plainStore, null]] as const) {
    const workspace = { checkout, planningRoot, changeDir: join(planningRoot, "openspec", "changes", "fixture") };
    const specs = join(planningRoot, "openspec", "specs");
    const path = join(specs, "main.md");
    await mkdir(specs, { recursive: true });
    await writeFile(path, "existing main-spec edit\n");
    const baseline = await snapshot(workspace);
    if (!repository) {
      assert.equal(baseline.mainSpecsIndex, null);
      continue;
    }
    assert.equal(typeof baseline.mainSpecsIndex, "string");
    const unrelated = join(repository, "unrelated.txt");
    await writeFile(unrelated, "unrelated edit\n");
    await command("git", ["add", "--", unrelated], repository);
    const before = await snapshot(workspace);
    assert.equal(before.mainSpecsIndex, baseline.mainSpecsIndex);
    await command("git", ["add", "--", path], repository);
    const after = await snapshot(workspace);
    assert.equal(after.implementation, before.implementation);
    assert.equal(after.mainSpecs, before.mainSpecs);
    assert.notEqual(after.mainSpecsIndex, before.mainSpecsIndex);
    assert.notEqual(after.full, before.full);
    if (repository !== checkout) {
      const body = await readFile(path, "utf8");
      const program = syncFileProgram(workspace, "fixture", path, before, singleSpecPlan(path, body, body));
      const refused = spawnSync(process.execPath, [], { input: program, cwd: checkout, encoding: "utf8" });
      assert.equal(refused.status, 1);
      assert.match(refused.stderr, /Verification evidence changed in the main-spec index/);
    }
    await command("git", ["rm", "--cached", "--", path], repository);
    assert.equal((await snapshot(workspace)).full, before.full);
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
  assert.equal(localEvidence.legacyMainSpecsIndex, digest(planningRoot + "\0" + digest(records)));
  assert.equal(localEvidence.legacyMainSpecsIndex, externalEvidence.legacyMainSpecsIndex);
  assert.notEqual(localEvidence.legacyMainSpecsIndex, localEvidence.mainSpecsIndex);
});

test("snapshots and the terminal guard reject a linked OpenSpec config introduced after preflight", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-linked-config-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await command("git", ["init", "-q"], checkout);
  const changes = join(checkout, "openspec", "changes");
  const specs = join(checkout, "openspec", "specs");
  await Promise.all([mkdir(changes, { recursive: true }), mkdir(specs, { recursive: true })]);
  const workspace = await resolveWorkspace({ cwd: checkout, change: "fixture" });
  const path = join(specs, "spec.md");
  const body = "Existing main spec\n";
  await writeFile(path, body);
  const before = await snapshot(workspace);
  const config = join(checkout, "openspec", "config.yaml");
  const target = join(checkout, "policy.yaml");
  await writeFile(target, "schema: spec-driven\n");
  await symlink(target, config);
  await assert.rejects(snapshot(workspace), /OpenSpec config must be a regular file.*config.yaml/);
  const program = syncFileProgram(workspace, "fixture", path, before, singleSpecPlan(path, body, body));
  const refused = spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /OpenSpec config must be a regular file.*config.yaml/);
});

test("raw evidence and the Sync writer detect Git-normalized and hidden tracked edits", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-raw-evidence-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const planningRoot = join(root, "planning");
  const outside = join(root, "outside");
  const changeDir = join(planningRoot, "openspec", "changes", "fixture");
  const workspace = { checkout, planningRoot, changeDir };
  const spec = join(planningRoot, "openspec", "specs", "fixture", "spec.md");
  const git = (args: string[]) => command("git", args, checkout);
  await mkdir(join(checkout, "package"), { recursive: true });
  await mkdir(outside);
  await mkdir(join(planningRoot, "openspec", "specs"), { recursive: true });
  await initEvidence(checkout);
  await git(["config", "filter.endpoint.clean", "sed '/^ENDPOINT=/d'"]);
  await git(["config", "core.filemode", "false"]);
  await writeFile(join(checkout, ".gitattributes"), "greeting.txt text eol=crlf\nservice.txt filter=endpoint\n");
  await writeFile(join(checkout, ".gitignore"), "still-present.txt\n");
  const verifiedInputs = new Map([
    ["greeting.txt", "Hello\r\n"],
    ["service.txt", "MODE=production\nENDPOINT=https://verified.example\n"],
    ["assumed.txt", "assumed unchanged\n"],
    ["skipped.txt", "skip-worktree entry\n"],
    ["package/entry.txt", "tracked package contents\n"],
    ["still-present.txt", "tracked before index removal\n"],
  ]);
  for (const [path, contents] of verifiedInputs) await writeFile(join(checkout, path), contents);
  const outsideFile = join(outside, "entry.txt");
  await writeFile(outsideFile, "original outside the checkout\n");
  await symlink(outsideFile, join(checkout, "linked.txt"));
  await git(["add", "-A"]);
  await git(["add", "-f", "still-present.txt"]);
  await git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "tracked fixture"]);
  await git(["update-index", "--assume-unchanged", "assumed.txt"]);
  await git(["update-index", "--skip-worktree", "skipped.txt"]);
  const verified = await snapshot(workspace);
  const program = syncFileProgram(workspace, "fixture", spec, verified, singleSpecPlan(spec, null, "new spec\n"), randomUUID());
  for (const [path, contents] of [
    ["greeting.txt", "Hello\n"],
    ["service.txt", "MODE=production\nENDPOINT=https://different.example\n"],
    ["assumed.txt", "changed behind assume-unchanged\n"],
    ["skipped.txt", "changed behind skip-worktree\n"],
  ]) {
    await writeFile(join(checkout, path), contents);
    assert.equal(await git(["diff", "--no-ext-diff", "--no-textconv", "--binary", "--", path]), "", path);
    const changed = await snapshot(workspace);
    assert.notEqual(changed.implementation, verified.implementation, path);
    assert.notEqual(changed.full, verified.full, path);
    assert.equal(changed.index, verified.index, path);
    const refused = spawnSync(process.execPath, [], { input: program, encoding: "utf8", cwd: checkout });
    assert.equal(refused.status, 1, refused.stderr);
    assert.match(refused.stderr, /Verification evidence changed/);
    await assert.rejects(readFile(spec), { code: "ENOENT" });
    await writeFile(join(checkout, path), verifiedInputs.get(path)!);
  }
  const assumed = join(checkout, "assumed.txt");
  await chmod(assumed, 0o755);
  assert.notEqual((await snapshot(workspace)).implementation, verified.implementation);
  await chmod(assumed, 0o644);
  await rm(assumed);
  assert.notEqual((await snapshot(workspace)).implementation, verified.implementation);
  await writeFile(assumed, verifiedInputs.get("assumed.txt")!);
  assert.equal((await snapshot(workspace)).full, verified.full);

  await writeFile(outsideFile, "changed outside the checkout\n");
  assert.equal((await snapshot(workspace)).full, verified.full);
  await rm(join(checkout, "linked.txt"));
  await symlink(join(outside, "different.txt"), join(checkout, "linked.txt"));
  assert.notEqual((await snapshot(workspace)).implementation, verified.implementation);
  await rm(join(checkout, "linked.txt"));
  await symlink(outsideFile, join(checkout, "linked.txt"));

  await git(["update-index", "--assume-unchanged", "package/entry.txt"]);
  const normal = await snapshot(workspace);
  await rm(join(checkout, "package"), { recursive: true });
  await symlink(outside, join(checkout, "package"), "dir");
  const replaced = await snapshot(workspace);
  assert.notEqual(replaced.implementation, normal.implementation);
  await writeFile(outsideFile, "more changes outside the checkout\n");
  assert.equal((await snapshot(workspace)).full, replaced.full);

  await git(["rm", "--cached", "still-present.txt"]);
  const stagedRemoval = await snapshot(workspace);
  assert.notEqual(stagedRemoval.index, verified.index);
  const status = await git(["status", "--porcelain"]);
  await writeFile(join(checkout, "still-present.txt"), "external change after staged removal\n");
  assert.equal(await git(["status", "--porcelain"]), status);
  assert.notEqual((await snapshot(workspace)).implementation, stagedRemoval.implementation);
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

test("host and worker evidence block staged, modified, untracked and nested submodule contents", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-submodule-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const library = join(root, "library");
  const nested = join(root, "nested");
  const commit = (cwd: string) => command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "content"], cwd);
  for (const path of [checkout, library, nested]) {
    await mkdir(path);
    await initEvidence(path);
  }
  for (const path of [library, nested]) {
    await writeFile(join(path, "tracked.txt"), "original contents\n");
    await writeFile(join(path, ".gitattributes"), "greeting.txt text eol=crlf\nservice.txt filter=endpoint\n");
    await command("git", ["config", "filter.endpoint.clean", "sed '/^ENDPOINT=/d'"], path);
    await writeFile(join(path, "greeting.txt"), "Hi\r\n");
    await writeFile(join(path, "service.txt"), "MODE=production\nENDPOINT=https://verified.example\n");
    await command("git", ["add", "."], path);
    await commit(path);
  }
  await command("git", ["-c", "protocol.file.allow=always", "submodule", "add", nested, "inner"], library);
  await command("git", ["config", "-f", ".gitmodules", "submodule.inner.ignore", "all"], library);
  await command("git", ["add", ".gitmodules"], library);
  await commit(library);
  await command("git", ["-c", "protocol.file.allow=always", "submodule", "add", library, "vendor lib"], checkout);
  await command("git", ["-c", "protocol.file.allow=always", "submodule", "update", "--init", "--recursive"], checkout);
  await command("git", ["config", "-f", ".gitmodules", "submodule.vendor lib.ignore", "all"], checkout);
  await command("git", ["add", ".gitmodules"], checkout);
  await commit(checkout);

  const changeDir = join(checkout, "openspec", "changes", "fixture");
  const workspace = { checkout, planningRoot: checkout, changeDir };
  const specDir = join(checkout, "openspec", "specs", "fixture");
  const spec = join(specDir, "spec.md");
  await mkdir(specDir, { recursive: true });
  const baseline = "main spec before Sync\n";
  await writeFile(spec, baseline);
  const module = join(checkout, "vendor lib");
  const inner = join(module, "inner");
  for (const dir of [module, inner]) {
    await command("git", ["config", "filter.endpoint.clean", "sed '/^ENDPOINT=/d'"], dir);
    await writeFile(join(dir, "service.txt"), "MODE=production\nENDPOINT=https://verified.example\n");
    // Git status can report a dirty stat cache even when its diff is empty.
    // Exercise the raw checks under the submodule's clean-status gate.
    await command("git", ["update-index", "--assume-unchanged", "greeting.txt", "service.txt"], dir);
  }
  const clean = await snapshot(workspace);
  const program = syncFileProgram(workspace, "fixture", spec, clean, singleSpecPlan(spec, baseline, "new spec\n"), randomUUID());
  for (const [dir, path, contents] of [
    [module, "greeting.txt", "Hi\n"],
    [inner, "service.txt", "MODE=production\nENDPOINT=https://different.example\n"],
  ]) {
    const file = join(dir, path);
    const original = await readFile(file);
    await writeFile(file, contents);
    assert.equal(await command("git", ["status", "--porcelain"], dir), "");
    const changed = await snapshot(workspace);
    assert.notEqual(changed.implementation, clean.implementation);
    const refused = spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /Verification evidence changed/);
    assert.equal(await readFile(spec, "utf8"), baseline);
    await writeFile(file, original);
  }
  assert.equal((await snapshot(workspace)).full, clean.full);
  const tracked = join(module, "tracked.txt");
  const blocked = /Git submodule "vendor lib" has staged, modified or untracked contents/;
  for (const content of ["first dirty contents\n", "second dirty contents\n"]) {
    await writeFile(tracked, content);
    await assert.rejects(snapshot(workspace), blocked);
  }
  await command("git", ["add", "tracked.txt"], module);
  await assert.rejects(snapshot(workspace), blocked);
  await command("git", ["restore", "--staged", "--worktree", "tracked.txt"], module);
  const innerTracked = join(inner, "tracked.txt");
  const untracked = join(inner, "loose.txt");
  const innerBlocked = /Git submodule "vendor lib\/inner" has staged, modified or untracked contents/;
  const outerStatus = () => command("git", ["status", "--porcelain=v2", "--ignore-submodules=none", "--", "vendor lib"], checkout);
  await writeFile(innerTracked, "nested tracked drift hidden by ignore=all\n");
  assert.equal(await outerStatus(), "");
  await assert.rejects(snapshot(workspace), innerBlocked);
  const refused = spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, innerBlocked);
  assert.equal(await readFile(spec, "utf8"), baseline);
  await command("git", ["add", "tracked.txt"], inner);
  await assert.rejects(snapshot(workspace), innerBlocked);
  await command("git", ["restore", "--staged", "--worktree", "tracked.txt"], inner);
  await writeFile(untracked, "untracked inside the nested submodule\n");
  await assert.rejects(snapshot(workspace), innerBlocked);
  await rm(untracked);
  assert.equal((await snapshot(workspace)).full, clean.full);

  const indexedInner = (await command("git", ["rev-parse", "HEAD"], inner)).trim();
  await writeFile(innerTracked, "new nested commit\n");
  await command("git", ["add", "tracked.txt"], inner);
  await commit(inner);
  const changedInner = (await command("git", ["rev-parse", "HEAD"], inner)).trim();
  assert.equal(await outerStatus(), "");
  await assert.rejects(snapshot(workspace), /Nested Git submodule "vendor lib\/inner" has a HEAD that differs from its parent index/);
  await command("git", ["update-index", "--cacheinfo", `160000,${changedInner},inner`], module);
  await assert.rejects(snapshot(workspace), blocked);
  await command("git", ["restore", "--staged", "inner"], module);
  await command("git", ["checkout", "--detach", indexedInner], inner);
  await writeFile(tracked, "new committed submodule content\n");
  await command("git", ["add", "tracked.txt"], module);
  await commit(module);
  assert.notEqual((await snapshot(workspace)).implementation, clean.implementation);

  await command("git", ["rm", "--cached", "inner"], module);
  await writeFile(join(inner, "service.txt"), "MODE=production\nENDPOINT=https://changed-after-index-removal.example\n");
  await assert.rejects(snapshot(workspace), blocked);
  await command("git", ["restore", "--staged", "inner"], module);
  await command("git", ["submodule", "deinit", "--", "inner"], module);
  await writeFile(untracked, "File hidden by the uninitialized gitlink\n");
  await assert.rejects(snapshot(workspace), /Git submodule "vendor lib\/inner" is uninitialized/);
});

test("HEAD-only gitlinks cover retained repositories, replacements and absence after staged removal", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-retained-gitlink-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "checkout");
  const source = join(root, "source");
  const moved = join(root, "moved");
  for (const path of [checkout, source]) {
    await mkdir(path);
    await initEvidence(path);
  }
  const git = (cwd: string, ...args: string[]) => command("git", args, cwd);
  const commit = (cwd: string) => git(cwd, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
  const endpoint = "MODE=live\nENDPOINT=https://production.example\n";
  await git(source, "config", "filter.endpoint.clean", "sed '/^ENDPOINT=/d'");
  await writeFile(join(source, ".gitattributes"), "endpoint.txt filter=endpoint\n");
  await writeFile(join(source, "endpoint.txt"), endpoint);
  await git(source, "add", "-A");
  await commit(source);
  await git(checkout, "-c", "protocol.file.allow=always", "submodule", "add", source, "runtime");
  await writeFile(join(checkout, ".gitignore"), "/runtime\n");
  await git(checkout, "add", ".gitignore");
  await commit(checkout);
  const runtime = join(checkout, "runtime");
  await git(runtime, "config", "filter.endpoint.clean", "sed '/^ENDPOINT=/d'");
  await writeFile(join(runtime, "endpoint.txt"), endpoint);
  await git(runtime, "update-index", "--assume-unchanged", "endpoint.txt");
  await git(checkout, "rm", "--cached", "runtime");
  assert.equal(await git(checkout, "ls-files", "--stage", "--", "runtime"), "");
  assert.match(await git(checkout, "ls-tree", "HEAD", "runtime"), /^160000 commit /);

  const changeDir = join(checkout, "openspec", "changes", "fixture");
  const workspace = { checkout, planningRoot: checkout, changeDir };
  const specRoot = join(checkout, "openspec", "specs");
  const spec = join(specRoot, "fixture", "spec.md");
  await mkdir(specRoot, { recursive: true });
  const before = await snapshot(workspace);
  const program = syncFileProgram(workspace, "fixture", spec, before, singleSpecPlan(spec, null, "production requirement\n"), randomUUID());
  const status = await git(checkout, "status", "--porcelain");
  await writeFile(join(runtime, "endpoint.txt"), endpoint.replace("production", "staging"));
  assert.equal(await git(checkout, "status", "--porcelain"), status);
  assert.equal(await git(runtime, "status", "--porcelain"), "");
  const after = await snapshot(workspace);
  assert.equal(after.index, before.index);
  assert.notEqual(after.full, before.full);
  const refused = spawnSync(process.execPath, [], { input: program, encoding: "utf8", cwd: checkout });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /Verification evidence changed/);
  await assert.rejects(readFile(spec), { code: "ENOENT" });
  await writeFile(join(runtime, "endpoint.txt"), endpoint);
  assert.equal((await snapshot(workspace)).full, before.full);

  await rename(runtime, moved);
  const absent = await snapshot(workspace);
  assert.notEqual(absent.implementation, before.implementation);
  await mkdir(runtime);
  await writeFile(join(runtime, "ordinary.txt"), "staged replacement for the gitlink\n");
  await git(checkout, "add", "-f", "runtime/ordinary.txt");
  await writeFile(join(runtime, "ignored.txt"), "first replacement content\n");
  const replacement = await snapshot(workspace);
  await writeFile(join(runtime, "ignored.txt"), "changed ignored replacement content\n");
  assert.notEqual((await snapshot(workspace)).implementation, replacement.implementation);
  await git(checkout, "rm", "--cached", "runtime/ordinary.txt");
  await rm(runtime, { recursive: true });
  await symlink(moved, runtime, "dir");
  const linked = await snapshot(workspace);
  assert.notEqual(linked.implementation, absent.implementation);
  await writeFile(join(moved, "endpoint.txt"), "outside the pinned checkout\n");
  assert.equal((await snapshot(workspace)).full, linked.full);
});

test("former gitlink scans exclude managed spec, change and archive paths while retaining ordinary paths", async (t) => {
  for (const former of ["openspec/specs", "openspec"]) {
    await t.test(former, async (caseTest) => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-managed-gitlink-")));
      caseTest.after(() => rm(root, { recursive: true, force: true }));
      const checkout = join(root, "checkout");
      const source = join(root, "source");
      for (const path of [checkout, source]) {
        await mkdir(path);
        await initEvidence(path);
      }
      const git = (...args: string[]) => command("git", args, checkout);
      await git("-c", "protocol.file.allow=always", "submodule", "add", source, former);
      await writeFile(join(checkout, ".gitignore"), `/${former}\n`);
      await git("add", ".gitignore");
      await git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "managed gitlink");
      await git("rm", "--cached", former);
      await rm(join(checkout, former), { recursive: true });

      const change = "managed-fixture";
      const openspec = join(checkout, "openspec");
      const specs = join(openspec, "specs");
      const changeDir = join(openspec, "changes", change);
      const workspace = { checkout, planningRoot: checkout, changeDir };
      const deltaDir = join(changeDir, "specs", "fixture");
      const tasks = join(changeDir, "tasks.md");
      const neighbor = join(openspec, "specs-notes.txt");
      await mkdir(deltaDir, { recursive: true });
      await mkdir(specs, { recursive: true });
      await writeFile(join(changeDir, "proposal.md"), "## Why\nExercise the staged gitlink replacement.\n\n## What Changes\nAdd a disposable capability.\n");
      await writeFile(join(changeDir, "design.md"), "## Decisions\nKeep managed files out of implementation evidence.\n");
      await writeFile(tasks, "## Tasks\n\n- [x] Verify the capability\n");
      await writeFile(join(deltaDir, "spec.md"), "## ADDED Requirements\n\n" + requirement("Fixture", "record the planned result"));
      await writeFile(neighbor, "unchanged file beside the managed spec directory\n");
      const verified = await snapshot(workspace);
      const plan = await prepareSync(workspace, change, verified);
      assert.ok(plan);
      const [update] = plan.updates;
      const program = syncFileProgram(workspace, change, update.path, verified, plan, randomUUID());
      const execute = () => spawnSync(process.execPath, [], { input: program, encoding: "utf8", cwd: checkout });

      await writeFile(tasks, "## Tasks\n\n- [ ] Verify the capability\n");
      const editedPlan = await snapshot(workspace);
      assert.equal(editedPlan.implementation, verified.implementation);
      assert.notEqual(editedPlan.plan, verified.plan);
      assert.match(execute().stderr, /Verification evidence changed/);
      await writeFile(tasks, "## Tasks\n\n- [x] Verify the capability\n");
      await writeFile(neighbor, "unexpected edit beside the managed spec directory\n");
      assert.notEqual((await snapshot(workspace)).implementation, verified.implementation);
      assert.match(execute().stderr, /Verification evidence changed/);
      await writeFile(neighbor, "unchanged file beside the managed spec directory\n");

      const sync = execute();
      assert.equal(sync.status, 0, sync.stderr);
      assert.equal(await readFile(update.path, "utf8"), update.expected);
      assert.deepEqual(await checkSync(workspace, change, plan.inventory, plan.updates, true), []);
      const synced = await snapshot(workspace);
      assert.equal(synced.implementation, verified.implementation);
      assert.equal(synced.index, verified.index);
      assert.notEqual(synced.mainSpecs, verified.mainSpecs);

      const archive = archiveDestination(workspace, change);
      await command("openspec", ["archive", change, "--skip-specs", "--json"], checkout);
      const archived = await snapshot(workspace, archive);
      assert.equal(archived.implementation, synced.implementation);
      assert.equal(archived.index, synced.index);
      assert.equal(archived.plan, synced.plan);
      assert.equal(archived.mainSpecs, synced.mainSpecs);
    });
  }
});

test("closeout checks destination and reconciles only expected completed Sync files", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-sync-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const changes = join(checkout, "openspec", "changes");
  const specRoot = join(checkout, "openspec", "specs");
  await mkdir(changes, { recursive: true });
  await mkdir(specRoot, { recursive: true });
  await command("openspec", ["new", "change", "sync-fixture"], checkout);
  const changeDir = join(changes, "sync-fixture");
  const workspace = { checkout, planningRoot: checkout, changeDir };
  await writeFile(join(changeDir, "proposal.md"), "# Proposal\n\n## Why\nExercise closeout.\n\n## What Changes\nAdd fixture behavior.\n");
  await writeFile(join(changeDir, "design.md"), "# Design\n\nA local fixture.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [ ] Verify the fixture behavior\n");
  for (const name of ["first", "second"]) {
    const folder = join(changeDir, "specs", name);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "spec.md"), `\uFEFF## ADDED Requirements\n${requirement(name, "return evidence for the test")}`);
  }
  const config = join(checkout, "openspec", "config.yaml");
  const rule = "New main-spec titles must start with Project Standard.";
  const specsRules = `schema: spec-driven\nrules:\n  specs:\n    - "${rule}"\n`;
  await writeFile(config, specsRules);
  const instructions = JSON.parse(await command("openspec", ["instructions", "specs", "--change", "sync-fixture", "--json"], checkout));
  assert.deepEqual(instructions.rules, [rule]);
  await assert.rejects(checkReviewSync(workspace, "sync-fixture", await snapshot(workspace)),
    /cannot verify compliance with OpenSpec rules\.specs \(1 configured\).*spec\.md/);
  await assert.rejects(planStatus(workspace, "sync-fixture", true), /incomplete/);
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the fixture behavior\n");
  const tasksFile = join(changeDir, "tasks.md");
  await chmod(tasksFile, 0o000);
  await assert.rejects(planStatus(workspace, "sync-fixture", true), /tracking|EACCES|unavailable/i);
  await chmod(tasksFile, 0o644);
  const destination = archiveDestination(workspace, "sync-fixture");
  await mkdir(destination, { recursive: true });
  await assert.rejects(prepareVerified(workspace, "sync-fixture"), /destination already exists/);
  await rm(destination, { recursive: true });
  assert.equal(await checkDestination(workspace, "sync-fixture"), destination);
  await assert.rejects(prepareVerified(workspace, "sync-fixture"), /cannot verify compliance with OpenSpec rules\.specs \(1 configured\).*spec\.md/);
  await assert.rejects(readFile(join(specRoot, "first", "spec.md")), { code: "ENOENT" });
  await writeFile(config, "schema: spec-driven\nrules:\n  proposal:\n    - Document the scope.\n");

  const implementation = join(checkout, "implementation.txt");
  await writeFile(implementation, "verified staged edit\n");
  await command("git", ["add", "implementation.txt"], checkout);
  await writeFile(implementation, "verified unstaged edit\n");
  await writeFile(join(checkout, "verified.txt"), "verified untracked edit\n");
  await assert.rejects(prepareSync(workspace, "sync-fixture", await snapshot(workspace), undefined, (file, args, cwd, signal) =>
    args[0] === "instructions" && args[1] === "specs" ? Promise.resolve("{}") : command(file, args, cwd, signal)),
  /Cannot establish OpenSpec specs rules from the captured instructions/);
  const prepared = await prepareVerified(workspace, "sync-fixture");
  const verified = await snapshot(workspace);
  assert.equal(prepared.baselineDigest, verified.mainSpecs);
  assert.equal(prepared.planDigest, verified.plan);
  assert.equal(prepared.updates.length, 2);
  const [first, second] = prepared.updates;
  const execute = (update: typeof first) => {
    const program = syncFileProgram(workspace, "sync-fixture", update.path, verified, prepared, randomUUID());
    return () => spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
  };
  const syncFirst = execute(first);
  const syncSecond = execute(second);
  const lateFile = join(checkout, "late-implementation.txt");
  await writeFile(tasksFile, "## Tasks\n\n- [ ] Verify the fixture behavior\n");
  assert.match(syncFirst().stderr, /Verification evidence changed/);
  await writeFile(lateFile, "Unverified implementation change after handoff\n");
  assert.match(syncFirst().stderr, /Verification evidence changed/);
  await writeFile(tasksFile, "## Tasks\n\n- [x] Verify the fixture behavior\n");
  assert.match(syncFirst().stderr, /Verification evidence changed/);
  await rm(lateFile);
  await assert.rejects(realpath(join(specRoot, "first")), { code: "ENOENT" });
  const firstResult = syncFirst();
  assert.equal(firstResult.status, 0, firstResult.stderr);
  assert.deepEqual(await checkSync(workspace, "sync-fixture", prepared.inventory, prepared.updates, false), [second.path]);
  await writeFile(first.path, "Unexpected spec content\n");
  await assert.rejects(checkSync(workspace, "sync-fixture", prepared.inventory, prepared.updates, false), /differs from its recorded baseline/);
  await writeFile(first.path, first.expected!);
  const secondResult = syncSecond();
  assert.equal(secondResult.status, 0, secondResult.stderr);
  assert.deepEqual(await checkSync(workspace, "sync-fixture", prepared.inventory, prepared.updates, true), []);
  await writeFile(config, specsRules);
  assert.equal(await checkReviewSync(workspace, "sync-fixture", await snapshot(workspace)), true);
  const beforeArchive = await snapshot(workspace);
  await command("openspec", ["archive", "sync-fixture", "--skip-specs", "--json"], checkout);
  assert.equal(await findArchive(workspace, "sync-fixture", Date.now() - 86_400_000, beforeArchive.artifacts), destination);
  const archived = await snapshot(workspace, destination);
  assert.equal(archived.plan, beforeArchive.plan);
  assert.equal(archived.implementation, beforeArchive.implementation);
  assert.equal(archived.mainSpecs, beforeArchive.mainSpecs);
  await writeFile(join(checkout, "implementation.txt"), "Late unreviewed code\n");
  assert.notEqual((await snapshot(workspace, destination)).implementation, beforeArchive.implementation);
  await writeFile(first.path, first.expected + "Post-archive main-spec drift\n");
  assert.notEqual((await snapshot(workspace, destination)).mainSpecs, beforeArchive.mainSpecs);
  assert.equal(await findArchive(workspace, "sync-fixture", Date.now() - 86_400_000, beforeArchive.artifacts), destination);
});

test("closeout accepts an explicit OpenSpec omission and blocks an unresolved delta", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-omission-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const changeDir = join(checkout, "openspec", "changes", "omit-fixture");
  await mkdir(changeDir, { recursive: true });
  await mkdir(join(checkout, "openspec", "specs"));
  const workspace = { checkout, planningRoot: checkout, changeDir };
  await writeFile(join(changeDir, "proposal.md"), "# Proposal\n\n## Why\nExercise an explicit omission.\n\n## What Changes\nTest the root without specification deltas.\n");
  await writeFile(join(changeDir, "design.md"), "# Design\n\nA local fixture.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the fixture\n");
  await assert.rejects(prepareVerified(workspace, "omit-fixture"), /incomplete|incompatible/);
  await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\nskip_specs: true\n");
  const plan = await prepareVerified(workspace, "omit-fixture");
  assert.equal(plan.omitted, true);
  assert.deepEqual(plan.updates, []);
  assert.deepEqual(await checkSync(workspace, "omit-fixture", plan.inventory, plan.updates, true), []);
  const first = archiveDestination(workspace, "omit-fixture", new Date(2026, 10, 24, 23, 59));
  const later = archiveDestination(workspace, "omit-fixture", new Date(2026, 10, 25, 0, 0));
  assert.notEqual(first, later);
  assert.equal(archiveDestination(workspace, "2026-11-24-omit-fixture", new Date(2026, 10, 25)), first);
  await mkdir(later, { recursive: true });
  await assert.rejects(checkDestination(workspace, "omit-fixture", new Date(2026, 10, 25)), /destination already exists/);
  await rm(later, { recursive: true });
  await mkdir(join(changeDir, "specs"), { recursive: true });
  await writeFile(join(changeDir, "specs", "unresolved.md"), "Unresolved spec artifact\n");
  await assert.rejects(prepareVerified(workspace, "omit-fixture"), /delta set|invalid|requirement|spec/i);
});

test("retirement preview enforces OpenSpec safeguards without editing the main spec", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-retire-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "retire-fixture";
  const changeDir = join(checkout, "openspec", "changes", change);
  const main = join(checkout, "openspec", "specs", "fixture", "spec.md");
  const delta = join(changeDir, "specs", "fixture", "spec.md");
  await mkdir(join(changeDir, "specs", "fixture"), { recursive: true });
  await mkdir(join(checkout, "openspec", "specs", "fixture"), { recursive: true });
  const workspace = { checkout, planningRoot: checkout, changeDir };
  const original = "# Fixture Specification\n\n## Purpose\nThe fixture is used to verify main-spec retirement behavior.\n\n## Requirements\n\n"
    + requirement("Retire fixture", "provide a disposable response");
  await writeFile(main, original);
  await writeFile(delta, "## REMOVED Requirements\n\n### Requirement: Retire fixture\n**Reason**: The fixture has been retired.\n\n**Migration**: Remove the disposable response.\n");
  await writeFile(join(changeDir, "proposal.md"), "## Why\nExercise the retirement safeguard.\n\n## What Changes\nRemove an unused capability.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nRemove the unused fixture capability.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Remove the fixture\n");
  await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\n");
  await assert.rejects(prepareVerified(workspace, change), /retire_capabilities/);
  await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\nretire_capabilities: true\n");
  await writeFile(join(checkout, "openspec", "config.yaml"), "schema: spec-driven\nrules:\n  specs:\n    - Describe observable behavior.\n");
  assert.equal(await checkReviewSync(workspace, change, await snapshot(workspace), undefined,
    (file, args, cwd, signal) => {
      assert.notEqual(args[0], "archive");
      return command(file, args, cwd, signal);
    }), true);
  const planned = await prepareVerified(workspace, change);
  assert.equal(planned.updates[0]?.baseline, original);
  assert.equal(planned.updates[0]?.expected, null);
  assert.deepEqual(await checkSync(workspace, change, planned.inventory, planned.updates, false), [main]);
  for (const heading of ["## Maintainer Notes", "Maintainer Notes\n----------------"]) {
    await writeFile(main, original + `\n${heading}\nPreserve this additional section.\n`);
    await assert.rejects(prepareVerified(workspace, change), /retire.*unrelated sections/);
  }
});

test("a real OpenSpec removal of Parse C# preserves the separate Parse C requirement", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-requirement-name-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initEvidence(root);
  const change = "retire-csharp";
  const changeDir = join(root, "openspec", "changes", change);
  const capabilityDir = join(root, "openspec", "specs", "parser");
  await mkdir(capabilityDir, { recursive: true });
  await mkdir(join(changeDir, "specs", "parser"), { recursive: true });
  const path = join(capabilityDir, "spec.md");
  const delta = join(changeDir, "specs", "parser", "spec.md");
  const c = requirement("Parse C", "parse C with its existing behavior").replace("Requirement: Parse C\n", "Requirement: Parse C ###\n");
  const csharp = requirement("Parse C#", "parse C# with its own behavior", "C-sharp input");
  await writeFile(path, "# Parser Specification\n\n## Purpose\nDescribe the language parser behavior and compatibility guarantees.\n\n## Requirements\n\n" + c + "\n" + csharp);
  await writeFile(delta, "## REMOVED Requirements\n\n### Requirement: Parse C# ###\n**Reason**: The C# parser is discontinued.\n\n**Migration**: Use a supported C# parser.\n");
  await writeFile(join(changeDir, "proposal.md"), "## Why\nRemove an unused language parser.\n\n## What Changes\nRetire only the C# parser.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nThe C parser remains supported.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify only C# support is removed\n");
  const workspace = { checkout: root, planningRoot: root, changeDir };
  const plan = await prepareVerified(workspace, change);
  assert.equal(plan.updates.length, 1);
  const result = spawnSync(process.execPath, [], {
    input: syncFileProgram(workspace, change, plan.updates[0].path, await snapshot(workspace), plan, randomUUID()), encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const actual = await readFile(path, "utf8");
  assert.ok(actual.includes(c));
  assert.doesNotMatch(actual, /Requirement: Parse C#/);
  await command("openspec", ["validate", "--specs", "--strict", "--json"], root);
  assert.throws(() => projectSpec(actual, "## REMOVED Requirements\n### Requirement: parse c\n", "parser", false,
    [operation("parse c", "REMOVED")]), /match the existing heading exactly/);
});

test("installed OpenSpec feeds mixed delta operations into Sync and an interrupted stage can be recovered", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-mixed-delta-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initEvidence(root);
  const change = "update-parser";
  const changeDir = join(root, "openspec", "changes", change);
  const workspace = { checkout: root, planningRoot: root, changeDir };
  const main = join(root, "openspec", "specs", "languages", "parser");
  const source = join(changeDir, "specs", "languages", "parser");
  await mkdir(main, { recursive: true });
  await mkdir(source, { recursive: true });
  const path = join(main, "spec.md");
  const original = requirement("Old parser name", "parse existing syntax", "Original parser input");
  const retained = requirement("Untouched", "preserve unrelated behavior");
  const baseline = "# Parser Specification\n\n## Purpose\nDescribe the language parser behavior and compatibility guarantees.\n\n## Requirements\n\n"
    + [original, requirement("Legacy parser", "support legacy syntax"), retained].join("\n");
  const addition = requirement("New parser", "accept updated syntax");
  await writeFile(path, baseline);
  await writeFile(join(source, "spec.md"),
    "## REMOVED Requirements\n\n* `### Requirement: Legacy parser`\n\n"
    + "## RENAMED Requirements\n\n+ FROM: `### Requirement: Old parser name`\n+ TO: `### Requirement: Intermediate parser name`\n"
    + "+ FROM: `### Requirement: Intermediate parser name`\n+ TO: `### Requirement: Updated parser name`\n\n"
    + "## ADDED Requirements\n\n" + addition);
  await writeFile(join(changeDir, "proposal.md"), "## Why\nUpdate the language parser.\n\n## What Changes\nRemove legacy syntax, rename a requirement, and add a parser.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nRetain the existing parser behavior after renaming.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the parser changes\n");

  const plan = await prepareVerified(workspace, change);
  const [update] = plan.updates;
  assert.equal(update.baseline, baseline);
  assert.ok(update.expected?.includes(original.replace("Old parser name", "Updated parser name")));
  assert.ok(update.expected?.includes(retained.trimEnd()));
  assert.ok(update.expected?.includes(addition.trimEnd()));
  assert.doesNotMatch(update.expected!, /Requirement: (Legacy parser|Old parser name|Intermediate parser name)/);

  const stage = { path, token: randomUUID() };
  const stagingPath = join(main, syncStageName(stage.token));
  const program = syncFileProgram(workspace, change, update.path, await snapshot(workspace), plan, stage.token);
  const interrupt = 'require("node:fs").renameSync = () => process.kill(process.pid, "SIGKILL");\n';
  const interrupted = spawnSync(process.execPath, [], { input: interrupt + program, encoding: "utf8" });
  assert.equal(interrupted.signal, "SIGKILL", interrupted.stderr);
  assert.equal(await readFile(path, "utf8"), baseline);
  assert.equal(await readFile(stagingPath, "utf8"), update.expected);
  await cleanSyncStages(workspace, [stage], plan.updates);
  await assert.rejects(readFile(stagingPath), { code: "ENOENT" });
  assert.deepEqual(await checkSync(workspace, change, plan.inventory, plan.updates, false), [path]);

  const foreign = join(main, syncStageName(randomUUID()));
  await writeFile(foreign, "Unrelated file\n");
  await writeFile(stagingPath, "Unrecognized replacement\n");
  await assert.rejects(cleanSyncStages(workspace, [stage], plan.updates), /unexpected contents/);
  assert.equal(await readFile(stagingPath, "utf8"), "Unrecognized replacement\n");
  await writeFile(stagingPath, Buffer.from(update.expected!).subarray(0, 10));
  await cleanSyncStages(workspace, [stage], plan.updates);
  assert.equal(await readFile(foreign, "utf8"), "Unrelated file\n");
  await assert.rejects(checkSync(workspace, change, plan.inventory, plan.updates, false), /unrelated main-spec file/);
  await rm(foreign);

  const retried = spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(await readFile(path, "utf8"), update.expected);
  assert.deepEqual(await checkSync(workspace, change, plan.inventory, plan.updates, true), []);
});

test("OpenSpec plans, parses, confirms retirement and validates only the verified bytes captured from a registered store", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-captured-inputs-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    const old = process.env[key];
    process.env[key] = join(root, "global");
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const checkout = join(root, "implementation");
  const planningRoot = join(root, "store");
  const openspec = join(planningRoot, "openspec");
  const change = "update-fixture";
  const changeDir = join(openspec, "changes", change);
  const workspace = { checkout, planningRoot, changeDir, store: "captured-fixture" };
  await mkdir(checkout);
  await initEvidence(checkout);
  for (const path of [join(changeDir, "specs", "parser"), join(changeDir, "specs", "legacy"),
    join(openspec, "specs", "parser"), join(openspec, "specs", "legacy"), join(openspec, "specs", "unrelated")]) await mkdir(path, { recursive: true });

  const config = join(openspec, "config.yaml");
  const metadata = join(changeDir, ".openspec.yaml");
  const delta = join(changeDir, "specs", "parser", "spec.md");
  const main = join(openspec, "specs", "parser", "spec.md");
  const legacy = join(openspec, "specs", "legacy", "spec.md");
  const unrelated = join(openspec, "specs", "unrelated", "spec.md");
  const baseline = "# Parser Specification\n\n## Purpose\nDescribe the fixture parser behavior and the guarantees it provides to callers.\n\n## Requirements\n\n"
    + requirement("Original parser", "keep the verified parser behavior");
  const source = "## RENAMED Requirements\n\n+ FROM: `### Requirement: Original parser`\n+ TO: `### Requirement: Updated parser`\n\n"
    + "## ADDED Requirements\n\n" + requirement("New parser", "use the verified behavior");
  const edits = [
    [config, "schema: spec-driven\n", "schema: transient-schema\n"],
    [metadata, "schema: spec-driven\nretire_capabilities: true\n", "schema: spec-driven\nretire_capabilities: false\n"],
    [delta, source, source.replaceAll("verified", "temporary")],
    [main, baseline, baseline.replaceAll("verified", "temporary")],
  ];
  for (const [path, original] of edits) await writeFile(path, original);
  const legacyBaseline = "# Legacy Specification\n\n## Purpose\nDescribe a fixture capability to retire.\n\n## Requirements\n\n"
    + requirement("Legacy fixture", "support the obsolete path");
  await writeFile(legacy, legacyBaseline);
  const unrelatedBaseline = baseline.replaceAll("parser", "other capability");
  await writeFile(unrelated, unrelatedBaseline);
  await writeFile(join(changeDir, "specs", "legacy", "spec.md"), "## REMOVED Requirements\n\n### Requirement: Legacy fixture\n"
    + "**Reason**: The legacy path is retired.\n\n**Migration**: Use the current parser.\n");
  await writeFile(join(changeDir, "proposal.md"), "## Why\nUpdate the parser fixture.\n\n## What Changes\nUpdate parser requirements and retire the legacy capability.\n");
  await writeFile(join(changeDir, "design.md"), "## Decisions\nPreserve the renamed parser body.\n");
  await writeFile(join(changeDir, "tasks.md"), "## Tasks\n\n- [x] Verify the fixture changes\n");
  await command("openspec", ["store", "register", planningRoot, "--id", workspace.store, "--yes", "--json"], root);
  assert.equal((await planStatus(workspace, change, true)).specs.length, 2);
  const verified = await snapshot(workspace);

  for (const [path, original, temporary] of edits) {
    await writeFile(path, temporary);
    assert.equal(await prepareSync(workspace, change, verified, undefined, async () => assert.fail("Drift must stop before CLI launch.")), null);
    await writeFile(path, original);
    assert.equal((await snapshot(workspace)).full, verified.full);
  }

  const invocations: string[] = [];
  let scratch: string | undefined;
  let prepared: SyncPlan | null = null;
  try {
    prepared = await prepareSync(workspace, change, verified, undefined, async (file, args, cwd, signal) => {
      if (!scratch) {
        scratch = cwd;
        assert.notEqual(cwd, planningRoot);
        for (const [path, , temporary] of edits) await writeFile(path, temporary);
      }
      assert.equal(cwd, scratch);
      assert.ok(!args.includes("--store"));
      invocations.push(args[0] === "instructions" ? `${args[0]} ${args[1]}` : args[0]);
      return command(file, args, cwd, signal);
    });
    assert.ok(prepared);
    assert.deepEqual(invocations, ["status", "instructions apply", "validate", "show", "instructions specs", "archive", "validate"]);
    const projection = prepared.updates.find(({ path }) => path === main);
    assert.equal(projection?.baseline, baseline);
    assert.match(projection?.expected ?? "", /Updated parser\nThe fixture SHALL keep the verified parser behavior/);
    assert.match(projection?.expected ?? "", /New parser\nThe fixture SHALL use the verified behavior/);
    assert.doesNotMatch(projection?.expected ?? "", /temporary/);
    assert.equal(prepared.updates.find(({ path }) => path === legacy)?.expected, null);
    assert.equal(prepared.planDigest, verified.plan);
    assert.equal(prepared.baselineDigest, verified.mainSpecs);
  } finally {
    for (const [path, original] of edits) await writeFile(path, original);
  }
  assert.equal((await snapshot(workspace)).full, verified.full);
  assert.ok(scratch);
  await assert.rejects(realpath(scratch), { code: "ENOENT" });

  assert.ok(prepared);
  const writer = syncFileProgram(workspace, change, main, verified, prepared, randomUUID());
  const retire = syncFileProgram(workspace, change, legacy, verified, prepared);
  const execute = (program: string) => spawnSync(process.execPath, [], { input: program, cwd: checkout, encoding: "utf8" });
  await writeFile(unrelated, unrelatedBaseline + "\nLate unrelated edit\n");
  for (const program of [writer, retire]) {
    const blocked = execute(program);
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /unrelated main-spec file changed/);
  }
  assert.equal(await readFile(main, "utf8"), baseline);
  assert.equal(await readFile(legacy, "utf8"), legacyBaseline);
  await writeFile(unrelated, unrelatedBaseline);

  await writeFile(legacy, legacyBaseline + "\nUnexpected change to another authorized target\n");
  assert.match(execute(writer).stderr, /legacy\/spec.md differs from its recorded baseline/);
  assert.equal(await readFile(main, "utf8"), baseline);
  await writeFile(legacy, legacyBaseline);

  const unrelatedStage = join(openspec, "specs", "parser", syncStageName(randomUUID()));
  await writeFile(unrelatedStage, "Not the stage created by the current writer\n");
  assert.match(execute(writer).stderr, /unrelated main-spec file changed/);
  assert.match(await readFile(unrelatedStage, "utf8"), /Not the stage created/);
  await rm(unrelatedStage);
  const driftDuringStaging = `
const stageTestFs = require("node:fs");
const writeFileSync = stageTestFs.writeFileSync;
stageTestFs.writeFileSync = (file, ...args) => {
  if (typeof file === "number") writeFileSync(${JSON.stringify(unrelated)}, "edit after staging begins");
  return writeFileSync(file, ...args);
};
`;
  assert.match(execute(driftDuringStaging + writer).stderr, /unrelated main-spec file changed/);
  assert.equal(await readFile(main, "utf8"), baseline);
  await writeFile(unrelated, unrelatedBaseline);

  const deletion = execute(retire);
  assert.equal(deletion.status, 0, deletion.stderr);
  const write = execute(writer);
  assert.equal(write.status, 0, write.stderr);
  assert.deepEqual(await checkSync(workspace, change, prepared.inventory, prepared.updates, true), []);

  await rm(delta);
  await symlink(main, delta);
  await assert.rejects(prepareVerified(workspace, change), /requires regular captured input/);
});

test("the worker command checks again after handoff and preserves late edits during Sync", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-sync-write-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initEvidence(root);
  const directory = join(root, "openspec", "specs", "parser");
  const workspace = { checkout: root, planningRoot: root, changeDir: join(root, "openspec", "changes", "fixture") };
  await mkdir(directory, { recursive: true });
  const path = join(directory, "spec.md");
  const baseline = "original main spec\n";
  const expected = "updated main spec\n";
  const late = "unrelated edit after the worker received the command\n";
  const run = (program: string) => spawnSync(process.execPath, [], { input: program, encoding: "utf8" });
  const verified = await snapshot(workspace);
  const program = syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, baseline, expected), randomUUID());
  const possibleDestination = archiveDestination(workspace, "fixture");
  await mkdir(possibleDestination, { recursive: true });
  await writeFile(path, baseline);
  assert.match(run(program).stderr, /archive destination already exists/);
  assert.equal(await readFile(path, "utf8"), baseline);
  await rm(possibleDestination, { recursive: true });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const checked = archiveDestination(workspace, "fixture", yesterday);
  await mkdir(checked);
  assert.match(run(syncFileProgram(workspace, "fixture", path, verified,
    { ...singleSpecPlan(path, baseline, expected), destination: checked }, randomUUID())).stderr, /archive destination already exists/);
  await rm(checked, { recursive: true });
  const occupyDuringStaging = `
const testFs = require("node:fs");
const realChmod = testFs.fchmodSync;
testFs.fchmodSync = (...args) => {
  testFs.mkdirSync(${JSON.stringify(possibleDestination)}, { recursive: true });
  return realChmod(...args);
};
`;
  assert.match(run(occupyDuringStaging + program).stderr, /archive destination already exists/);
  assert.equal(await readFile(path, "utf8"), baseline);
  await rm(possibleDestination, { recursive: true });
  await writeFile(path, baseline);
  await writeFile(path, late);
  assert.match(run(program).stderr, /differs from its recorded baseline/);
  assert.equal(await readFile(path, "utf8"), late);
  assert.match(run(syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, baseline, null))).stderr, /differs from its recorded baseline/);
  assert.equal(await readFile(path, "utf8"), late);
  assert.match(run(syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, null, expected), randomUUID())).stderr, /differs from its recorded baseline/);
  assert.equal(await readFile(path, "utf8"), late);

  await writeFile(path, baseline);
  await chmod(path, 0o644);
  assert.match(run(program).stdout, /Synchronized/);
  assert.equal(await readFile(path, "utf8"), expected);
  assert.match(run(program).stdout, /Already synchronized/);
  const remove = syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, expected, null));
  assert.match(run(remove).stdout, /Synchronized/);
  assert.match(run(remove).stdout, /Already synchronized/);
  const create = syncFileProgram(workspace, "fixture", path, verified, singleSpecPlan(path, null, expected), randomUUID());
  assert.match(run(create).stdout, /Synchronized/);
  assert.equal(await readFile(path, "utf8"), expected);
});

test("Sync uses the host date before and after staging and preserves pre-dated names", async (t) => {
  const checkout = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-pinned-calendar-")));
  t.after(() => rm(checkout, { recursive: true, force: true }));
  await initEvidence(checkout);
  const change = "fixture";
  const workspace = { checkout, planningRoot: checkout, changeDir: join(checkout, "openspec", "changes", change) };
  const spec = join(checkout, "openspec", "specs", "scope", "spec.md");
  const baseline = "main spec\n";
  const expected = "updated spec\n";
  await mkdir(join(spec, ".."), { recursive: true });
  await writeFile(spec, baseline);
  const verified = await snapshot(workspace);
  const early = new Date("2026-11-25T00:05:00Z");
  const later = new Date("2026-11-26T00:05:00Z");
  const calendar = { zone: "Etc/UTC", destination: archiveDestination(workspace, change, early, "Etc/UTC") };
  const workerDefault = archiveDestination(workspace, change, early, "America/Los_Angeles");
  const afterRollover = archiveDestination(workspace, change, later, calendar.zone);
  assert.notEqual(calendar.destination, workerDefault);
  assert.match(archiveDestination(workspace, "2022-03-08-fixture", later, calendar.zone), /archive[/\\]2022-03-08-fixture$/);
  await assert.rejects(checkArchiveCalendar(workspace, change, "Mars/Olympus"), /usable Archive time zone/);
  const plan = { ...singleSpecPlan(spec, baseline, expected), ...calendar };
  const run = (instant: Date, duringStaging?: Date, pinned = plan) => spawnSync(process.execPath, [], {
    encoding: "utf8", env: { ...process.env, TZ: "America/Los_Angeles" },
    input: `let now = ${instant.getTime()};
global.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } };
const fsForClock = require("node:fs");
const chmodForClock = fsForClock.fchmodSync;
fsForClock.fchmodSync = (...args) => { now = ${duringStaging?.getTime() ?? instant.getTime()}; return chmodForClock(...args); };
` + syncFileProgram(workspace, change, spec, verified, pinned, randomUUID()),
  });
  await mkdir(workerDefault, { recursive: true });
  await mkdir(calendar.destination);
  assert.match(run(early).stderr, /archive destination already exists/);
  assert.match(run(later).stderr, /archive destination already exists/);
  assert.equal(await readFile(spec, "utf8"), baseline);
  await rm(calendar.destination, { recursive: true });
  await mkdir(afterRollover);
  assert.match(run(early, later).stderr, /archive destination already exists/);
  assert.equal(await readFile(spec, "utf8"), baseline);
  assert.notEqual(run(early, undefined, { ...plan, zone: "Mars/Olympus" }).status, 0);
  assert.equal(await readFile(spec, "utf8"), baseline);
  const done = run(early);
  assert.equal(done.status, 0, done.stderr);
  assert.equal(await readFile(spec, "utf8"), expected);
});

test("POSIX closeout grants preserve literal program inputs", () => {
  for (const root of ["/work/has ' and $", "C:\\work\\has ' and $", "\\\\host\\share\\has ' and $"]) {
    const workspace = { planningRoot: root, checkout: root, changeDir: root };
    const zone = "Pacific/Honolulu";
    const literal = "line one\nOPEN_SPEC_LOOP_SYNC\n'@\n$(echo literal) `quoted`";
    const update = { ...singleSpecPlan(root, null, literal), zone };
    const setup = { scratch: root, grantId: "grant" };
    const verified = { version: 6, implementation: "i", plan: "p", mainSpecsIndex: null };
    const launch = { binding: { directory: "dir", permit: "file", value: literal }, verified, mainSpecs: "main", plan: update };
    for (const program of [archiveSetupProgram(workspace, "fixture", zone, { ...setup, grantId: literal }),
      archiveProgram(workspace, "fixture", zone, setup, launch),
      syncFileProgram(workspace, "fixture", root, verified, update)]) {
      const command = posixWorkerCommand(program);
      assert.ok(command.startsWith("node <<'OPEN_SPEC_LOOP_SYNC'\n"));
      assert.ok(command.endsWith("OPEN_SPEC_LOOP_SYNC"));
      const data = command.split("\n")[1];
      for (const value of [root, zone, literal]) assert.ok(data.includes(JSON.stringify(value)));
    }
  }
});
