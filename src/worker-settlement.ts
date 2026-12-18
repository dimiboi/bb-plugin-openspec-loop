import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { History } from "./stock.ts";

type Sdk = BbPluginApi["sdk"];
type Event = Awaited<ReturnType<Sdk["threads"]["events"]["list"]>>[number];
type Request = Extract<Event, { type: "client/turn/requested" }>;
type Completion = Extract<Event, { type: "turn/completed" }>;
type Turn = {
  session: string;
  start?: number;
  outcome?: Completion;
  accepted: number;
  runtimeFailed?: boolean;
  errors: Map<string, number>;
  stockErrors: Map<string, number>;
  // Terminal provider errors with their structured metadata, in event order.
  providerErrors: { cause: string; errorInfo?: { category?: unknown; httpStatusCode?: number | null; providerCode?: string | null; retryAfterMs?: unknown } | null; createdAt: number }[];
};
// A started turn with no terminal outcome is still finishing, which differs from conflicting evidence.
export class Settling extends Error {
  detail?: { call?: string; worker?: string };
  constructor(message: string, detail?: { call?: string; worker?: string }) {
    super(message);
    this.name = "Settling";
    this.detail = detail;
  }
}
export function settlingCause(error: unknown): Settling | undefined {
  for (let current = error, depth = 0; current instanceof Error && depth < 8; current = current.cause, depth++)
    if (current instanceof Settling) return current;
}
type Lifecycle = { event: Request; rejected?: number; turn?: Turn };

const lifecycleTypes = [
  "client/turn/requested", "client/turn/rejected", "turn/started", "turn/input/accepted", "turn/completed",
  "provider/error", "system/error", "system/operation", "system/thread/interrupted",
  "item/started", "item/completed", "item/backgroundTask/completed",
] as const;
const lifecycleTypeSet = new Set<Event["type"]>(lifecycleTypes);

export function lifecycleWitnesses(events: Event[], material = false) {
  return events.filter(event => lifecycleTypeSet.has(event.type)).map(event =>
    material ? [event.id, event.seq, event.type, event.createdAt, event.scope, event.data] :
      [event.id, event.seq, event.type]);
}

export async function workerEvents(sdk: Sdk, threadId: string) {
  const pageSize = 100;
  const last = async () => {
    const rows = await sdk.threads.events.list({ threadId, order: "desc", limit: "1" });
    if (rows.length > 1 || rows.some(event => event.threadId !== threadId || event.seq < 1))
      throw new Error("Conflicting stock event tail");
    return rows[0];
  };
  const tail = await last();
  const events: Event[] = [];
  let sparse = false;
  for (let cursor = 0;;) {
    const page = await sdk.threads.events.list({ threadId, afterSeq: String(cursor), limit: String(pageSize), order: "asc" });
    if (page.length > pageSize) throw new Error("Conflicting stock event page after sequence " + cursor);
    for (const event of page) {
      if (event.threadId !== threadId || !Number.isSafeInteger(event.seq) || event.seq <= cursor)
        throw new Error("Conflicting stock event at sequence " + event.seq);
      if (event.seq !== cursor + 1) sparse = true;
      if (event.type === "system/operation" && event.data.operation === "edit_message")
        throw new Error("Stock dispatch history was rewritten at sequence " + event.seq);
      cursor = event.seq;
      events.push(event);
    }
    if (page.length < pageSize) break;
  }
  // Supported BB prunes deltas and snapshots without renumbering surviving rows.
  // Check sparse pages in both directions. Dispatch and settlement still require their own witnesses.
  if (sparse) {
    let index = events.length - 1;
    for (let before = (tail?.seq ?? 0) + 1;;) {
      const page = await sdk.threads.events.list({ threadId, beforeSeq: String(before), limit: String(pageSize), order: "desc" });
      if (page.length > pageSize) throw new Error("Conflicting stock event page before sequence " + before);
      for (const event of page) {
        if (!isDeepStrictEqual(event, events[index--]))
          throw new Error("Sparse stock event history differs between reads at sequence " + event.seq);
        before = event.seq;
      }
      if (page.length < pageSize) break;
    }
    if (index !== -1) throw new Error("Sparse stock event history ended before all events were rechecked");
  }
  if (!isDeepStrictEqual(events.at(-1), tail) || !isDeepStrictEqual(await last(), tail))
    throw new Error("Stock dispatch history changed or stopped before its tail");
  return events;
}

