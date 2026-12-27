import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { phasePreferences, type PhasePreferences, type WorkerPreference } from "./phase-preferences.ts";
import { phases, type Phase } from "./phases.ts";
import { selectionCatalog } from "./workflow-selection.ts";

const tuple = ({ provider, model, reasoningLevel }: WorkerPreference) => `${provider}/${model}/${reasoningLevel}`;

export async function resolveWorkerPreferences(
  sdk: BbPluginApi["sdk"],
  owner: string,
  projectId: string,
  environmentId: string,
  applicable: readonly Phase[],
  choices: Partial<PhasePreferences>,
  policy: "start" | "frozen",
) {
  async function parent() {
    const thread = await sdk.threads.get({ threadId: owner });
    if (thread.id !== owner || thread.environmentId !== environmentId || thread.projectId !== projectId || thread.archivedAt != null || thread.deletedAt != null)
      throw new Error("The parent is outside the pinned Loop environment. Return to it and retry.");
    return thread;
  }
  const thread = await parent();
  const origin = await sdk.threads.defaultExecutionOptions({ threadId: owner });
  if (!origin) throw new Error("BB could not read the starting thread's execution options.");
  const inherited = { provider: thread.providerId, model: origin.model, reasoningLevel: origin.reasoningLevel };
  const resolve = await selectionCatalog(sdk, environmentId);
  const result = { ...choices };
  const errors: string[] = [];

  for (const phase of policy === "start" ? phases : applicable) {
    const selection = choices[phase] ?? inherited;
    const inherits = policy === "start" && !choices[phase];
    try {
      const active = applicable.includes(phase);
      const accepted = await resolve(selection, inherits, active ? origin.permissionMode : undefined, active, phase);
      if (policy !== "start" && selection.model !== accepted.model)
        throw new Error("model is unavailable in the pinned environment");
      result[phase] = accepted;
    } catch (error) {
      errors.push(`${phase} (${tuple(selection)}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (errors.length) throw new Error("OpenSpec Loop worker selection unavailable:\n" + errors.join("\n"));
  await parent();
  return phasePreferences.parse(result);
}
