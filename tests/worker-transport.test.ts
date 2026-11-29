import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stagedWorkerCommand, usesStagedPayload } from "../src/worker-transport.ts";
import { runStagedCommand } from "./fixtures/staged-command.ts";

test("staged launchers execute the verified buffer even if its path changes after the read", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "bb-loop-'$-😀-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const file = join(cwd, "worker's $file %PATH% ! &.cjs");
  const program = "process.exitCode = 37;";
  await writeFile(file, program);
  const command = stagedWorkerCommand(file, program);
  assert.ok(!command.includes(file) && !command.includes(program));
  const preload = join(cwd, "replace.cjs");
  await writeFile(preload, `const fs = require("node:fs");
const read = fs.readFileSync;
fs.readFileSync = (path, ...args) => {
  const bytes = read(path, ...args);
  if (path === process.env.STAGED_FILE) fs.writeFileSync(path, "process.exitCode = 91;");
  return bytes;
};
`);
  const result = runStagedCommand(command, { cwd, encoding: "utf8",
    env: { ...process.env, STAGED_FILE: file, NODE_OPTIONS: "--require=./replace.cjs" } });
  assert.equal(result.status, 37, result.stderr);
  assert.equal(await readFile(file, "utf8"), "process.exitCode = 91;");
  for (const root of ["C:\\work", "\\\\host\\share"]) {
    assert.ok(usesStagedPayload({ planningRoot: root, checkout: root, changeDir: root }));
  }
  assert.throws(() => stagedWorkerCommand("a".repeat(10000), program), /too long/);
});
