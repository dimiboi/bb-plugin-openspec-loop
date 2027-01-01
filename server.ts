import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { loopCommand, registration } from "./src/cli.ts";
import { decisionInput } from "./src/decision-contract.ts";
import { loop, phaseInput } from "./src/loop.ts";
import { closeoutContract } from "./src/closeout.ts";
import { registerExecutionUi } from "./src/execution-ui.ts";

import { preferences, preferencesContract } from "./src/phase-preferences.ts";

export const parentDeliveryInstructions = `For explicit delivery of an agreed OpenSpec Explore brief (outcome, constraints and acceptance criteria), or an agreed named OpenSpec plan, use OpenSpec Loop. Before writing implementation, canonical specs or planning artifacts, read the installed openspec-loop SKILL.md at its listed skill resource or path. If it is absent from the catalog, find its installed ID with bb skill list --json, then read it with bb skill show <skill-id>. Reading its catalog description alone is insufficient. The explicit delivery instruction authorizes parent planning and ordinary independent Review-first delivery through archive without a repeated human prompt. Follow that skill: prepare the exact named change before planning writes when its plan is missing or incomplete, use native planning instructions, then run bb openspec-loop start <change> --continue-phases --json for that exact change with the pinned options when commissioned for full delivery. Omit --continue-phases for a limited request and stop at its authorized boundary. Handle exceptions and final Archive reconciliation in the owning parent. Leave implementation to the Loop phase workers and preserve unrelated active plans. This activation applies only to explicit OpenSpec delivery. Keep ordinary non-OpenSpec work on its normal route. Discovery, discussion and capture-only requests retain their stated scope and create no delivery preparation or phase execution.`;

export const agentConfiguration = (ctx: Parameters<Parameters<BbPluginApi["agents"]["configure"]>[0]>[0],
    pluginId = "openspec-loop") => ({
  tools: ctx.origin.pluginId === pluginId && ctx.origin.kind === null && ctx.pluginMetadata.loopWorker === 1
    ? ["openspec_loop_phase"] : ctx.environment?.path && ctx.origin.pluginId !== pluginId &&
      ctx.origin.pluginId !== "workflows" ? ["openspec_loop_decision"] : [],
  skills: ["openspec-loop"],
  ...(!ctx.thread.parentThreadId && !ctx.origin.pluginId && ctx.environment?.path
    ? { instructions: parentDeliveryInstructions } : {}),
});

export default function plugin(bb: BbPluginApi) {
  const choices = preferences(bb.storage.kv, bb.sdk);
  bb.rpc.register(preferencesContract, { readSettings: choices.readSettings, savePreferences: choices.savePreferences });
  const api = loop(bb, choices);
  bb.rpc.register(closeoutContract, { closeout: ({ threadId }) => api.closeout(threadId) },
    { experimental_discoverable: true, experimental_description: "OpenSpec Loop closeout card data, read from saved records." });
  registerExecutionUi(bb.rpc, api.execution);
  bb.cli.register({ ...registration, run: loopCommand(api) });
  bb.agents.registerTool({
    name: "openspec_loop_phase",
    description: "Request clearance for the assigned Loop phase, submit its result, or perform the authorized Archive step.",
    parameters: phaseInput,
    async execute(input, ctx) {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await api.phase(ctx.threadId, input, ctx.signal)) }] };
      } catch (error) {
        return { isError: true, content: [{ type: "text", text: String(error) }] };
      }
    },
  });
  bb.agents.registerTool({
    name: "openspec_loop_decision",
    description: "Present an existing human Loop decision in the owning composer. Supply options with consequences, recommended option id and rationale. For clarification supply the current receipt and clarification. To reopen after inspection supply only the target and reopen id. Inspect exact status before interpreting any response.",
    parameters: decisionInput,
    async execute(input, ctx) {
      try {
        return { content: [{ type: "text", text: JSON.stringify(await api.present(input, ctx)) }] };
      } catch {
        return { isError: true, content: [{ type: "text", text: "No confirmed decision receipt. Inspect exact Loop status before acting." }] };
      }
    },
  });
  bb.agents.configure(ctx => agentConfiguration(ctx, bb.pluginId));
  bb.events.on("experimental_thread.settled", api.execution.settled);
  bb.experimental_hooks.on("thread.delete_finalize", api.observeWorkerPurge);
  // Register the live listener first, then inspect once for completions that a restart may have lost.
  const unloaded = new AbortController();
  bb.onDispose(() => unloaded.abort());
  void api.execution.recover(unloaded.signal).catch(error => bb.log.warn("Loop load recovery failed: " + error));
}
