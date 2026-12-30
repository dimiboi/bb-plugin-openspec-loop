import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Answer, PermissionBlocker, Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { assignmentTitle, phaseAssignment } from "./assignment.ts";
import { currentExecution, decisionState, savedDenial } from "./execution-projection.ts";
import type { WorkerPreference } from "./phase-preferences.ts";
import type { PermissionMode } from "./workflow-selection.ts";

export interface DispatchIdentity {
  requestId: string;
  turnId: string;
  startedAt: number;
  providerSession: string;
}

export type OriginalDispatch =
  { requestId: string; turnId?: never; startedAt?: never; providerSession?: never } | DispatchIdentity;

export interface DispatchFacts extends Partial<DispatchIdentity> {
  original?: boolean;
  requested?: number;
  started?: number;
  accepted?: number;
  completed?: number;
  rejected?: number;
  identifiedStart?: true;
  identifiedAcceptance?: true;
  identifiedCompletion?: true;
}

export type DispatchObservation = { kind: "observed"; facts: DispatchFacts } | { kind: "conflict" };

// Missing facts add nothing. Event positions identify the same witness across reads.
export function mergeDispatch(saved: DispatchObservation | undefined, observed: DispatchObservation | undefined): DispatchObservation | undefined {
  if (!saved || !observed) return observed ?? saved;
  if (saved.kind === "conflict" || observed.kind === "conflict") return { kind: "conflict" };
  const facts = { ...saved.facts };
  for (const key of Object.keys(observed.facts) as (keyof DispatchFacts)[]) {
    const value = observed.facts[key];
    if (value === undefined) continue;
    if (facts[key] !== undefined && facts[key] !== value) return { kind: "conflict" };
    Object.assign(facts, { [key]: value });
  }
  const { requested, started, accepted, completed, rejected } = facts;
  const ordered = [requested, started, accepted, completed].filter(value => value !== undefined);
  if (ordered.some((seq, i) => i > 0 && seq <= ordered[i - 1]) ||
      (rejected !== undefined && (ordered.length > Number(requested !== undefined) ||
        (requested !== undefined && rejected <= requested)))) return { kind: "conflict" };
  return { kind: "observed", facts };
}

function liveObservation(observation: DispatchObservation | undefined) {
  return observation?.kind === "observed" && observation.facts.original !== false &&
    observation.facts.completed === undefined && observation.facts.rejected === undefined;
}

export type LiveDispatch = {
  runId: string;
  workerId: string;
  target: { kind: "live"; identity: DispatchIdentity; observation: Extract<DispatchObservation, { kind: "observed" }> };
};
export type InspectedDispatch = LiveDispatch | {
  runId: string;
  workerId: string;
  target: { kind: "queued"; queueId: string };
};

export function confirmsOriginal(previous: OriginalDispatch | undefined, observed: OriginalDispatch | undefined) {
  if (!previous) return true;
  if (!observed || previous.requestId !== observed.requestId) return false;
  return previous.turnId === undefined ||
    (previous.turnId === observed.turnId && previous.startedAt === observed.startedAt && previous.providerSession === observed.providerSession);
}

export function recordDispatch(e: PhaseExecution, observation: DispatchObservation | undefined, original?: OriginalDispatch) {
  const merged = mergeDispatch(e.dispatchObservation, observation);
  const confirmed = original && confirmsOriginal(e.dispatch, original) ? original : e.dispatch;
  if (isDeepStrictEqual(e.dispatchObservation, merged) && isDeepStrictEqual(e.dispatch, confirmed)) return false;
  e.dispatchObservation = merged;
  e.dispatch = confirmed;
  return true;
}

export function sameLiveDispatch(before: LiveDispatch, after: LiveDispatch) {
  return before.runId === after.runId && before.workerId === after.workerId &&
    liveObservation(mergeDispatch(before.target.observation, after.target.observation));
}

export function matchesDispatchTarget(e: PhaseExecution, { runId, workerId, target }: InspectedDispatch) {
  if (e.id !== runId || e.attachment?.workerId !== workerId || e.completion || e.workerDeleted || e.workerArchivedAt != null)
    return false;
  return target.kind === "queued" ? target.queueId === e.attachment.queueId && !e.dispatchObservation
    : liveObservation(mergeDispatch(e.dispatchObservation, target.observation));
}

type SendReceipt = { state: "sending" | "sent" | "uncertain" | "unavailable"; at: number; error?: string; messageSequence?: number };

export interface PhaseExecution {
  trigger: "start" | "resume" | "advance" | "delegated";
  continuePhases: boolean;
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
  // The original attribution anchors historical settlement and progress reporting.
  dispatch?: OriginalDispatch;
  dispatchObservation?: DispatchObservation;
  workerArchivedAt?: number;
  // Deletion rules out a live target. Settlement requires independent teardown proof.
  workerDeleted?: true;
  diagnostic?: string;
  // Only the original acknowledgement can confirm a concurrent inspection's binding.
  launchHeld?: true | "inspection";
  completion?: {
    kind: "completed" | "failed" | "interrupted" | "cancelled" | "deleted" | "rejected";
    at: number;
    requestId?: string;
    turnId?: string;
    queueId?: string;
    error?: string;
    providerCause?: string;
  };
  // Once the live refusal clears, keep it only as a diagnostic on its execution.
  beginRefusal?: Handoff["beginRefusal"];
  latePermission?: PermissionBlocker;
  cancellation?: { workerId: string; at: number; source: "external" | "owner" | "abandoned";
    state: "requested" | "acknowledged" | "uncertain"; error?: string; claim?: { token: string; until: number } };
  deletionProof?: { workerId: string; checkedAt: number };
  notice?: SendReceipt | { state: "delegated"; at: number; messageSequence?: never };
  holdNotice?: SendReceipt;
  cleanup?: { state: "archiving" | "archived" | "uncertain"; at: number; error?: string };
}

