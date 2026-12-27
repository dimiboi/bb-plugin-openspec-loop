export const phases = ["Review", "Revise", "Apply", "Verify", "Archive"] as const;
export type Phase = typeof phases[number];

export const phaseByEntry = { review: "Review", revise: "Revise", apply: "Apply", verify: "Verify", archive: "Archive" } as const;
