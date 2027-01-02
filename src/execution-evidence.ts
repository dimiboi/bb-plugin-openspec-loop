// Adapted from BB Workflows (BB 0.52.0), service.ts. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { PermissionBlocker } from "./handoffs.ts";
import { interruptedCompletion } from "./execution-projection.ts";
import { confirmsOriginal, mergeDispatch, promptDigest, type DispatchFacts, type DispatchIdentity, type DispatchObservation,
  type LiveDispatch, type OriginalDispatch, type PhaseExecution } from "./execution-record.ts";
import { failureCause } from "./worker-settlement.ts";

type Sdk = BbPluginApi["sdk"];
type Event = Awaited<ReturnType<Sdk["threads"]["events"]["list"]>>[number];
type Requested = Extract<Event, { type: "client/turn/requested" }>;
interface DispatchEvidence {
  observation?: DispatchObservation;
  original?: OriginalDispatch;
  completion?: PhaseExecution["completion"];
  problem?: string;
  permission?: NativePermission;
}

export type NativePermission = PermissionBlocker & { denied: boolean; interactionId: string; worker: string; call: string };
export type PermissionWindow = { id: string; turnId: string; startedAt: number; finishedAt?: number; permission?: NativePermission };

export function permissionFromEvents(call: PermissionWindow, worker: string,
  events: Event[]): NativePermission | undefined {
  const interactions = new Map<string, { status: string; denied: boolean }>();
  for (const event of events) {
    if (event.createdAt < call.startedAt || event.createdAt > (call.finishedAt ?? Infinity) ||
        (event.scope.kind === "turn" && event.scope.turnId !== call.turnId)) continue;
    if (event.type === "system/permissionGrant/lifecycle") {
      interactions.set(event.data.interactionId, { status: event.data.status, denied: event.data.resolution?.decision === "deny" });
    } else if (event.type === "system/interaction/lifecycle" && event.data.interaction.payload.kind === "approval") {
      const { id, status, resolution } = event.data.interaction;
      interactions.set(id, { status, denied: !!resolution && "decision" in resolution && resolution.decision === "deny" });
    }
  }
  const states = [...interactions];
  const blocker = states.find(([, state]) => state.denied) ??
    states.find(([, state]) => state.status === "pending" || state.status === "resolving");
  if (!blocker) return;
  const [id, { status, denied }] = blocker;
  return { kind: "permission", denied, interactionId: id, worker, call: call.id,
    evidence: "BB permission " + (denied ? "denied" : status) + " at interaction " + id +
    " in worker " + worker + " for call " + call.id + ". Use the original BB interaction or applicable policy." };
}

// A clean reader may have settled this attempt first. Merge only the denial from the same original turn.
export function recordDenial(e: PhaseExecution, observed?: DispatchEvidence) {
  const { original, completion, permission } = observed ?? {};
  if (!permission?.denied || e.latePermission || permission.call !== e.call ||
      !e.attachment || permission.worker !== e.attachment.workerId || e.acknowledgedWorker !== e.attachment.workerId ||
      !original?.turnId || !confirmsOriginal(e.dispatch, original) || !completion || !e.completion ||
      completion.requestId !== original.requestId || completion.turnId !== original.turnId ||
      e.completion.requestId !== completion.requestId || e.completion.turnId !== completion.turnId ||
      e.completion.kind !== completion.kind || e.completion.at !== completion.at) return false;
  e.latePermission = permission;
  return true;
}

export function liveDispatch({ observation }: DispatchEvidence): LiveDispatch["target"] | undefined {
  if (observation?.kind !== "observed" || observation.facts.completed !== undefined || observation.facts.rejected !== undefined)
    return;
  const identity = turnIdentity(observation.facts);
  if (identity) return { kind: "live", identity, observation };
}
const dispatchTypes = ["client/thread/start", "client/turn/start", "client/turn/requested", "client/turn/rejected",
  "turn/started", "turn/input/accepted", "turn/completed"] as const;
const dispatchAndErrors = [...dispatchTypes, "provider/error", "system/thread/interrupted"] as const;
const restartReasons = ["server-restarted", "host-daemon-restarted"] as const;
const permissionTypes = ["system/permissionGrant/lifecycle", "system/interaction/lifecycle"] as const;

export function executionEvents(sdk: Sdk, threadId: string, permissions = false) {
  return filteredEvents(sdk, threadId, permissions ? [...dispatchAndErrors, ...permissionTypes] : dispatchAndErrors);
}

