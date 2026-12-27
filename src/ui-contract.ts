// Adapted from BB Workflows (BB 0.52.0), ui-contract.ts. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

export const publicLaunchDiagnostics = {
  held: "A BB worker attachment could not be verified. The attempt stays held.",
  rejected: "The launch was rejected before BB created a worker.",
  reserved: "A launch check blocked dispatch. The owning parent can inspect Loop status.",
} as const;
import { phases } from "./phases.ts";

export const loopPreviewId = "openspec-loop-preview";
export const loopRunTabId = "openspec-loop-run";

const runIdSchema = z.string().regex(/^loop_[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
const threadIdSchema = z.string().min(1).max(128);
const runState = z.enum([
  "reserved", "dispatching", "queued", "attached", "running", "held", "cancelling",
  "completed", "failed", "interrupted", "cancelled", "archived", "deleted", "rejected",
]);

export const runOutcome = z.object({ destination: z.enum(["next", "iterate", "escalate"]) });

const runView = z.object({
  runId: runIdSchema,
  change: z.string(),
  phase: z.enum(phases),
  title: z.string(),
  state: runState,
  active: z.boolean(),
  canStop: z.boolean(),
  workerId: threadIdSchema.nullable(),
  reservedAt: z.number(),
  startedAt: z.number().nullable(),
  finishedAt: z.number().nullable(),
  selection: z.object({ provider: z.string(), model: z.string(), reasoningLevel: z.string() }).strict(),
  diagnostic: z.string().nullable(),
  cancellation: z.enum(["requested", "acknowledged", "uncertain"]).nullable(),
  outcome: runOutcome.shape.destination.nullable(),
  blocker: z.enum(["native-review", "native-archive", "decision", "revision", "permission", "checker-progress"]).nullable(),
  closeout: z.object({ archiveConfirmed: z.boolean(), checkoutReleased: z.boolean() }).strict().nullable(),
}).strict();

const ownerLookup = z.object({ ownerThreadId: threadIdSchema }).strict();
const runParams = z.object({ runId: runIdSchema }).strict();
const runLookup = ownerLookup.extend(runParams.shape);

export const ownerExecutionsTag = (ownerThreadId: string) => "loop-executions:" + ownerThreadId;
export const executionTag = (runId: string) => "loop-execution:" + runId;

export const loopUiRpcContract = defineRpcContract({
  loopActiveRuns: {
    tags: ({ ownerThreadId }) => [ownerExecutionsTag(ownerThreadId)],
    input: ownerLookup,
    output: z.object({ runs: z.array(runView) }).strict(),
  },
  loopRunView: {
    tags: ({ ownerThreadId, runId }) => [ownerExecutionsTag(ownerThreadId), executionTag(runId)],
    input: runLookup,
    output: z.object({ run: runView.nullable() }).strict(),
  },
  loopStopRun: {
    input: runLookup.extend({ workerId: threadIdSchema }),
    output: z.object({ cancellationRecorded: z.boolean() }).strict(),
  },
});

export type LoopRunView = z.infer<typeof runView>;

export function loopPreviewDirective(runId: string) {
  return `::${loopPreviewId}{run="${runId}"}`;
}

export function directiveRunId(attributes: Readonly<Record<string, string>>) {
  const keys = Object.keys(attributes);
  return keys.length === 1 && keys[0] === "run" ? runIdSchema.safeParse(attributes.run).data : undefined;
}

export function panelRunId(params: unknown) {
  return runParams.safeParse(params).data?.runId;
}
