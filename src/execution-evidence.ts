// Adapted from BB Workflows (BB 0.52.0), service.ts. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { preservesDispatch, promptDigest, type DispatchIdentity, type DispatchObservation, type PhaseExecution } from "./execution-record.ts";
import { failureCause, workerLifecycle } from "./worker-settlement.ts";

type Sdk = BbPluginApi["sdk"];
type Event = Awaited<ReturnType<Sdk["threads"]["events"]["list"]>>[number];
type Requested = Extract<Event, { type: "client/turn/requested" }>;
interface DispatchEvidence {
  observed: DispatchObservation;
  live?: DispatchIdentity;
  completion?: PhaseExecution["completion"];
}
const dispatchTypes = ["client/thread/start", "client/turn/start", "client/turn/requested", "client/turn/rejected",
  "turn/started", "turn/input/accepted", "turn/completed"] as const;
const dispatchActivity = new Set<Event["type"]>(dispatchTypes);
const types = [...dispatchTypes, "provider/error"] as const;

export function hasDispatchActivity(events: Event[]) {
  return events.some(event => dispatchActivity.has(event.type));
}

export async function executionEvents(sdk: Sdk, threadId: string) {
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

export function dispatchEvidence(events: Event[], pluginId: string, e: PhaseExecution): DispatchEvidence | undefined {
  const requests = events.filter(event => event.type === "client/turn/requested");
  const roots = requests.filter(({ data }) => data.source === "spawn" && data.target.kind === "thread-start" &&
    data.originPluginId === pluginId && data.retryOfRequestId === undefined && data.retryAttempt === undefined);
  if (!roots.length) {
    if (e.dispatch) throw new Error("BB no longer has the attached spawn request " + e.dispatch.requestId);
    return undefined;
  }
  const [request] = roots;
  const { requestId } = request.data;
  if (roots.length !== 1 || !requestId || requests.filter(row => row.data.requestId === requestId).length !== 1 ||
      !exactInput(request.data.input, e.promptDigest) || !matchesExecution(request.data.execution, e))
    throw new Error("Missing or conflicting BB spawn request for Loop run " + e.id);
  function observe<T extends DispatchObservation>(dispatch: T) {
    if (!preservesDispatch(e.dispatch, dispatch))
      throw new Error("Missing or conflicting BB dispatch evidence for Loop run " + e.id);
    return dispatch;
  }
  const accepts = events.filter(event => event.type === "turn/input/accepted")
    .filter(event => event.data.clientRequestId === requestId);
  const rejections = events.filter(event => event.type === "client/turn/rejected")
    .filter(event => event.data.requestId === requestId);
  if (accepts.length > 1 || rejections.length > 1 || (accepts.length && rejections.length))
    throw new Error("Conflicting BB dispatch outcome for request " + requestId);
  const [rejection] = rejections;
  if (rejection) {
    if (rejection.seq <= request.seq) throw new Error("BB dispatch rejection precedes its request " + requestId);
    const completion: PhaseExecution["completion"] = { kind: "failed", requestId, at: rejection.createdAt,
      error: rejection.data.message, ...(rejection.scope.kind === "turn" && { turnId: rejection.scope.turnId }) };
    return { observed: observe({ requestId }), completion };
  }
  const [acceptance] = accepts;
  if (!acceptance) return { observed: observe({ requestId }) };
  if (acceptance.scope.kind !== "turn" || acceptance.seq <= request.seq)
    throw new Error("Missing or conflicting BB turn for request " + requestId);
  const { turnId } = acceptance.scope;
  const turn = events.filter(event => event.scope.kind === "turn" && event.scope.turnId === turnId);
  const starts = turn.filter(event => event.type === "turn/started");
  const ends = turn.filter(event => event.type === "turn/completed");
  const [start] = starts;
  const [end] = ends;
  if (starts.length !== 1 || ends.length > 1 || start.seq <= request.seq || start.seq >= acceptance.seq ||
      start.data.providerThreadId !== acceptance.data.providerThreadId || (end && (end.seq <= acceptance.seq ||
        end.data.providerThreadId !== acceptance.data.providerThreadId)))
    throw new Error("Conflicting BB turn lifecycle " + turnId + " for request " + requestId);
  const observed: DispatchIdentity = observe({ requestId, turnId, startedAt: start.createdAt });
  if (!end) {
    const onlyDispatch = requests.length === 1 && events.every(event => {
      switch (event.type) {
        case "turn/started": return event === start;
        case "turn/input/accepted": return event === acceptance;
        case "client/turn/rejected":
        case "turn/completed": return false;
        default: return true;
      }
    });
    return { observed, live: onlyDispatch ? observed : undefined };
  }
  const completion: NonNullable<PhaseExecution["completion"]> = { kind: end.data.status, at: end.createdAt, requestId, turnId };
  if (end.data.status === "failed") {
    completion.error = end.data.error?.message ?? "BB worker turn failed.";
    const turnAccepts = turn.filter(event => event.type === "turn/input/accepted");
    if (turnAccepts.length === 1) {
      const evidence = [request, ...turn.filter(event => event !== request && event.seq > request.seq && event.seq <= end.seq)];
      const failed = workerLifecycle(evidence).get(requestId)?.turn;
      if (failed?.outcome) {
        const cause = failureCause(failed, end.createdAt);
        if (cause) completion.providerCause = cause;
      }
    }
  }
  return { observed, completion };
}
