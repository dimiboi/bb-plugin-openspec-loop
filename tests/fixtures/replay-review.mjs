// Feed real Loop responses into the scripted ACP parent for the Python revision wait.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { scriptedParent } from "./scripted-parent.mjs";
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
    h.run.finishedAt = Date.now();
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
        if (command === "workflows") return JSON.stringify((await f.stock.history(id)).run);
        assert.equal(verb, "advance");
        assert.equal(id, h.run.id);
        return JSON.stringify(await f.api.advance("parent", id));
      },
    });
    const text = `[BB workflow finished · ${h.run.id}]`;
    await parent.notice(text, [text, h.run.id]);
    const runs = [h.run];
    if (f.dispatches.length === 2) {
      const child = (await f.stock.history(f.store.get(start.handoff).workflowId)).run;
      runs.push(child);
      events.push({ action: "accepted-revision", runId: child.id });
    }
    assert.equal(f.dispatches.length, runs.length);
    samples[state] = { start, events, runs };
  } finally {
    f.db.close();
  }
}
process.stdout.write(JSON.stringify(samples));
