export const phases = ["Propose", "Review", "Revise", "Apply", "Verify", "Archive"] as const;
export type Phase = typeof phases[number];
