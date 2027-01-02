import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { currentExecution, governing } from "./execution-projection.ts";
import type { Preparation, Record } from "./handoffs.ts";

export const reasons = [
  "decision", "archive-settling", "inspection", "archive-hold",
  "submission-unproven", "launch-rejected", "owner-stopped", "baseline-adopted", "baseline-awaiting-clearance",
  "delivery", "preparation",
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
  const adoption = hold && r.decisionSources?.[hold.id]?.adoption;
  if (governing(r).some(d => !d.answer) || (r.decision && !r.decision.answer) || (hold && !adoption)) return "decision";
  if (r.outcome) return "archive-settling";
  if (r.inspection) return "inspection";
  if (r.intent) return "archive-hold";
  const attempt = currentExecution(r);
  if (attempt?.completion?.kind === "rejected") return "launch-rejected";
  if (r.quarantine || !r.boundRunId) return "submission-unproven";
  if (r.ownerStopped) return "owner-stopped";
  if (adoption) {
    return attempt?.id === r.boundRunId && !attempt.completion && !attempt.cancellation &&
      r.args.interrupted?.hold?.id === hold?.id && r.submission?.reason === "resume" &&
      r.submission.resumeFingerprint === adoption.fingerprint
      ? "baseline-awaiting-clearance" : "baseline-adopted";
  }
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
