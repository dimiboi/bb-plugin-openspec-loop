import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { loopCommand, registration } from "./src/cli.ts";
import { loop, phaseInput } from "./src/loop.ts";
import { closeoutContract } from "./src/closeout.ts";

import { preferences, preferencesContract } from "./src/phase-preferences.ts";

export const parentDeliveryInstructions = `For explicit delivery of an agreed OpenSpec Explore brief (outcome, constraints and acceptance criteria), or an agreed named OpenSpec plan, use OpenSpec Loop. Before writing implementation, canonical specs or planning artifacts, read the installed openspec-loop SKILL.md at its listed skill resource or path. If it is absent from the catalog, find its installed ID with bb skill list --json, then read it with bb skill show <skill-id>. Reading its catalog description alone is insufficient. The explicit delivery instruction authorizes parent planning and ordinary independent Review-first delivery through archive without a repeated human prompt. Follow that skill: prepare the exact named change before planning writes when its plan is missing or incomplete, use native planning instructions, then run bb openspec-loop start <change> --json for that exact change with the pinned options. Leave implementation to the workflow workers and preserve unrelated active plans. This activation applies only to explicit OpenSpec delivery. Keep ordinary non-OpenSpec work on its normal route. Discovery, discussion and capture-only requests retain their stated scope and create no delivery preparation or workflow.`;

export const agentConfiguration: Parameters<BbPluginApi["agents"]["configure"]>[0] = (ctx) => ({
  tools: ctx.origin.pluginId === "workflows" ? ["openspec_loop_phase"] : [],
  skills: ["openspec-loop"],
  ...(!ctx.thread.parentThreadId && !ctx.origin.pluginId && ctx.environment?.path
    ? { instructions: parentDeliveryInstructions } : {}),
});

// Background coordinator triggers: a pass at start, every minute, and when a Loop parent or its worker settles.
// The SDK aborts the service and drops the schedule and listener when the plugin reloads.
export function registerBackground(bb: BbPluginApi, api: Pick<ReturnType<typeof loop>, "reconcile" | "involves">) {
  const run = () => api.reconcile().catch(() => {});
  bb.background.service("openspec-loop-reconcile", {
    start(signal) {
      void run();
      return new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    },
  });
  bb.background.schedule("reconcile", "* * * * *", run);
  bb.events.on("experimental_thread.settled", ({ thread }) => {
    if (api.involves(thread.id, thread.parentThreadId, thread.lifecycleOwnerThreadId)) void run();
  });
}

export default function plugin(bb: BbPluginApi) {
  const choices = preferences(bb.storage.kv, bb.sdk);
  bb.rpc.register(preferencesContract, { readSettings: choices.readSettings, savePreferences: choices.savePreferences });
  const api = loop(bb, undefined, choices);
  bb.rpc.register(closeoutContract, { closeout: ({ threadId }) => api.closeout(threadId) },
    { experimental_discoverable: true, experimental_description: "OpenSpec Loop closeout card data, read from saved records." });
  bb.cli.register({ ...registration, run: loopCommand(api) });
  bb.agents.registerTool({
    name: "openspec_loop_phase",
    description: "Check the live Loop assignment, record evidence, or reconcile native archive.",
    parameters: phaseInput,
    async execute(input, ctx) {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await api.phase(ctx.threadId, input)) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: String(error) }] };
      }
    },
  });
  bb.agents.configure(agentConfiguration);
  registerBackground(bb, api);
}
