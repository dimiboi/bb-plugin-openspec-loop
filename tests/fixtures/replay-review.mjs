// Feed real Loop responses into the scripted ACP parent for the Python revision wait.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { scriptedParent } from "./scripted-parent.mjs";
import { executionView } from "../../src/execution-record.ts";
import { harness, request, runPhase } from "./workflow-harness.ts";

const root = process.argv[2];
const samples = {};
for (const state of ["idle", "finishing", "scan-error", "overlap"]) {
  const f = harness({ after() {} });
  try {
    const start = await f.api.start("parent", request);
    const { h, thread } = await runPhase(f, start.handoff, {
      destination: "next", reason: "Accepted", checks: [], findings: [],
    });
    const views = () => {
      const row = f.store.get(start.handoff);
      return row.executions.map(execution => executionView(row, execution));
    };
    if (state === "finishing") f.hooks.listed = () => ({ status: "running", runtime: { displayStatus: "running" } });
    if (state === "scan-error") f.hooks.detached = () => { throw Error("scan unavailable"); };
    if (state === "overlap") {
      let tails = 0, release;
      const bothRead = new Promise(resolve => { release = resolve; });
      f.hooks.page = async ({ listed, offset, limit }) => {
        const page = listed.slice(offset, offset + limit);
        if (offset === 1 && !page.length && tails < 2) {
          if (++tails === 2) {
            f.workers.get(thread).archived = true;
            release();
          }
          await bothRead;
        }
        return page;
      };
    }
    writeFileSync(join(root, "submission.json"), JSON.stringify(start));
    writeFileSync(join(root, "delivery-deadline"), String(Date.now() + 10_000));
    const events = [];
    const parent = scriptedParent({
      root, thread: "parent", revision: { notices: "concurrent" },
      log: (action, data) => events.push({ action, ...data, thread: "parent" }),
      launchReply: () => "started",
      sleep: async () => { delete f.hooks.listed; },
      run: async (_, [command, verb, id]) => {
        assert.equal(command, "openspec-loop");
        if (verb === "status") return JSON.stringify(await f.api.status("parent", id, false));
        assert.equal(verb, "advance");
        assert.equal(id, h.run.id);
        return JSON.stringify(await f.api.advance("parent", id));
      },
    });
    const text = `OpenSpec Loop Review run ${h.run.id} ended (completed).`;
    await parent.notice(text, [text, "Review", h.run.id]);
    const runs = views();
    if (runs.length === 2) events.push({ action: "accepted-revision", runId: runs[1].runId });
    assert.equal(f.dispatches.length, runs.length);
    samples[state] = { start, events, runs };
  } finally {
    f.db.close();
  }
}
process.stdout.write(JSON.stringify(samples));
