import { createHash, randomUUID } from "node:crypto";
import type { Answer, Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { assignmentTitle, phaseAssignment } from "./assignment.ts";
import { currentExecution, savedLaterPermission } from "./execution-projection.ts";
import type { WorkerPreference } from "./phase-preferences.ts";
import type { PermissionMode } from "./workflow-selection.ts";

export interface DispatchIdentity {
  requestId: string;
  turnId: string;
  startedAt: number;
}

export type DispatchObservation = (
  { requestId: string; turnId?: never; startedAt?: never } | DispatchIdentity
) & { competing?: true };

export type LiveDispatch = {
  runId: string;
  workerId: string;
  target: { kind: "live"; identity: DispatchIdentity };
};
export type InspectedDispatch = LiveDispatch | {
  runId: string;
  workerId: string;
  target: { kind: "queued"; queueId: string };
};

export function preservesDispatch(previous: DispatchObservation | undefined, observed: DispatchObservation | undefined) {
  if (!previous) return true;
  if (!observed || previous.requestId !== observed.requestId) return false;
  return previous.turnId === undefined ||
    (previous.turnId === observed.turnId && previous.startedAt === observed.startedAt);
}

export function mergeDispatch(saved: DispatchObservation | undefined, observed: DispatchObservation | undefined) {
  if (!saved || !observed) return observed ?? saved;
  const extendsSaved = preservesDispatch(saved, observed);
  const progress = extendsSaved ? observed : saved;
  // A shorter observation cannot erase progress or disqualifying activity already recorded.
  return saved.competing || observed.competing || (!extendsSaved && !preservesDispatch(observed, saved))
    ? { ...progress, competing: true as const }
    : progress;
}

export function matchesDispatchTarget(e: PhaseExecution, { runId, workerId, target }: InspectedDispatch) {
  if (e.id !== runId || e.attachment?.workerId !== workerId || e.completion || e.workerArchivedAt != null)
    return false;
  return target.kind === "queued" ? target.queueId === e.attachment.queueId && !e.dispatch
    : !e.dispatch?.competing && preservesDispatch(e.dispatch, target.identity);
}

export interface PhaseExecution {
  id: string;
  attempt: string;
  call: string;
  phase: Phase;
  title: string;
  predecessor: string | null;
  reservedAt: number;
  selection: WorkerPreference;
  promptDigest: string;
  answers: Answer[];
  permissionMode?: PermissionMode;
  dispatchedAt?: number;
  // The direct SDK reply and verified attachment are separate facts.
  acknowledgedWorker?: string;
  attachment?: { workerId: string; at: number; queueId?: string };
  dispatch?: DispatchObservation;
  workerArchivedAt?: number;
  diagnostic?: string;
  launchHeld?: true;
  completion?: {
    kind: "completed" | "failed" | "interrupted" | "cancelled" | "deleted" | "rejected";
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
  return { ...identity, title: assignmentTitle(r.args, phase), promptDigest: promptDigest(executionPrompt(r, identity)) };
}

export function promptDigest(prompt: string) {
  return createHash("sha256").update(prompt).digest("hex");
}

export function executionPrompt(r: Handoff, e: Pick<PhaseExecution, "id" | "call" | "phase">) {
  return `[OpenSpec Loop ${e.phase} · run ${e.id} · call ${e.call}]\n\n${phaseAssignment(r.args, e.phase)}`;
}

export { currentExecution };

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
  "archived" | "cancelling" | "held" | "running" | "attached" | "queued" | "dispatching" | "reserved";

export function executionView(r: Handoff, e: PhaseExecution) {
  const current = currentExecution(r)?.id === e.id;
  const attachment = e.attachment;
  const workerId = attachment?.workerId;
  const startedAt = e.dispatch?.startedAt;
  const queued = !!attachment?.queueId && !e.dispatch;
  const expiredDispatch = current && e.dispatchedAt !== undefined && (r.submission?.leaseUntil ?? Infinity) <= Date.now();
  const held = !workerId && (e.launchHeld || expiredDispatch || (current && (r.closed || r.ownerStopped)));
  const state: ExecutionState = e.completion?.kind ?? (e.cancellation ? "cancelling" :
    e.workerArchivedAt !== undefined ? "archived" : held ? "held" :
    startedAt !== undefined ? "running" : queued ? "queued" : workerId ? "attached" :
    e.dispatchedAt !== undefined ? "dispatching" : "reserved");
  const active = current && !r.closed && !r.ownerStopped && !r.quarantine && !e.completion && !e.cancellation;
  const evidenceGap = e.cancellation && queued && !e.completion ? "queue-cancellation-unproven" : undefined;
  const acceptance = r.acceptances?.filter(a => !a.superseded && a.run === e.id && a.attempt === e.attempt &&
    a.call === e.call && a.phase === e.phase && a.child === workerId).at(-1);
  const { claim, ...cancellation } = e.cancellation ?? {} as NonNullable<PhaseExecution["cancellation"]>;
  return {
    runId: e.id, handoffId: r.id, phase: e.phase, title: e.title, attempt: e.attempt, callId: e.call, predecessor: e.predecessor,
    ownerThreadId: r.owner, change: r.request.change, reservedAt: e.reservedAt, dispatchedAt: e.dispatchedAt,
    current, state, active: active && state !== "held" && state !== "archived",
    canStop: active && r.boundRunId === e.id && !e.dispatch?.competing && (state === "queued" || state === "running"),
    workerId, attachedAt: attachment?.at, startedAt, workerArchivedAt: e.workerArchivedAt,
    evidenceGap,
    diagnostic: evidenceGap ? "Awaiting exact BB cancellation or dispatch evidence for the original queued message."
      : e.diagnostic ?? (held && expiredDispatch ? "Exact BB spawn evidence is unavailable. The attempt stays held." : undefined),
    completion: e.completion,
    closeout: current && e.phase === "Archive" ?
      { archiveConfirmed: !!r.outcome, checkoutReleased: r.closed === true } : undefined,
    cancellation: e.cancellation && { ...cancellation, ...(claim && { leaseUntil: claim.until }) },
    notice: e.notice, cleanup: e.cleanup, acceptance,
    blocker: savedLaterPermission(r, e)?.kind ?? acceptance?.blocker?.kind,
    selection: e.selection, permissionMode: e.permissionMode,
  };
}
