import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

type Sdk = BbPluginApi["sdk"];
type Event = Awaited<ReturnType<Sdk["threads"]["events"]["list"]>>[number];
type Request = Extract<Event, { type: "client/turn/requested" }>;
type Completion = Extract<Event, { type: "turn/completed" }>;
type ItemCompletion = Extract<Event, { type: "item/completed" }>;
type CommandEvent = (ItemCompletion | Extract<Event, { type: "item/started" }>) &
  { data: { item: Extract<ItemCompletion["data"]["item"], { type: "commandExecution" }> } };
type Turn = {
  session: string;
  start?: number;
  outcome?: Completion;
  accepted: number;
  runtimeFailed?: boolean;
  // Terminal provider errors with their structured metadata, in event order.
  providerErrors: { cause: string; errorInfo?: { category?: unknown; httpStatusCode?: number | null; providerCode?: string | null } | null; createdAt: number }[];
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

export function checkDeletedWorkerTerminals(serverDataDir: string, worker: {
  id: string; projectId: string; environmentId: string; hostId: string; reservedAt: number; hasPrePurgeProof(): boolean;
}) {
  // BB's public thread scope rejects deleted threads. Its other public scopes
  // omit all thread-owned sessions, so inspect the server's registry by worker ID.
  const db = new DatabaseSync(join(serverDataDir, "bb.db"), { readOnly: true });
  try {
    db.exec("BEGIN");
    const state = db.prepare(`
      SELECT thread.id, thread.deleted_at AS deleted, thread.storage_deleted_at AS storageDeleted,
             EXISTS(SELECT 1 FROM environments e JOIN hosts h ON h.id=e.host_id
               WHERE e.id=thread.environment_id AND e.id=? AND h.id=? AND h.destroyed_at IS NULL) AS hostMatches,
             thread.project_id AS project
      FROM threads thread WHERE thread.id=?
    `).get(worker.environmentId, worker.hostId, worker.id);
    const pending = db.prepare(`
      SELECT id FROM terminal_sessions WHERE thread_id=? AND (status IS NOT 'exited' OR exit_code IS NULL) LIMIT 1
    `);
    // Both observations use the same snapshot, including the absence of a purged row.
    // A speculative lifecycle close never records a numeric exit code.
    const terminal = pending.get(worker.id);
    if (terminal) throw new Error("Unsettled terminal command " + terminal.id + " in the BB terminal registry");
    if (!state) {
      if (!worker.hasPrePurgeProof()) throw new Error("Missing deleted-worker teardown proof before BB purge");
      return;
    }
    if (state.deleted === null || state.hostMatches !== 1 || state.project !== worker.projectId)
      throw new Error("Cannot verify worker deletion in the BB terminal registry");
    if (typeof state.storageDeleted !== "number" || typeof state.deleted !== "number" || state.storageDeleted < state.deleted)
      throw new Error("BB worker storage teardown is pending");
    // BB prunes exited rows after seven days. Older speculative closes could have disappeared.
    if (Date.now() - worker.reservedAt >= 7 * 24 * 60 * 60_000)
      throw new Error("BB terminal registry retention cannot cover this deleted worker");
  } finally {
    db.close();
  }
}

export function deniedBeforeExecution(events: Event[], end: ItemCompletion) {
  const { item, providerThreadId } = end.data;
  if (end.scope.kind !== "turn" || item.type !== "commandExecution" || item.status !== "interrupted" ||
      item.approvalStatus !== "denied" || item.exitCode !== undefined) return false;
  const { turnId } = end.scope;
  const turn = events.filter(event => event.scope.kind === "turn" && event.scope.turnId === turnId);
  if (turn.some(event => event.type === "item/commandExecution/outputDelta" && event.data.itemId === item.id)) return false;
  const operations = turn.filter((event): event is CommandEvent =>
    (event.type === "item/started" || event.type === "item/completed") &&
    event.data.item.type === "commandExecution" && event.data.item.id === item.id);
  const waiting = operations.filter(event => event.data.item.approvalStatus === "waiting_for_approval");
  // BB can announce the command once before projecting its pending approval.
  // A new start after that projection or any evidence of execution defeats the denial proof.
  if (waiting.length !== 1 || operations.length > 3 || operations.at(-1) !== end) return false;
  const [wait] = waiting;
  if (operations.some(event => event.data.item.aggregatedOutput || event.data.item.durationMs !== undefined ||
      event.data.item.exitCode !== undefined)) return false;
  if (operations.slice(0, -1).some(event => event.type !== "item/started" || event.seq > wait.seq ||
      event.data.providerThreadId !== providerThreadId || event.data.item.status !== "pending" ||
      (event !== wait && event.data.item.approvalStatus !== null))) return false;

  const approvals = turn.filter(event => {
    if (event.type !== "system/interaction/lifecycle") return false;
    const { payload } = event.data.interaction;
    return payload.kind === "approval" && payload.subject.kind === "command" && payload.subject.itemId === item.id;
  });
  const opened = approvals[0], resolved = approvals.at(-1);
  if (!opened || !resolved || opened.type !== "system/interaction/lifecycle" || resolved.type !== "system/interaction/lifecycle")
    return false;
  const origin = opened.data.interaction;
  const denial = resolved.data.interaction;
  const approval = origin.payload;
  if (approval.kind !== "approval" || approval.subject.kind !== "command") return false;
  const { command, cwd } = approval.subject;
  const projected = wait.data.item;
  if (projected.command !== command || item.command !== command || projected.cwd !== (cwd ?? "") || item.cwd !== (cwd ?? ""))
    return false;
  if (origin.origin.kind !== "provider" || !origin.id || origin.status !== "pending" || origin.resolution !== null ||
      denial.status !== "resolved" || !denial.resolution || !("decision" in denial.resolution) || denial.resolution.decision !== "deny" ||
      !(opened.seq < wait.seq && wait.seq < resolved.seq && resolved.seq < end.seq)) return false;
  return approvals.every((event, index) => {
    if (event.type !== "system/interaction/lifecycle") return false;
    const { interaction } = event.data;
    return interaction.id === origin.id && isDeepStrictEqual(interaction.origin, origin.origin) &&
      isDeepStrictEqual(interaction.payload, origin.payload) &&
      (index === 0 || event === resolved || (interaction.status === "resolving" &&
        (interaction.resolution === null || isDeepStrictEqual(interaction.resolution, denial.resolution))));
  });
}

export async function workerEvents(sdk: Sdk, threadId: string) {
  const pageSize = 100;
  const last = async () => {
    const rows = await sdk.threads.events.list({ threadId, order: "desc", limit: "1" });
    if (rows.length > 1 || rows.some(event => event.threadId !== threadId || event.seq < 1))
      throw new Error("Conflicting BB event tail");
    return rows[0];
  };
  const tail = await last();
  const events: Event[] = [];
  let sparse = false;
  for (let cursor = 0;;) {
    const page = await sdk.threads.events.list({ threadId, afterSeq: String(cursor), limit: String(pageSize), order: "asc" });
    if (page.length > pageSize) throw new Error("Conflicting BB event page after sequence " + cursor);
    for (const event of page) {
      if (event.threadId !== threadId || !Number.isSafeInteger(event.seq) || event.seq <= cursor)
        throw new Error("Conflicting BB event at sequence " + event.seq);
      if (event.seq !== cursor + 1) sparse = true;
      if (event.type === "system/operation" && event.data.operation === "edit_message")
        throw new Error("BB dispatch history was rewritten at sequence " + event.seq);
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
      if (page.length > pageSize) throw new Error("Conflicting BB event page before sequence " + before);
      for (const event of page) {
        if (!isDeepStrictEqual(event, events[index--]))
          throw new Error("Sparse BB event history differs between reads at sequence " + event.seq);
        before = event.seq;
      }
      if (page.length < pageSize) break;
    }
    if (index !== -1) throw new Error("Sparse BB event history ended before all events were rechecked");
  }
  if (!isDeepStrictEqual(events.at(-1), tail) || !isDeepStrictEqual(await last(), tail))
    throw new Error("BB dispatch history changed or stopped before its tail");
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
      turn = { session: "", accepted: 0, providerErrors: [] };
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
      if (cause) turn.providerErrors.push({ cause, errorInfo: event.data.errorInfo, createdAt: event.createdAt });
    }
    if (event.type === "system/error") {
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

function isSpawn(event: Request, pluginId: string) {
  const data = event.data;
  return data.originPluginId === pluginId && data.source === "spawn" &&
    data.target.kind === "thread-start" && data.retryOfRequestId === undefined;
}

const retryDecision = z.object({
  requestId: z.string().min(1),
  decision: z.object({ kind: z.enum(["decline", "retry"]) }),
}).nullable();

function checkRetryLineage(requests: Map<string, Lifecycle>) {
  const retried = new Set<string>();
  const tails = new Map<string, { attempt: number; request: Lifecycle }>();
  for (const [id, request] of requests) {
    const { event } = request;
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
type Decline = { worker: string; requestId: string; kind: "decline" };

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

export async function checkDispatches(sdk: Sdk, threadId: string, events: Event[], pluginId: string) {
  const requests = workerLifecycle(events);
  const spawn = [...requests.values()].filter(request => isSpawn(request.event, pluginId));
  if (spawn.length !== 1) throw new Error("Missing or conflicting BB spawn dispatch for the worker");
  const retried = checkRetryLineage(requests);
  for (const [id, { event }] of requests) {
    const { originPluginId, source } = event.data;
    if (originPluginId === pluginId && source === "tell")
      throw new Error("Unresolved additional Loop send for request " + id);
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
  return { declines, possibleContinuation };
}

export function failureCause(turn: Turn, finishedAt: number) {
  const provider = turn.providerErrors.filter(error => error.createdAt <= finishedAt);
  if (provider.length !== 1) return undefined;
  const { cause, errorInfo } = provider[0];
  const facts = errorInfo ? [
    errorInfo.category,
    errorInfo.httpStatusCode == null ? null : "HTTP " + errorInfo.httpStatusCode,
    errorInfo.providerCode,
  ].filter((fact, index, list) => fact != null && list.indexOf(fact) === index) : [];
  return cause + (facts.length ? " (" + facts.join(", ") + ")" : "");
}