export function workerLifecycle(events: Event[]) {
  const requests = new Map<string, Lifecycle>();
  const turns = new Map<string, Turn>();
  for (const event of events) {
    if (event.type === "client/turn/requested") {
      const id = event.data.requestId;
      if (!id || requests.has(id)) throw new Error("Conflicting dispatch request " + id);
      requests.set(id, { event });
    }
    if (event.type === "client/turn/rejected") {
      const id = event.data.requestId;
      const request = requests.get(id);
      if (!request || request.turn || request.rejected)
        throw new Error("Conflicting rejection for request " + id);
      request.rejected = event.seq;
    }
    if (event.scope.kind !== "turn") continue;
    const turnId = event.scope.turnId;
    const session = "providerThreadId" in event.data ? event.data.providerThreadId : undefined;
    let turn = turns.get(turnId);
    if (!turn) {
      turn = { session: "", accepted: 0, errors: new Map(), stockErrors: new Map(), providerErrors: [] };
      turns.set(turnId, turn);
    }
    if (session) {
      if (turn.session && turn.session !== session) throw new Error("Conflicting provider session for turn " + turnId);
      turn.session = session;
    }
    if (event.type === "turn/started") {
      if (turn.start || turn.outcome) throw new Error("Conflicting start for turn " + turnId);
      turn.start = event.seq;
    }
    if (event.type === "turn/input/accepted") {
      const id = event.data.clientRequestId;
      const request = requests.get(id);
      if (!request || request.turn || request.rejected || !turn.start || turn.outcome)
        throw new Error("Conflicting acceptance for request " + id + " in turn " + turnId);
      const target = request.event.data.target;
      if ("expectedTurnId" in target && target.expectedTurnId && target.expectedTurnId !== turnId)
        throw new Error("Conflicting target for request " + id + " in turn " + turnId);
      request.turn = turn;
      turn.accepted++;
    }
    if (event.type === "turn/completed") {
      if (!turn.start || turn.outcome || !session || !["completed", "failed", "interrupted"].includes(event.data.status))
        throw new Error("Missing start or conflicting terminal outcome for turn " + turnId);
      turn.outcome = event;
    }
    if (event.type === "provider/error" && event.data.willRetry !== true) {
      const cause = event.data.detail || event.data.message;
      if (cause && !turn.errors.has(cause)) turn.errors.set(cause, event.createdAt);
      const { errorInfo } = event.data;
      if (cause) turn.providerErrors.push({ cause, errorInfo, createdAt: event.createdAt });
      const facts = errorInfo && [errorInfo.category,
        errorInfo.httpStatusCode === null ? null : "HTTP " + errorInfo.httpStatusCode, errorInfo.providerCode]
        .filter(fact => fact !== null);
      const stockError = facts ? cause + " (" + facts.join(", ") + ")" : cause;
      if (cause && !turn.stockErrors.has(stockError)) turn.stockErrors.set(stockError, event.createdAt);
    }
    if (event.type === "system/error") {
      if (!turn.stockErrors.has(event.data.message)) turn.stockErrors.set(event.data.message, event.createdAt);
      if (event.data.code === "thread_command_failed") turn.runtimeFailed = true;
    }
  }
  for (const [id, turn] of turns) {
    // Still finishing, whether or not the provider session is recorded yet.
    if (turn.start && !turn.outcome)
      throw new Settling("Missing start, provider session or terminal outcome for turn " + id);
    if (!turn.start || !turn.session || !turn.outcome)
      throw new Error("Missing start, provider session or terminal outcome for turn " + id);
    if (!turn.accepted)
      throw new Error("Missing accepted request for turn " + id);
  }
  for (const [id, request] of requests) {
    if (!request.turn && !request.rejected) throw new Error("Missing acceptance or rejection of request " + id);
  }
  return requests;
}

