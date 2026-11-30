import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { loopCommand, registration } from "./src/cli.ts";
import { loop, phaseInput } from "./src/loop.ts";

export default function plugin(bb: BbPluginApi) {
  const api = loop(bb);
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
  bb.agents.configure((ctx) => ({
    tools: ctx.origin.pluginId === "workflows" ? ["openspec_loop_phase"] : [],
    skills: ["openspec-loop"],
  }));
}
