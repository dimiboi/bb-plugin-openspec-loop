import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { phasePreferences, workerPreference, type PhasePreferences, type WorkerPreference } from "./phase-preferences.ts";
import { phases, type Phase } from "./phases.ts";
import type { stockCli } from "./stock.ts";
import { workflowSource } from "./workflow.ts";

const tuple = ({ provider, model, reasoningLevel }: WorkerPreference) => `${provider}/${model}/${reasoningLevel}`;

export async function resolveWorkerPreferences(
  sdk: BbPluginApi["sdk"],
  stock: ReturnType<typeof stockCli>,
  owner: string,
  projectId: string,
  environmentId: string,
  applicable: readonly Phase[],
  choices: Partial<PhasePreferences>,
  policy: "start" | "frozen",
) {
  async function parent() {
    const thread = await sdk.threads.get({ threadId: owner });
    if (thread.environmentId !== environmentId || thread.projectId !== projectId)
      throw new Error("The parent is outside the pinned Loop environment. Return to it and retry.");
    return thread;
  }
  const thread = await parent();
  const origin = await sdk.threads.defaultExecutionOptions({ threadId: owner });
  if (!origin) throw new Error("BB could not read the starting thread's execution options.");
  const inherited = { provider: thread.providerId, model: origin.model, reasoningLevel: origin.reasoningLevel };
  const providers = await sdk.providers.list({ environmentId });
  const result = { ...choices };
  const errors: string[] = [];
  const catalogs = new Map<string, ReturnType<typeof sdk.providers.models>>();
  const groups = new Map<string, { selection: WorkerPreference; phases: Phase[] }>();

  for (const phase of policy === "start" ? phases : applicable) {
    const selection = choices[phase] ?? inherited;
    let diagnosticSelection = selection;
    const inherits = policy === "start" && !choices[phase];
    try {
      const provider = providers.find(p => p.id === selection.provider && p.available);
      if (!provider) throw new Error("provider is unavailable in the pinned environment");
      const key = JSON.stringify([selection.provider, selection.model]);
      if (!catalogs.has(key))
        catalogs.set(key, sdk.providers.models({ environmentId, providerId: selection.provider, selectedModel: selection.model }));
      const catalog = await catalogs.get(key)!;
      if (catalog.modelLoadError) throw new Error("model lookup failed: " + catalog.modelLoadError.code);
      const model = [...catalog.models, ...catalog.selectedOnlyModels]
        .find(m => m.id === selection.model || m.model === selection.model);
      if (!model || (policy !== "start" && selection.model !== model.model))
        throw new Error("model is unavailable in the pinned environment");
      const level = selection.reasoningLevel;
      const supported = model.supportedReasoningEfforts.some(e => e.reasoningEffort === level);
      const resolved = inherits && !supported ? model.defaultReasoningEffort : level;
      const explicit = model.supportedReasoningEfforts.some(e => e.reasoningEffort === resolved)
        || (model.reasoningDiscovery === "known" && !model.supportedReasoningEfforts.length && resolved === model.defaultReasoningEffort);
      diagnosticSelection = { ...selection, model: model.model, reasoningLevel: resolved };
      if (!explicit) {
        const selected = tuple(diagnosticSelection);
        if (inherits)
          throw new Error(`BB could not verify the reasoning level for explicit dispatch (${selected}). Retry when BB can verify it or choose a supported override for ${phase} in OpenSpec Loop settings`);
        throw new Error("reasoning level is unsupported for explicit dispatch");
      }
      if (applicable.includes(phase) && !provider.capabilities.permissionModes.includes(origin.permissionMode))
        throw new Error(`inherited permission mode "${origin.permissionMode}" is unsupported by this provider`);
      const accepted = workerPreference.parse(diagnosticSelection);
      result[phase] = accepted;
      const identity = JSON.stringify(accepted);
      const group = groups.get(identity) ?? { selection: accepted, phases: [] };
      group.phases.push(phase);
      groups.set(identity, group);
    } catch (error) {
      errors.push(`${phase} (${tuple(diagnosticSelection)}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!errors.length) {
    await stock.validate(workflowSource);
    for (const { selection, phases: group } of groups.values()) {
      try {
        await stock.validate(`export const meta = { name: "loop-selection-check", description: "Validate a Loop worker preference" };
return await agent("Validation only", ${JSON.stringify(selection)});`);
      } catch (error) {
        errors.push(`${group.join(", ")} (${tuple(selection)}): ${error}`);
      }
    }
    await parent();
  }
  if (errors.length) throw new Error("OpenSpec Loop worker selection unavailable:\n" + errors.join("\n"));
  return phasePreferences.parse(result);
}