export function reserveExecution(r: Handoff, phase: Phase, trigger: PhaseExecution["trigger"] = "start"): PhaseExecution {
  const identity = { id: "loop_" + randomUUID(), attempt: r.args.attempt, call: randomUUID(), phase,
    predecessor: r.predecessor, reservedAt: r.reservedAt, selection: r.args.phaseModels[phase], answers: r.args.answers ?? [] };
  return { ...identity, trigger, continuePhases: !!r.request.continuePhases && !r.delegationRevoked,
    title: assignmentTitle(r.args, phase), promptDigest: promptDigest(executionPrompt(r, identity)) };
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

function continuation(r: Handoff): "explicit" | "ended" | "revoked" | "suspended" | "granted" {
  const active = currentExecution(r);
  if (!r.request.continuePhases) return "explicit";
  if (r.closed || r.intent || active?.phase === "Archive") return "ended";
  if (r.delegationRevoked || r.ownerStopped || active?.cancellation) return "revoked";
  if (!active?.continuePhases || r.quarantine || active.completion || active.launchHeld || active.diagnostic ||
      savedDenial(r, active) || r.decisions?.some(d => !d.reserved)) return "suspended";
  return "granted";
}

export function executionView(r: Handoff, e: PhaseExecution) {
  const current = currentExecution(r)?.id === e.id;
  const attachment = e.attachment;
  const workerId = attachment?.workerId;
  const startedAt = e.dispatch?.startedAt;
  const queueUnproven = !!attachment?.queueId && !e.dispatch;
  const queued = queueUnproven && !e.dispatchObservation;
  const expiredDispatch = current && e.dispatchedAt !== undefined && (r.submission?.leaseUntil ?? Infinity) <= Date.now();
  const held = !workerId && (e.launchHeld || expiredDispatch || (current && (r.closed || r.ownerStopped)));
  const state: ExecutionState = e.completion?.kind ?? (e.workerDeleted ? "deleted" : e.cancellation ? "cancelling" :
    e.workerArchivedAt !== undefined ? "archived" : held ? "held" :
    startedAt !== undefined ? "running" : queued ? "queued" : workerId ? "attached" :
    e.dispatchedAt !== undefined ? "dispatching" : "reserved");
  const active = current && !r.closed && !r.ownerStopped && !r.quarantine && !e.completion && !e.workerDeleted && !e.cancellation;
  const evidenceGap = e.cancellation && queueUnproven && !e.completion ? "queue-cancellation-unproven" : undefined;
  const refusal = current && r.beginRefusal ? r.beginRefusal : e.beginRefusal;
  const beginRefusal = workerId && refusal?.attempt === e.attempt && refusal.phase === e.phase &&
    refusal.call === e.call && refusal.worker === workerId ? refusal : undefined;
  const entries = r.acceptances?.filter(a => workerId && a.run === e.id && a.attempt === e.attempt &&
    a.call === e.call && a.phase === e.phase && a.child === workerId);
  const accepted = entries?.filter(a => !a.superseded);
  const acceptance = accepted?.length === 1 ? accepted[0] : undefined;
  const superseded = entries?.filter(a => a.superseded);
  const { claim, ...cancellation } = e.cancellation ?? {} as NonNullable<PhaseExecution["cancellation"]>;
  return {
    runId: e.id, handoffId: r.id, phase: e.phase, title: e.title, attempt: e.attempt, callId: e.call, predecessor: e.predecessor,
    ownerThreadId: r.owner, change: r.request.change, reservedAt: e.reservedAt, dispatchedAt: e.dispatchedAt,
    current, state, active: active && state !== "held" && state !== "archived",
    canStop: active && r.boundRunId === e.id && (state === "queued" ||
      (state === "running" && e.dispatch?.turnId !== undefined && liveObservation(e.dispatchObservation))),
    workerId, attachedAt: attachment?.at, startedAt, workerArchivedAt: e.workerArchivedAt,
    workerDeleted: e.workerDeleted,
    evidenceGap,
    diagnostic: evidenceGap ? "Awaiting exact BB cancellation or dispatch evidence for the original queued message."
      : e.diagnostic ?? (held && expiredDispatch ? "Exact BB spawn evidence is unavailable. The attempt stays held." : undefined),
    completion: e.completion,
    closeout: current && e.phase === "Archive" ?
      { archiveConfirmed: !!r.outcome, checkoutReleased: r.closed === true } : undefined,
    cancellation: e.cancellation && { ...cancellation, ...(claim && { leaseUntil: claim.until }) },
    continuation: continuation(r), trigger: e.trigger, continuePhases: e.continuePhases, holdNotice: e.holdNotice,
    notice: e.notice, cleanup: e.cleanup, acceptance,
    ...(superseded?.length && { superseded }),
    clearanceRefused: !!beginRefusal, beginRefusal,
    decisionStates: r.decisions?.filter(d => d.run === e.id).map(decisionState),
    blocker: savedDenial(r, e)?.kind ?? acceptance?.blocker?.kind,
    selection: e.selection, permissionMode: e.permissionMode,
  };
}
