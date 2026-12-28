import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { preferences } from "../../src/phase-preferences.ts";

const { projectId, selection, requests } = JSON.parse(readFileSync(0, "utf8"));
const existing = { provider: "acp-fixture", model: "fixture", reasoningLevel: "medium" };
const projectKey = `phase-worker:project:${projectId}:`;
const rows = new Map([
  ["phase-worker:Review", existing],
  ["phase-worker:Apply", existing],
  ...["Revise", "Verify", "Archive"].map(phase => [projectKey + phase, existing]),
  ["phase-worker:project:other-fixture-project:Review", existing],
]);
const writes = [];
const handler = preferences({
  list: async prefix => [...rows.keys()].filter(key => key.startsWith(prefix)),
  get: async key => rows.get(key),
  set: async (key, value) => {
    writes.push(key);
    rows.set(key, value);
  },
  delete: async key => {
    writes.push(key);
    rows.delete(key);
  },
}, {
  projects: { list: async () => [{ id: projectId }, { id: "other-fixture-project" }] },
});
const before = await handler.readSettings();
await assert.rejects(
  handler.savePreferences({ projectId, phases: ["Review", "Apply"], selection }),
  /phases must be one phase or all five/,
);
assert.deepEqual(writes, []);
assert.deepEqual(await handler.readSettings(), before);

for (const request of requests) await handler.savePreferences(request);
assert.deepEqual(writes, [projectKey + "Review", projectKey + "Apply"]);
assert.deepEqual(await handler.readSettings(), {
  ...before,
  projects: {
    ...before.projects,
    [projectId]: { ...before.projects[projectId], Review: selection, Apply: selection },
  },
});
