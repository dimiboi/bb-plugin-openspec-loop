import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { workerLibrary } from "../src/worker-library.generated.ts";

test("checked-in worker library matches the build from its entry point", () => {
  const check = spawnSync(process.execPath, ["scripts/generate-worker.mjs", "--check"], { encoding: "utf8" });
  assert.equal(check.status, 0, check.stderr);
});

test("embedded helpers run with only Node built-ins in an empty directory", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "bb-loop-worker-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ["--no-global-search-paths", "--input-type=commonjs"], {
    cwd, encoding: "utf8", env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "" },
    input: workerLibrary + `
const assert = require("node:assert/strict");
const { archiveName, archiveIdentity, createEvidenceReader } = workerHelpers;
assert.equal(archiveName("change", new Date("2026-11-25T01:00Z"), "America/New_York"), "2026-11-24-change");
assert.equal(archiveIdentity({ dev: 1n, ino: 2n, birthtimeNs: 3n }), "1:2:3");
const reader = createEvidenceReader(require);
reader.readTree(process.cwd()).then(entries => assert.deepEqual(entries, []));
`,
  });
  assert.equal(result.status, 0, result.stderr);
});
