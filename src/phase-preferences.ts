import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

import { phases, type Phase } from "./phases.ts";

const label = z.string().min(1).refine(value => value.trim() === value);
export const workerPreference = z.strictObject({ provider: label, model: label, reasoningLevel: label });
export const phasePreferences = z.record(z.enum(phases), workerPreference);
export const savedPreference = z.strictObject({ ...workerPreference.shape, serviceTier: label.optional() });
const phase = z.enum(phases);
const rowError = z.strictObject({ error: z.string() });
const row = z.union([savedPreference, rowError]);
const scopeRows = z.partialRecord(phase, row);
const settings = z.strictObject({ all: scopeRows, projects: z.record(z.string(), scopeRows) });
export type WorkerPreference = z.infer<typeof workerPreference>;
export type PhasePreferences = z.infer<typeof phasePreferences>;
export type SavedPreference = z.infer<typeof savedPreference>;
export type PreferenceSettings = z.infer<typeof settings>;

const prefix = "phase-worker:";
const projectPrefix = prefix + "project:";
const key = (projectId: string | null, name: Phase) =>
  projectId === null ? prefix + name : `${projectPrefix}${projectId}:${name}`;

function parseKey(storageKey: string): { projectId: string | null; phase: Phase } | undefined {
  const rest = storageKey.slice(prefix.length);
  const scoped = rest.startsWith("project:");
  const body = scoped ? rest.slice("project:".length) : rest;
  const cut = body.lastIndexOf(":");
  const name = phase.safeParse(scoped ? body.slice(cut + 1) : body);
  if (!name.success || (scoped && cut < 1)) return undefined;
  return { projectId: scoped ? body.slice(0, cut) : null, phase: name.data };
}

const saveInput = z.strictObject({
  projectId: z.string().min(1).nullable(),
  phases: z.array(phase).refine(list => new Set(list).size === list.length && (list.length === 1 || list.length === phases.length),
    "phases must be one phase or all five"),
  selection: savedPreference.nullable(),
});

export function preferences(kv: BbPluginApi["storage"]["kv"], sdk: Pick<BbPluginApi["sdk"], "projects">) {
  async function stored() {
    const keys = (await kv.list(prefix)).filter(name => name.startsWith(prefix));
    return Promise.all(keys.map(async name => ({ name, at: parseKey(name), value: await kv.get(name) })));
  }
  async function readSettings() {
      const result: PreferenceSettings = { all: {}, projects: {} };
      for (const { name, at, value } of await stored()) {
        if (!at) continue;
        const parsed = savedPreference.safeParse(value);
        const entry = parsed.success ? parsed.data
          : { error: `Invalid saved OpenSpec Loop choice for ${at.phase} (${name}). Replace or clear it.` };
        const scope = at.projectId === null ? result.all : (result.projects[at.projectId] ??= {});
        scope[at.phase] = entry;
      }
      return result;
  }
  return {
    readSettings,
    async savePreferences(input: z.input<typeof saveInput>) {
      const { projectId, phases: targets, selection } = saveInput.parse(input);
      if (projectId !== null && !(await sdk.projects.list({ includePersonal: true })).some(project => project.id === projectId))
        throw new Error(`Unknown project ${projectId}`);
      for (const target of targets) {
        if (selection === null) await kv.delete(key(projectId, target));
        else await kv.set(key(projectId, target), selection);
      }
      return selection;
    },
    /** Project record, else All projects record, with the speed tier omitted from Loop worker selection. */
    async resolvedPreferences(projectId: string) {
      const { all, projects } = await readSettings();
      const result: Partial<PhasePreferences> = {};
      for (const name of phases) {
        const project = projects[projectId]?.[name];
        const chosen = project ?? all[name];
        if (!chosen) continue;
        if ("error" in chosen)
          throw new Error(`Invalid saved OpenSpec Loop choice for ${name} (${project ? "this project" : "All projects"}). Replace or clear that phase in Settings → Plugins → OpenSpec Loop.`);
        result[name] = { provider: chosen.provider, model: chosen.model, reasoningLevel: chosen.reasoningLevel };
      }
      return result;
    },
  };
}

export const preferencesContract = defineRpcContract({
  readSettings: { input: z.null(), output: settings },
  savePreferences: { input: saveInput, output: savedPreference.nullable() },
});