function isSpawn(event: Request) {
  const data = event.data;
  return data.originPluginId === "workflows" && data.source === "spawn" &&
    data.target.kind === "thread-start" && data.retryOfRequestId === undefined;
}

function correctiveOrdinal(event: Request) {
  if (event.data.originPluginId !== "workflows" || event.data.source !== "tell") return undefined;
  const text = event.data.input.length === 1 && event.data.input[0];
  if (!text || text.type !== "text") return undefined;
  const ordinal = /^Structured result missing or invalid \([\s\S]+\)\. Call bb_workflow_result with one value matching the required schema\. Corrective turn ([12]) of 2\.$/.exec(text.text);
  return ordinal ? Number(ordinal[1]) : undefined;
}

const retryDecision = z.object({
  requestId: z.string().min(1),
  decision: z.object({ kind: z.enum(["decline", "retry"]) }),
}).nullable();

function checkRetryLineage(requests: Map<string, Lifecycle>, through = Infinity) {
  const retried = new Set<string>();
  const tails = new Map<string, { attempt: number; request: Lifecycle }>();
  for (const [id, request] of requests) {
    const { event } = request;
    if (event.seq > through) break;
    const { retryOfRequestId, retryAttempt } = event.data;
    if (retryOfRequestId === undefined && retryAttempt === undefined) {
      tails.set(id, { attempt: 1, request });
      continue;
    }
    const tail = retryOfRequestId && tails.get(retryOfRequestId);
    if (!retryOfRequestId || !tail || retryAttempt !== tail.attempt + 1 ||
        (tail.request.rejected ?? tail.request.turn?.outcome?.seq ?? Infinity) >= event.seq)
      throw new Error("Unresolved retry or restart continuation lineage for request " + id);
    tails.set(retryOfRequestId, { attempt: retryAttempt, request });
    retried.add(tail.request.event.data.requestId);
  }
  return retried;
}

/** The provider-retry decision the proof relied on: the decision result has no event identity. */
export type Decline = { worker: string; requestId: string; kind: "decline" };

const readRetryDecision = (sdk: Sdk, threadId: string) => sdk.plugins.callRpc({
  pluginId: "provider-retry", method: "decision.get", input: { threadId },
  outputSchema: retryDecision, signal: AbortSignal.timeout(5_000),
}).catch(() => null);

/** Reject a recheck whose latest provider-retry decision no longer matches the witness. */
export async function recheckDeclines(sdk: Sdk, declines: Decline[]) {
  for (const { worker, requestId, kind } of declines) {
    const current = await readRetryDecision(sdk, worker);
    if (current?.requestId !== requestId || current.decision.kind !== kind)
      throw new Error("Provider-retry decision changed during the worker recheck for request " + requestId);
  }
}

