import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { currentExecution } from "./execution-projection.ts";
import type { Preparation, Record } from "./handoffs.ts";

export const reasons = [
  "decision", "archive-settling", "inspection", "archive-hold",
  "submission-unproven", "launch-rejected", "owner-stopped", "delivery", "preparation",
] as const;
export const row = z.object({
  kind: z.enum(["handoff", "preparation"]),
  id: z.string(),
  change: z.string(),
  reason: z.enum(reasons),
}).strict();
export type CloseoutRow = z.infer<typeof row>;

// The first reason that applies, in the order the spec fixes. Reads saved fields only.
function reason(r: Record): CloseoutRow["reason"] {
  const hold = r.interrupted?.hold;
  if ((r.decision && !r.decision.answer) || (hold && !hold.answer)) return "decision";
  if (r.outcome) return "archive-settling";
  if (r.inspection) return "inspection";
  if (r.intent) return "archive-hold";
  if (currentExecution(r)?.completion?.kind === "rejected") return "launch-rejected";
  if (r.quarantine || !r.boundRunId) return "submission-unproven";
  if (r.ownerStopped) return "owner-stopped";
  return "delivery";
}

export function closeoutRows(handoffs: Record[], preparations: Preparation[]): CloseoutRow[] {
  return [
    ...handoffs.map(r => ({ kind: "handoff" as const, id: r.id, change: r.request.change, reason: reason(r) })),
    ...preparations.map(p => ({ kind: "preparation" as const, id: p.id, change: p.request.change, reason: "preparation" as const })),
  ];
}

export const closeoutContract = defineRpcContract({
  closeout: {
    experimental_description: "Open handoffs and active preparations that one parent thread holds, with one hold reason each.",
    input: z.object({ threadId: z.string().min(1) }),
    output: z.object({ rows: z.array(row) }),
    tags: ({ threadId }: { threadId: string }) => ["loop-closeout:" + threadId],
  },
});
