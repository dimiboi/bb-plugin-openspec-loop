import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { publicLaunchDiagnostics } from "./ui-contract.ts";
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
  detail: z.string().optional(),
});
export type CloseoutRow = z.infer<typeof row>;

function escalationReason(r: Record): string | undefined {
  if (r.latest?.attempt !== r.args.attempt) return undefined;
  const result = r.latest?.result;
  if (!result || typeof result !== "object" || Array.isArray(result)) return undefined;
  const value = result as { destination?: unknown; reason?: unknown };
  return value.destination === "escalate" && typeof value.reason === "string" ? value.reason : undefined;
}

// The first reason that applies, in the order the spec fixes. Reads saved fields only.
function reason(r: Record): Pick<CloseoutRow, "reason" | "detail"> {
  if (r.decision && !r.decision.answer) return { reason: "decision", detail: r.decision.question };
  if (r.outcome) return { reason: "archive-settling" };
  if (r.inspection) return { reason: "inspection", detail: r.inspection.differences[0] };
  if (r.intent) return { reason: "archive-hold" };
  const execution = r.executions?.find(attempt => attempt.attempt === r.args.attempt);
  if (execution?.completion?.kind === "rejected") {
    return { reason: "launch-rejected", detail: publicLaunchDiagnostics.rejected };
  }
  const launchDetail = execution?.launchHeld ? publicLaunchDiagnostics.held
    : execution?.diagnostic ? publicLaunchDiagnostics.reserved : undefined;
  const savedDetail = r.quarantine ? "Quarantine: " + r.quarantine.reason
    : launchDetail ?? escalationReason(r);
  if (!r.boundRunId) return { reason: "submission-unproven", ...(savedDetail && { detail: savedDetail }) };
  if (r.ownerStopped) return { reason: "owner-stopped", ...(savedDetail && { detail: savedDetail }) };
  return { reason: "delivery", ...(savedDetail && { detail: savedDetail }) };
}

export function closeoutRows(handoffs: Record[], preparations: Preparation[]): CloseoutRow[] {
  return [
    ...handoffs.map(r => ({ kind: "handoff" as const, id: r.id, change: r.request.change, ...reason(r) })),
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