export async function checkDispatches(sdk: Sdk, threadId: string, events: Event[], archived: boolean) {
  const requests = workerLifecycle(events);
  const spawn = [...requests.values()].filter(request => isSpawn(request.event));
  if (spawn.length !== 1) throw new Error("Missing or conflicting Workflows spawn dispatch for the worker");
  const retried = checkRetryLineage(requests);
  const repairOrdinals = new Set<number>();
  let lastOrdinal = 0;
  for (const [id, { event }] of requests) {
    const { originPluginId, source } = event.data;
    if (originPluginId === "workflows" && source === "tell") {
      const ordinal = correctiveOrdinal(event);
      if (!ordinal || event.seq <= spawn[0].event.seq || ordinal <= lastOrdinal)
        throw new Error("Unresolved Workflows corrective send for request " + id);
      repairOrdinals.add(ordinal);
      lastOrdinal = ordinal;
    }
  }
  const failures = [...requests].filter(([id, request]) => !retried.has(id) &&
    (request.rejected || request.turn?.runtimeFailed || request.turn?.outcome?.data.status === "failed"));
  const declines: Decline[] = [];
  if (failures.length) {
    const diagnostic = await readRetryDecision(sdk, threadId);
    for (const [id] of failures) {
      // The pinned provider-retry handler records a decline without dispatching.
      // A retry decision or an older decision cannot close this request's dispatch path.
      if (diagnostic?.requestId !== id || diagnostic.decision.kind !== "decline")
        throw new Error("Unresolved automatic retry for failed request " + id);
      declines.push({ worker: threadId, requestId: id, kind: "decline" });
    }
  }
  // Restart planning and interruption of active threads and open jobs run
  // synchronously before scheduling. A post-spawn dispatch can hold its
  // completion awaiting a command answer, so restart need not leave an
  // interruption marker. Archival excludes the idle worker from planning and
  // the queue-insert and new-turn transactions recheck that it is writable.
  const possibleContinuation = requests.size > 1 || events.some(event =>
    event.type === "system/thread/interrupted" && event.data.reason === "host-daemon-restarted" ||
    event.type === "item/backgroundTask/completed" && (event.data.item.ownerStopped || event.data.item.taskStatus === "stopped"));
  const outcome = spawn[0].turn?.outcome;
  const acceptance = events.find(event => event.type === "turn/input/accepted" &&
    event.data.clientRequestId === spawn[0].event.data.requestId);
  const singleTurn = requests.size === 1 && acceptance && outcome?.data.status === "completed" &&
    !possibleContinuation ? { acceptedAt: acceptance.createdAt, completedAt: outcome.createdAt } : undefined;
  return { repairOrdinals, singleTurn, declines, restartUnproven: possibleContinuation && !archived };
}

export function checkRepairs(call: History["calls"][number], ordinals: Set<number>,
  singleTurn?: { acceptedAt: number; completedAt: number }) {
  const count = call.repairAttempts;
  // The idle handler can increment only after a completed turn. A result accepted
  // during the sole turn closes the counter before that handler could send.
  if ((count === 1 || count === 2) && ordinals.size === 0 && singleTurn &&
      call.source === "live" && call.status === "succeeded" && call.result != null &&
      typeof call.startedAt === "number" && typeof call.lastActivityAt === "number" &&
      typeof call.finishedAt === "number" && call.startedAt <= singleTurn.acceptedAt &&
      singleTurn.acceptedAt < call.lastActivityAt && call.lastActivityAt <= call.finishedAt &&
      call.finishedAt < singleTurn.completedAt) return;
  // Both pinned Workflows repair paths return before sending beyond ordinal 2.
  const exhaustedWithoutSend = call.status === "failed" && count === 3 && ordinals.has(1) && ordinals.has(2) &&
    /^Structured output failed after 2 corrective (retries|turns): /.test(call.error ?? "");
  if ((!exhaustedWithoutSend && count !== ordinals.size) || [...ordinals].some(ordinal => ordinal > Number(count)))
    throw new Error("Unresolved corrective send coverage for repair count " + count);
}

