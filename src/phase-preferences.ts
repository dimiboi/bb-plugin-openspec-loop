import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

import { phases } from "./phases.ts";

const label = z.string().min(1).refine(value => value.trim() === value);
export const workerPreference = z.strictObject({ provider: label, model: label, reasoningLevel: label });
export const phasePreferences = z.record(z.enum(phases), workerPreference);
const overrides = z.partialRecord(z.enum(phases), workerPreference);
export type WorkerPreference = z.infer<typeof workerPreference>;
export type PhasePreferences = z.infer<typeof phasePreferences>;

const prefix = "phase-worker:";
export function preferences(kv: BbPluginApi["storage"]["kv"]) {
  return {
    async readPreferences() {
      const entries = await Promise.all(phases.map(async phase => {
        const value = await kv.get(prefix + phase);
        if (value === undefined) return [];
        const parsed = workerPreference.safeParse(value);
        if (!parsed.success)
          throw new Error(`Invalid saved OpenSpec Loop choice for ${phase}. Replace or clear that phase in Settings → Plugins → OpenSpec Loop.`);
        return [[phase, parsed.data] as const];
      }));
      return overrides.parse(Object.fromEntries(entries.flat()));
    },
    async savePreference(input: z.input<typeof saveInput>) {
      const { phase, selection } = saveInput.parse(input);
      if (selection === null) await kv.delete(prefix + phase);
      else await kv.set(prefix + phase, selection);
      return selection;
    },
  };
}

const saveInput = z.strictObject({ phase: z.enum(phases), selection: workerPreference.nullable() });
export const preferencesContract = defineRpcContract({
  readPreferences: { input: z.null(), output: overrides },
  savePreference: { input: saveInput, output: workerPreference.nullable() },
});
