export const phaseSkills = {
  Propose: "openspec-propose",
  Revise: "openspec-update-change",
  Apply: "openspec-apply-change",
  Verify: "openspec-verify-change",
} as const;
export type SkillPhase = keyof typeof phaseSkills;
export type Source = { name: string; path: string; skillId?: string; digest: string };
export type Selections = Partial<Record<SkillPhase, Source>>;