// The worker can finish during a response. Check its dispatch and permissions without requiring a stable transcript tail.
export async function decisionWorkerEvidence(sdk: Sdk, pluginId: string, e: PhaseExecution) {
  const worker = e.attachment?.workerId;
  if (!worker || !e.dispatch?.turnId) return {};
  const events = await filteredEvents(sdk, worker, [...dispatchTypes, ...permissionTypes, "system/operation"]);
  if (events.some(event => event.type === "system/operation" && event.data.operation === "edit_message"))
    throw new Error("BB dispatch history was rewritten.");
  if (mergeDispatch(e.dispatchObservation, observe(events, pluginId, e))?.kind === "conflict")
    throw new Error("Conflicting BB dispatch evidence for Loop run " + e.id);
  const { turnId, startedAt } = e.dispatch;
  // An interruption on the bound turn blocks a form even when its history cannot prove settlement.
  const interrupted = events.some(event => event.type === "turn/completed" && event.scope.kind === "turn" &&
    event.scope.turnId === turnId && interruptedCompletion(event.data.status));
  const permission = permissionFromEvents({ id: e.call, turnId, startedAt, finishedAt: e.completion?.at }, worker, events);
  return { permission, interrupted };
}

async function filteredEvents(sdk: Sdk, threadId: string, types: readonly [Event["type"], ...Event["type"][]]) {
  const events: Event[] = [];
  const signal = AbortSignal.timeout(5_000);
  let afterSeq = 0;
  for (let page = 0; page < 8; page++) {
    const rows = await sdk.threads.events.list({ threadId, types, order: "asc", limit: 100, afterSeq, signal });
    if (rows.length > 100) throw new Error("Conflicting BB dispatch event page");
    for (const event of rows) {
      if (event.threadId !== threadId || !Number.isSafeInteger(event.seq) || event.seq <= afterSeq)
        throw new Error("Conflicting BB dispatch event at sequence " + event.seq);
      afterSeq = event.seq;
      events.push(event);
    }
    if (rows.length < 100) return events;
  }
  throw new Error("BB dispatch evidence exceeds the inspection window");
}

export function exactInput(input: Requested["data"]["input"], expectedDigest: string) {
  const first = input[0];
  return input.length === 1 && first?.type === "text" && promptDigest(first.text) === expectedDigest;
}

export function matchesExecution(options: { model: string; permissionMode: string; reasoningLevel: string } | null,
    e: PhaseExecution) {
  return !!options && options.model === e.selection.model && options.reasoningLevel === e.selection.reasoningLevel &&
    options.permissionMode === e.permissionMode;
}

function spawnRequest({ data }: Requested, pluginId: string) {
  return data.source === "spawn" && data.target.kind === "thread-start" &&
    data.originPluginId === pluginId && data.retryOfRequestId === undefined && data.retryAttempt === undefined;
}

function originalRequest(event: Requested, pluginId: string, e: PhaseExecution) {
  if (!spawnRequest(event, pluginId)) return false;
  const { input, execution } = event.data;
  const inputProof = input.length ? exactInput(input, e.promptDigest) : undefined;
  const executionProof = execution?.model && execution.reasoningLevel && execution.permissionMode && e.permissionMode
    ? matchesExecution(execution, e) : undefined;
  if (inputProof === false || executionProof === false) return false;
  if (inputProof && executionProof) return true;
}

function eventFacts(event: Event, pluginId: string, e: PhaseExecution): DispatchFacts | undefined {
  const turn = event.scope.kind === "turn" ? { turnId: event.scope.turnId } : {};
  switch (event.type) {
    case "client/thread/start":
    case "client/turn/start":
      return {};
    case "client/turn/requested": {
      const { requestId } = event.data;
      const original = originalRequest(event, pluginId, e);
      return { requested: event.seq, ...(requestId && { requestId, ...(original !== undefined && { original }) }) };
    }
    case "client/turn/rejected": {
      const { requestId } = event.data;
      return { ...turn, rejected: event.seq, ...(requestId && { requestId }) };
    }
    case "turn/started":
    case "turn/input/accepted":
    case "turn/completed": {
      const providerSession = event.data.providerThreadId;
      const identified = !!turn.turnId && !!providerSession;
      const identity = { ...turn, ...(providerSession && { providerSession }) };
      if (event.type === "turn/started")
        return { ...identity, started: event.seq, startedAt: event.createdAt, ...(identified && { identifiedStart: true }) };
      if (event.type === "turn/completed")
        return { ...identity, completed: event.seq, ...(identified && { identifiedCompletion: true }) };
      const requestId = event.data.clientRequestId;
      return { ...identity, accepted: event.seq, ...(requestId && {
        requestId, ...(identified && { identifiedAcceptance: true }),
      }) };
    }
  }
}

function observe(events: Event[], pluginId: string, e: PhaseExecution) {
  let observation: DispatchObservation | undefined;
  for (const event of events) {
    const facts = eventFacts(event, pluginId, e);
    if (facts) observation = mergeDispatch(observation, { kind: "observed", facts });
  }
  return observation;
}

function turnIdentity(facts: DispatchFacts): DispatchIdentity | undefined {
  const { requestId, turnId, startedAt, providerSession } = facts;
  if (facts.original && requestId && turnId && startedAt !== undefined && providerSession &&
      facts.identifiedStart && facts.identifiedAcceptance)
    return { requestId, turnId, startedAt, providerSession };
}

