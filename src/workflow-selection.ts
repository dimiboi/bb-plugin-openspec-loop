// Adapted from BB Workflows (BB 0.52.0), reasoning-selection.ts and service.ts.
// See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { workerPreference, type WorkerPreference } from "./phase-preferences.ts";

type Sdk = BbPluginApi["sdk"];
type Catalog = Awaited<ReturnType<Sdk["providers"]["models"]>>;
type Model = Catalog["models"][number];
const inheritedPermission = z.enum(["accept-edits", "auto", "full"]);
export type PermissionMode = NonNullable<Awaited<ReturnType<Sdk["threads"]["defaultExecutionOptions"]>>>["permissionMode"];

export function resolveReasoning(model: Pick<Model, "supportedReasoningEfforts" | "reasoningDiscovery" | "defaultReasoningEffort">,
    requested: string, inherited: boolean): string | null {
  const supported = model.supportedReasoningEfforts;
  if (supported.some(effort => effort.reasoningEffort === requested)) return requested;
  if (inherited) return model.defaultReasoningEffort;
  if (model.reasoningDiscovery === "known" && !supported.length && requested === model.defaultReasoningEffort) return requested;
  return null;
}

export async function selectionCatalog(sdk: Sdk, environmentId: string) {
  const providers = await sdk.providers.list({ environmentId });
  const catalogs = new Map<string, ReturnType<Sdk["providers"]["models"]>>();
  return async function resolve(requested: WorkerPreference, inherited: boolean, permission?: PermissionMode, requireHost = false, phase?: string) {
    const provider = providers.find(p => p.id === requested.provider && p.available);
    if (!provider) throw new Error("provider is unavailable in the pinned environment");
    if (requireHost && provider.placement === "server") throw new Error("provider cannot reuse the pinned environment");
    if (requireHost && !inheritedPermission.safeParse(permission).success)
      throw new Error("BB did not supply a supported inherited permission mode");
    const key = JSON.stringify([requested.provider, requested.model]);
    if (!catalogs.has(key)) catalogs.set(key, sdk.providers.models({ environmentId,
      providerId: requested.provider, selectedModel: requested.model }));
    const catalog = await catalogs.get(key)!;
    if (catalog.modelLoadError) throw new Error("model lookup failed: " + catalog.modelLoadError.code);
    const model = [...catalog.models, ...catalog.selectedOnlyModels]
      .find(candidate => candidate.id === requested.model || candidate.model === requested.model);
    if (!model) throw new Error("model is unavailable in the pinned environment");
    const level = resolveReasoning(model, requested.reasoningLevel, inherited);
    // Inherited defaults also have to be verifiable when sent explicitly to spawn.
    if (level === null || resolveReasoning(model, level, false) === null) {
      if (inherited)
        throw new Error(`BB could not verify the reasoning level for explicit dispatch (${requested.provider}/${model.model}/${level}). Retry when BB can verify it or choose a supported override${phase ? " for " + phase : ""} in OpenSpec Loop settings`);
      throw new Error("reasoning level is unsupported for explicit dispatch");
    }
    if (permission && !provider.capabilities.permissionModes.includes(permission))
      throw new Error(`inherited permission mode "${permission}" is unsupported by this provider`);
    return workerPreference.parse({ provider: requested.provider, model: model.model, reasoningLevel: level });
  };
}
