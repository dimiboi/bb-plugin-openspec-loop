// Adapted from BB Workflows (BB 0.52.0), ui-contract.ts. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { reasons } from "./closeout.ts";
import { phases } from "./phases.ts";

export const publicLaunchDiagnostics = {
  held: "A BB worker attachment could not be verified. The attempt stays held.",
  rejected: "The launch was rejected before BB created a worker.",
  reserved: "A launch check blocked dispatch. The owning parent can inspect Loop status.",
} as const;

export const loopPreviewId = "openspec-loop-preview";
export const loopRunTabId = "openspec-loop-run";

const runIdSchema = z.string().regex(/^loop_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const threadIdSchema = z.string().min(1).max(128);
const runState = z.enum([
  "reserved", "dispatching", "queued", "attached", "running", "held", "cancelling",
  "completed", "failed", "interrupted", "cancelled", "archived", "deleted", "rejected",
]);

export const runOutcome = z.object({ destination: z.enum(["next", "iterate", "escalate"]) });

const handoffId = z.string().uuid();
// The four headings that group every attempt. Revise belongs under Review, and a repair under Verify.
export const headings = ["Review", "Apply", "Verify", "Archive"] as const;
export type Heading = typeof headings[number];
const headingSchema = z.enum(headings);

const runView = z.object({
  continuation: z.enum(["explicit", "granted", "suspended", "revoked", "ended"]),
  handoffId,
  callId: z.string(),
  attempt: z.string(),
  heading: headingSchema,
  // The heading of the attempt this one returned from, when it returned to an earlier heading.
  from: headingSchema.nullable(),
  // An independent check entered directly after an accepted correction.
  afterCorrection: z.literal(true).optional(),
  // An accepted result whose heading ran before the current work and so needs a fresh check.
  recheck: z.boolean(),
  // Why an attempt without a verified worker has none, from saved typed facts.
  launch: z.enum(["waiting", "blocked", "rejected", "uncertain"]).nullable(),
  decisionStates: z.array(z.enum(["unanswered", "presented", "interrupted", "received", "answered", "reserved", "delivered"])).optional(),
  runId: runIdSchema,
  change: z.string(),
  phase: z.enum(phases),
  title: z.string(),
  state: runState,
  active: z.boolean(),
  modelLabel: z.string().optional(),
  canStop: z.boolean(),
  workerId: threadIdSchema.nullable(),
  workerDeleted: z.boolean(),
  reservedAt: z.number(),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
  diagnostic: z.string().nullable(),
  cancellation: z.enum(["requested", "acknowledged", "uncertain"]).nullable(),
  clearanceRefused: z.boolean(),
  outcome: runOutcome.shape.destination.nullable(),
  blocker: z.enum(["native-review", "native-archive", "decision", "revision", "permission", "checker-progress"]).nullable(),
  closeout: z.object({ archiveConfirmed: z.boolean(), checkoutReleased: z.boolean() }).strict().nullable(),
}).strict();

const deliveryView = z.object({
  current: runView,
  selected: runView,
  history: z.array(runView).max(20),
  nextCursor: runIdSchema.nullable(),
  incomplete: z.boolean(),
  hold: z.enum(reasons).nullable(),
  decision: z.enum(["waiting", "presented", "interrupted", "received", "answered", "reserved", "delivered", "blocked"]).nullable(),
  decisionId: z.string().uuid().optional(),
  disposition: z.enum(["pending", "inspection", "confirmed-archive", "owner-closed", "owner-resolved", "stale-released"]),
  checkoutReleased: z.boolean(),
  phases: z.array(z.object({
    phase: headingSchema,
    status: z.enum(["planned", "active", "blocked", "stopped", "done", "recheck"]),
    outcome: runOutcome.shape.destination.nullable(),
    // Muted tasks still expected under this heading, in order.
    planned: z.array(z.enum(["Review", "Revise", "Apply", "Repair", "Verify", "Archive"])),
  }).strict()).length(headings.length),
}).strict();
export type LoopDeliveryView = z.infer<typeof deliveryView>;

const ownerLookup = z.object({ ownerThreadId: threadIdSchema }).strict();
const runParams = z.object({ runId: runIdSchema }).strict();
const runLookup = ownerLookup.extend(runParams.shape);

export const ownerExecutionsTag = (ownerThreadId: string) => "loop-executions:" + ownerThreadId;

export const loopUiRpcContract = defineRpcContract({
  loopDeliveryView: {
    tags: ({ ownerThreadId }) => [ownerExecutionsTag(ownerThreadId)],
    input: ownerLookup.extend({ handoffId, runId: runIdSchema.optional(), cursor: runIdSchema.optional() }),
    output: z.object({ delivery: deliveryView.nullable() }).strict(),
  },
  loopStopRun: {
    input: runLookup.extend({ handoffId, workerId: threadIdSchema, target: z.enum(["queued", "running"]) }),
    output: z.object({ cancellationRecorded: z.boolean() }).strict(),
  },
});

export type LoopRunView = z.infer<typeof runView>;

export function loopPreviewDirective(id: string) {
  return `::${loopPreviewId}{handoff="${handoffId.parse(id)}"}`;
}

export function directiveHandoffId(attributes: Readonly<Record<string, string>>) {
  return z.object({ handoff: handoffId }).strict().safeParse(attributes).data?.handoff;
}

export function panelHandoffId(params: unknown) {
  return z.object({ handoffId }).strict().safeParse(params).data?.handoffId;
}
