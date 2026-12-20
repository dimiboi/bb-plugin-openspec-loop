import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Preparation, Record } from "./handoffs.ts";
import { recoveryLines, recoverySummary } from "./recovery-summary.ts";

export const reasons = [
  "decision", "archive-settling", "inspection", "archive-hold",
  "submission-unproven", "owner-stopped", "delivery", "preparation",
] as const;
export const row = z.object({
  kind: z.enum(["handoff", "preparation"]),
  id: z.string(),
  change: z.string(),
  reason: z.enum(reasons),
  detail: z.string().optional(),
  // Saved recovery detail under the single reason. Absent when nothing is recovering.
  recovery: z.array(z.string()).optional(),
});
export type CloseoutRow = z.infer<typeof row>;

// The first reason that applies, in the order the spec fixes. Reads saved fields only.
function reason(r: Record): Pick<CloseoutRow, "reason" | "detail"> {
  if (r.decision && !r.decision.answer && !r.decision.automatic) return { reason: "decision", detail: r.decision.question };
  if (r.outcome) return { reason: "archive-settling" };
  if (r.inspection) return { reason: "inspection", detail: r.inspection.differences[0] };
  if (r.intent) return { reason: "archive-hold" };
  if (!r.workflowId) return { reason: "submission-unproven" };
  if (r.ownerStopped) return { reason: "owner-stopped" };
  return { reason: "delivery" };
}

export function closeoutRows(handoffs: Record[], preparations: Preparation[]): CloseoutRow[] {
  return [
    ...handoffs.map(r => {
      const lines = recoveryLines(recoverySummary(r));
      return { kind: "handoff" as const, id: r.id, change: r.request.change, ...reason(r), ...(lines.length && { recovery: lines }) };
    }),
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