export function failedCallTurn(events: Event[], call: History["calls"][number]) {
  const requests = workerLifecycle(events);
  const roots = [...requests.values()].filter(request => isSpawn(request.event));
  if (roots.length !== 1 || call.result != null ||
      typeof call.finishedAt !== "number" || typeof call.startedAt !== "number" ||
      typeof call.lastActivityAt !== "number") return undefined;
  if (!call.error ||
      /^(Could not (request structured-output correction|handle worker result)|Structured output failed|Workflow worker was (archived|deleted)|The workflow worker's message was deleted)/.test(call.error))
    return undefined;
  const spawn = roots[0].event;
  const workflowRequests = new Set([spawn.data.requestId]);
  const repairs = new Set<number>();
  for (const { event } of requests.values()) {
    if (event.data.originPluginId !== "workflows" || event.data.source !== "tell") continue;
    const ordinal = correctiveOrdinal(event);
    if (!ordinal || repairs.has(ordinal)) return undefined;
    repairs.add(ordinal);
    workflowRequests.add(event.data.requestId);
  }
  checkRepairs(call, repairs);
  const related = [...requests.values()].filter(({ event }) =>
    workflowRequests.has(event.data.retryOfRequestId ?? event.data.requestId));
  const activity = call.lastActivityAt;
  // With no repairs or result writes, a later call activity timestamp on the
  // same attached worker records the stock reopen of the failed call. Only a
  // uniquely failed request in that terminal call window can supply the cause.
  const reopened = call.repairAttempts === 0 && activity > call.startedAt && related.some(({ turn }) =>
    turn?.outcome?.data.status === "failed" && turn.outcome.createdAt < activity);
  const failures = [...requests.values()].filter(({ turn }) => turn?.outcome?.data.status === "failed" &&
    turn.outcome.createdAt <= call.finishedAt! && (!reopened || turn.outcome.createdAt > activity));
  if (failures.length !== 1) return undefined;
  const candidate = failures[0];
  if (!related.includes(candidate) || (reopened && candidate.event === spawn)) return undefined;
  const { turn } = candidate;
  const outcome = turn?.outcome;
  if (!outcome || !turn || turn.accepted !== 1 || !call.error ||
      (outcome.data.error?.message !== call.error && (turn.stockErrors.get(call.error) ?? Infinity) > call.finishedAt &&
        !(reopened && call.error === "Workflow worker failed while its retry was handed off"))) return undefined;
  checkRetryLineage(requests, outcome.seq);
  return { outcome, errors: turn.errors, providerErrors: turn.providerErrors, finishedAt: call.finishedAt };
}

export function failureCause(events: Event[], call: History["calls"][number]) {
  const failed = failedCallTurn(events, call);
  if (!failed) return undefined;
  const { outcome, errors, finishedAt } = failed;
  const causes = [...errors].filter(([, createdAt]) => createdAt <= finishedAt);
  return causes.length === 1 ? causes[0][0] : outcome.data.error?.message;
}

// Temporary infrastructure signals. ETIMEDOUT and other ambiguous timeouts are deliberately absent.
const transportCodes = ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED"];
// delayMs is the provider's own structured retry delay, when the error carries one.
export type Classification = { kind: "infrastructure"; signal: string; delayMs?: number } | { kind: "other" };
const other: Classification = { kind: "other" };
const refusal = /authentication failed|unauthori[sz]ed|forbidden|permission denied/i;
// Reads only the worker's matched terminal provider error, never tool output or model text.
export function classifyFailure(failed: ReturnType<typeof failedCallTurn>): Classification {
  if (!failed) return other;
  const errors = failed.providerErrors.filter(error => error.createdAt <= failed.finishedAt);
  if (errors.length !== 1) return other;
  const { cause, errorInfo } = errors[0];
  const status = errorInfo?.httpStatusCode ?? null, code = errorInfo?.providerCode ?? null;
  // An explicit authentication or permission refusal overrides incidental transport tokens and structured facts.
  if (status === 401 || status === 403 || /auth|permission/i.test(String(errorInfo?.category ?? "")) || refusal.test(cause)) return other;
  // Structured metadata decides alone; the category never qualifies by itself.
  if (status !== null || code !== null) {
    const delay = typeof errorInfo?.retryAfterMs === "number" && errorInfo.retryAfterMs > 0 ? { delayMs: errorInfo.retryAfterMs } : {};
    if (status === 429) return { kind: "infrastructure", signal: "HTTP 429", ...delay };
    return code && transportCodes.includes(code) && (status === null) ? { kind: "infrastructure", signal: code, ...delay } : other;
  }
  const tokens = transportCodes.filter(token => new RegExp("(?<![A-Za-z0-9_])" + token + "(?![A-Za-z0-9_])").test(cause));
  return tokens.length === 1 ? { kind: "infrastructure", signal: tokens[0] } : other;
}
