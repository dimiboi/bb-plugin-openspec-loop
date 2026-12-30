// The ACP provider supplies the stdio server for this session. Keep its launch
// arguments and environment out of the trace, including on failure.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

const tool = "openspec_loop_decision";
const choices = {
  options: [
    { id: "welcome", label: "Welcome", consequence: "Print Welcome, Ada! with --welcome." },
    { id: "howdy", label: "Howdy", consequence: "Print Howdy, Ada! with --welcome." },
  ],
  recommended: "welcome",
  rationale: "Welcome matches the flag and keeps the original greeting intact.",
};

async function bridgeCall(server, input, log) {
  if (!server) throw Error("No ACP tool bridge");
  const child = spawn(server.command, server.args, {
    env: { ...process.env, ...Object.fromEntries(server.env.map(({ name, value }) => [name, value])) },
    stdio: ["pipe", "pipe", "ignore"],
  });
  const done = once(child, "close");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 15_000);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function rpc(method, params, notify = false) {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params, ...notify ? {} : { id: ++id } }) + "\n");
    if (notify) return;
    for (;;) {
      const row = await lines.next();
      if (row.done) throw Error("ACP tool bridge closed");
      const data = JSON.parse(row.value);
      if (data.id !== id) continue;
      if (data.error) throw Error("ACP tool request failed");
      return data.result;
    }
  }
  try {
    await rpc("initialize", { protocolVersion: "2024-11-05", capabilities: {},
      clientInfo: { name: "fixture", version: "1" } });
    await rpc("notifications/initialized", {}, true);
    const { tools } = await rpc("tools/list", {});
    const listed = name => tools.some(t => t.name === name);
    assert.equal(listed(tool), !!input);
    assert.equal(listed("openspec_loop_phase"), !input);
    log("decision-tools", { parent: !!input });
    if (input) {
      const result = await rpc("tools/call", { name: tool, arguments: input });
      assert.ok(!result.isError && result.content[0]?.text?.startsWith("The request is shown to the user."));
    }
  } finally {
    child.stdin.end();
    await done;
    clearTimeout(timeout);
  }
}

export function decisionTool(mode, log, status, deadline) {
  let bridge, waiting, target;
  const active = !mode.endsWith("idle");
  const success = `Your earlier ${tool} tool call has finished. Its result:`;
  const failure = `Your earlier ${tool} tool call failed:`;
  function current() {
    const row = status(target.handoff);
    const [d] = row.decisions;
    assert.ok(row.runId === target.run && row.attempt === target.attempt && row.decisions.length === 1 &&
      d.id === target.decision && d.kind === "scope" && d.required === "human" && !d.answer &&
      row.execution.acceptance?.revision?.id === d.id && !row.checkoutReleased);
    return d;
  }
  async function present(reopen) {
    await bridgeCall(bridge, { ...target, ...reopen ? { reopen } : choices }, log);
    log("decision-detached", { ...target, reopen });
  }
  async function steer() {
    try {
      return await Promise.race([
        new Promise(resolve => { waiting = resolve; }),
        delay(Math.max(1, deadline() - Date.now()), null, { ref: false }),
      ]);
    } finally { waiting = undefined; }
  }
  return {
    session(servers) { bridge = servers?.find(s => s.name === "bb-bridge"); },
    worker: () => bridgeCall(bridge, undefined, log),
    inject(message) {
      if (!waiting || !(message.includes(success) || message.includes(failure))) return false;
      waiting(message);
      waiting = undefined;
      return true;
    },
    accepts: message => message.includes(success),
    async ask(request) {
      target = request;
      current();
      await present();
      if (!active) return;
      if (mode === "cancel") {
        assert.ok((await steer())?.includes(failure));
        const first = current().presentations[0].openings[0];
        assert.ok(first.outcome === "cancelled" && !first.response);
        await present(first.opening);
      }
      return steer();
    },
    receipt(message) {
      // Fault control drops the delivered payload before the parent sees it.
      // Recover only from the same unresolved Verify inspected before the call.
      if (mode !== "lost") {
        const start = message.indexOf(success);
        assert.ok(start >= 0);
        const reference = JSON.parse(message.slice(start + success.length).trim());
        if (!target && !active) {
          const { handoff, run, attempt, decision } = reference;
          target = { handoff, run, attempt, decision };
        }
        const opening = current().presentations[0].openings.at(-1);
        assert.ok(opening.response && opening.outcome === "received");
        assert.deepEqual(reference, { ...target, receipt: opening.opening });
        return reference;
      }
      log("discarded-tool-result", target);
      const opening = current().presentations[0].openings.at(-1);
      assert.ok(opening.response && opening.outcome === "received");
      return { ...target, receipt: opening.opening };
    },
  };
}
