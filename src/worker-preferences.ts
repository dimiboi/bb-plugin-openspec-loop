import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { isDeepStrictEqual } from "node:util";
import { phasePreferences, workerPreference, type PhasePreferences, type WorkerPreference } from "./phase-preferences.ts";
import { phases, type Phase } from "./phases.ts";
import type { History, stockCli } from "./stock.ts";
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
  policy: "start" | "frozen" | "legacy",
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
        if (policy === "legacy")
          throw new Error(`stock BB does not accept the verified historical selection ${selected} explicitly in the pinned environment`);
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
        const reason = policy === "legacy" ? "Stock could not accept the verified historical selection explicitly. " : "";
        errors.push(`${group.join(", ")} (${tuple(selection)}): ${reason}${error}`);
      }
    }
    await parent();
  }
  if (errors.length) throw new Error("OpenSpec Loop worker selection unavailable:\n" + errors.join("\n"));
  return phasePreferences.parse(result);
}

export const historicalPin = { provider: "codex", model: "gpt-6.2-sol", reasoningLevel: "medium" };

// Hashes of the shipped stock source, including prompt-only variations.
const pinnedSources = new Set([
  "acd670b00ecf953ccd05b728480e82d5e383984aed70f2f4584b3fa277a0cfcd",
  "a59ca4fab7a7f8efd986faaf49c2b7601abe1029c3e7d7ab45883f1bc2ebf2c0",
  "7e154c07e8dc289d58e974d8c15cf96d1ba7e69be7d93bd791b7b67881f83e7b",
  "31189c69c7591a6697d7bec551a0bbf1d30f8e0a2833a02d9b7dff6e463068b5",
  "ec4fb2d3b79a61387d4da061e5be9dc9f7a1231b09495fc25af1a59fd9b12ba6",
  "b3ce3eac3439a887a429075c45f9a782b58f337bf39d1ea528fe3aba884798cb",
  "89cf4e3f27f0b4d79b2bfc1ee61c44f88d4ceac54b2a56516e601e0ecad8cc59",
  "d6b047d13f2ea2a506dfee08e13b34719f7e03540b3e7a8d52adefe32fbe2203",
]);
const inheritedSources = new Set([
  "d09d3f7421231bf1c55c069a031acb6710933d98d7369b36050f67993e9ac3dd",
  "5dd15b32f2d792b2381a77168692a823bdd871dd440a79134b5e5fcd83066e3a",
]);

export function recoverWorkerPreference(chain: readonly { history: History }[]) {
  const { run } = chain[0].history;
  if (pinnedSources.has(run.sourceHash)) return historicalPin;
  if (!inheritedSources.has(run.sourceHash))
    throw new Error("Cannot verify the historical worker policy for stock run " + run.id);

  const calls = new Map<string, { call: History["calls"][number]; runIndex: number }>();
  for (const [runIndex, { history }] of chain.entries())
    for (const call of history.calls) calls.set(call.id, { call, runIndex });

  const fail = (why: string): never => { throw new Error(`Cannot verify the historical worker selection for stock run ${run.id}: ${why}`); };
  const read = (call: History["calls"][number]) => {
    const parsed = workerPreference.safeParse({
      provider: call.resolvedProvider, model: call.resolvedModel, reasoningLevel: call.resolvedReasoningLevel,
    });
    if (!parsed.success) return fail("missing resolved stock selection for call " + call.id);
    return parsed.data;
  };
  let selection: WorkerPreference | undefined;
  for (const call of chain[0].history.calls) {
    let source = calls.get(call.id)!;
    while (source.call.replaySource === "resumed-run" || source.call.replayedFromCallId) {
      const ancestor = calls.get(source.call.replayedFromCallId ?? "");
      if (source.call.source !== "cached" || !ancestor || ancestor.runIndex !== source.runIndex + 1 ||
          !inheritedSources.has(chain[ancestor.runIndex].history.run.sourceHash) ||
          ancestor.call.phase !== source.call.phase || !isDeepStrictEqual(read(ancestor.call), read(source.call)))
        return fail("missing or conflicting live source for cached call " + source.call.id);
      source = ancestor;
    }
    const original = source.call;
    if (original.replaySource === "same-run") {
      if (!original.childThreadId || original.replayedFromCallId)
        return fail("missing live evidence for same-run replay " + original.id);
    } else if (original.source !== "live" || original.replaySource) {
      return fail("unrecognized provenance for call " + original.id);
    }
    const current = read(original);
    if (selection && !isDeepStrictEqual(selection, current))
      return fail("conflicting resolved stock selections at call " + original.id);
    selection = current;
  }
  return selection ?? fail("no resolved stock calls for the bound attempt");
}

export function allPhases(selection: WorkerPreference) {
  return phasePreferences.parse(Object.fromEntries(phases.map(phase => [phase, selection])));
}
