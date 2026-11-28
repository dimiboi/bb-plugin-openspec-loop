import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Phase } from "./runs.ts";

export const phaseSkills = {
  propose: "openspec-propose",
  review: null,
  revise: "openspec-update-change",
  apply: "openspec-apply-change",
  verify: "openspec-verify-change",
  sync: "openspec-sync-specs",
  archive: "openspec-archive-change",
} as const satisfies Record<Phase, string | null>;

export type PhaseSkill = Exclude<typeof phaseSkills[Phase], null>;
export type SkillOrigin = "builtin" | "project" | "user";
export interface SkillSelection {
  name: PhaseSkill;
  origin: SkillOrigin;
  argumentHint: string | null;
}

export async function skillCatalog(bb: BbPluginApi, projectId: string, environmentId: string, provider: string) {
  const { commands } = await bb.sdk.projects.commands({ projectId, environmentId, provider });
  return commands.filter(({ source }) => source === "skill");
}