// Historical attribution selects the original request's lifecycle, even in a worker with later dispatches.
function originalEvents(events: Event[], pluginId: string) {
  const roots = events.filter((event): event is Requested => event.type === "client/turn/requested" && spawnRequest(event, pluginId));
  if (roots.length !== 1) return [];
  const [request] = roots;
  const { requestId } = request.data;
  const outcomes = events.filter(event =>
    (event.type === "turn/input/accepted" && event.data.clientRequestId === requestId) ||
    (event.type === "client/turn/rejected" && event.data.requestId === requestId));
  const turnIds = new Set(outcomes.flatMap(event => event.type === "turn/input/accepted" && event.scope.kind === "turn"
    ? [event.scope.turnId] : []));
  return [...outcomes, ...events.filter(event =>
    (event.type === "client/turn/requested" && event.data.requestId === requestId) ||
    ((event.type === "turn/started" || event.type === "turn/completed") && event.scope.kind === "turn" && turnIds.has(event.scope.turnId)))];
}

// A restart owns an interrupted turn only when BB records exactly one restart reason for the thread after that turn's
// completion and before any later dispatch, with no other interruption or dispatch of another request inside the
// original lifecycle. A connection loss is reported with a cause and never counts.
function restartInterruption(events: Event[], requestId: string, turnId: string, requested: number, completed: number) {
  const dispatch = (event: Event) => (dispatchTypes as readonly string[]).includes(event.type) &&
    event.type !== "client/thread/start" && event.type !== "client/turn/start";
  const own = (event: Event) => {
    // A steer can share the original turn while belonging to another request.
    if (event.scope.kind === "turn" && event.scope.turnId !== turnId) return false;
    if (event.type === "client/turn/requested" || event.type === "client/turn/rejected")
      return event.data.requestId === requestId;
    if (event.type === "turn/input/accepted") return event.data.clientRequestId === requestId;
    return event.scope.kind === "turn";
  };
  if (events.some(event => event.seq > requested && event.seq < completed &&
      (event.type === "system/thread/interrupted" || (dispatch(event) && !own(event))))) return;
  const later = events.find(event => event.seq > completed && dispatch(event))?.seq ?? Infinity;
  const marks = events.filter((event): event is Extract<Event, { type: "system/thread/interrupted" }> =>
    event.type === "system/thread/interrupted" && event.seq > completed && event.seq < later);
  const [mark] = marks;
  if (marks.length === 1 && mark.scope.kind === "thread" && !mark.data.cause &&
      (restartReasons as readonly string[]).includes(mark.data.reason))
    return { reason: mark.data.reason as typeof restartReasons[number], seq: mark.seq };
}

export function dispatchEvidence(events: Event[], pluginId: string, e: PhaseExecution): DispatchEvidence {
  const observation = observe(events, pluginId, e);
  const own = observation?.kind === "conflict" ? observe(originalEvents(events, pluginId), pluginId, e) : observation;
  const problem = own?.kind === "conflict" ? "Missing or conflicting BB dispatch evidence for Loop run " + e.id : undefined;
  if (own?.kind !== "observed" || !own.facts.original || !own.facts.requestId) return { observation, problem };
  const { requestId, rejected, completed, identifiedCompletion } = own.facts;
  const original: OriginalDispatch = turnIdentity(own.facts) ?? { requestId };
  const rejection = events.find(event => event.type === "client/turn/rejected" && event.seq === rejected);
  if (rejection?.type === "client/turn/rejected") {
    const completion: PhaseExecution["completion"] = { kind: "failed", requestId, at: rejection.createdAt,
      error: rejection.data.message, ...(rejection.scope.kind === "turn" && { turnId: rejection.scope.turnId }) };
    return { observation, original, completion };
  }
  const end = events.find(event => event.type === "turn/completed" && event.seq === completed);
  if (!original.turnId || !identifiedCompletion || end?.type !== "turn/completed") return { observation, original };
  const { turnId } = original;
  const completion: NonNullable<PhaseExecution["completion"]> = { kind: end.data.status, at: end.createdAt, requestId, turnId };
  if (end.data.status === "interrupted" && own.facts.requested !== undefined) {
    const restart = restartInterruption(events, requestId, turnId, own.facts.requested, end.seq);
    if (restart) completion.restart = restart;
  }
  if (end.data.status === "failed") {
    completion.error = end.data.error?.message ?? "BB worker turn failed.";
    const turn = events.filter(event => event.scope.kind === "turn" && event.scope.turnId === turnId);
    if (turn.filter(event => event.type === "turn/input/accepted").length === 1) {
      const { requested } = own.facts;
      const errors = turn.filter(event => event.type === "provider/error").filter(event =>
        event.data.willRetry !== true && requested !== undefined && event.seq > requested && event.seq <= end.seq);
      const cause = failureCause(errors, end.createdAt, original.providerSession);
      if (cause) completion.providerCause = cause;
    }
  }
  const worker = e.attachment?.workerId;
  const permission = worker && permissionFromEvents(
    { id: e.call, turnId, startedAt: original.startedAt, finishedAt: end.createdAt }, worker, events);
  return { observation, original, completion, ...(permission && { permission }) };
}
