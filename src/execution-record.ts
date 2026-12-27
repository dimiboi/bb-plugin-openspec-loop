import { createHash, randomUUID } from "node:crypto";
import type { Answer, Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { phaseAssignment } from "./assignment.ts";
import type { WorkerPreference } from "./phase-preferences.ts";
import type { PermissionMode } from "./workflow-selection.ts";

export interface PhaseExecution {
  id: string;
  attempt: string;
  call: string;
  phase: Phase;
  predecessor: string | null;
  reservedAt: number;
  selection: WorkerPreference;
  promptDigest: string;
  answers: Answer[];
  permissionMode?: PermissionMode;
  dispatchedAt?: number;
  // The direct SDK reply and verified attachment are separate facts.
  acknowledgedWorker?: string;
  attachment?: { workerId: string; at: number; requestId?: string; queueId?: string };
  diagnostic?: string;
  launchHeld?: true;
  completion?: {
    kind: "completed" | "failed" | "interrupted" | "cancelled" | "archived" | "deleted" | "rejected";
    at: number;
    requestId?: string;
    turnId?: string;
    queueId?: string;
    error?: string;
    providerCause?: string;
  };
  cancellation?: { workerId: string; at: number; source: "external" | "owner" | "abandoned";
    state: "requested" | "acknowledged" | "uncertain"; error?: string; claim?: { token: string; until: number } };
  deletionProof?: { workerId: string; checkedAt: number };
  notice?: { state: "sending" | "sent" | "uncertain" | "unavailable"; at: number; error?: string };
  cleanup?: { state: "archiving" | "archived" | "uncertain"; at: number; error?: string };
}

export function reserveExecution(r: Handoff, phase: Phase): PhaseExecution {
  const identity = { id: "loop_" + randomUUID(), attempt: r.args.attempt, call: randomUUID(), phase,
    predecessor: r.predecessor, reservedAt: r.reservedAt, selection: r.args.phaseModels[phase], answers: r.args.answers ?? [] };
  return { ...identity, promptDigest: promptDigest(executionPrompt(r, identity)) };
}

export function promptDigest(prompt: string) {
  return createHash("sha256").update(prompt).digest("hex");
}

export function executionPrompt(r: Handoff, e: Pick<PhaseExecution, "id" | "call" | "phase">) {
  return `[OpenSpec Loop ${e.phase} · run ${e.id} · call ${e.call}]\n\n${phaseAssignment(r.args, e.phase)}`;
}

export function currentExecution(r: Handoff) {
  return r.executions?.find(e => e.attempt === r.args.attempt);
}

export function neverDispatched(e: PhaseExecution) {
  return e.dispatchedAt === undefined && !e.acknowledgedWorker && !e.attachment && !e.launchHeld && !e.cancellation;
}

export function completedWithoutDispatch(e: PhaseExecution) {
  const c = e.completion;
  return neverDispatched(e) && !!c && (c.kind === "rejected" || c.kind === "cancelled") &&
    !c.requestId && !c.turnId && !c.queueId;
}

export function workerMetadata(r: Handoff, e: PhaseExecution) {
  return { loopWorker: 1, handoffId: r.id, attemptId: e.attempt, callId: e.call, runId: e.id, ownerThreadId: r.owner };
}

type ExecutionState = NonNullable<PhaseExecution["completion"]>["kind"] |
  "cancelling" | "held" | "running" | "dispatching" | "reserved";

export function executionView(r: Handoff, e: PhaseExecution) {
  const current = currentExecution(r)?.id === e.id;
  const attachment = e.attachment;
  const workerId = attachment?.workerId;
  const expiredDispatch = current && e.dispatchedAt !== undefined && (r.submission?.leaseUntil ?? Infinity) <= Date.now();
  const held = !workerId && (e.launchHeld || expiredDispatch || (current && (r.closed || r.ownerStopped)));
  const state: ExecutionState = e.completion?.kind ?? (e.cancellation ? "cancelling" : held ? "held" :
    workerId ? "running" : e.dispatchedAt !== undefined ? "dispatching" : "reserved");
  const active = current && !r.closed && !r.ownerStopped && !r.quarantine && !e.completion && !e.cancellation;
  const acceptance = r.acceptances?.filter(a => !a.superseded && a.run === e.id && a.attempt === e.attempt &&
    a.call === e.call && a.phase === e.phase && a.child === workerId).at(-1);
  const { claim, ...cancellation } = e.cancellation ?? {} as NonNullable<PhaseExecution["cancellation"]>;
  return {
    runId: e.id, handoffId: r.id, phase: e.phase, attempt: e.attempt, callId: e.call, predecessor: e.predecessor,
    ownerThreadId: r.owner, change: r.request.change, reservedAt: e.reservedAt, dispatchedAt: e.dispatchedAt,
    current, state, active: active && state !== "held", canStop: active && !!workerId,
    workerId, attachedAt: attachment?.at,
    diagnostic: e.diagnostic ?? (held && expiredDispatch ? "Exact BB spawn evidence is unavailable. The attempt stays held." : undefined),
    completion: e.completion,
    cancellation: e.cancellation && { ...cancellation, ...(claim && { leaseUntil: claim.until }) },
    notice: e.notice, cleanup: e.cleanup, acceptance,
    selection: e.selection, permissionMode: e.permissionMode,
  };
}
