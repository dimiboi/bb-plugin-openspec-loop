// Adapted from BB Workflows (BB 0.52.0), service.ts and server.ts. See LICENSES/BB-WORKFLOWS.txt and NOTICE.
import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { experimental_BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { dispatchEvidence, exactInput, executionEvents, liveDispatch, matchesExecution, recordDenial } from "./execution-evidence.ts";
import { confirmsOriginal, currentExecution, executionPrompt, executionView, matchesDispatchTarget, promptDigest, recordDispatch,
  workerMetadata, type InspectedDispatch, type LiveDispatch, type PhaseExecution } from "./execution-record.ts";
import { bind, type Record as Handoff, type Store } from "./handoffs.ts";
import { selectionCatalog } from "./workflow-selection.ts";
import { mayDispatch, mayTrigger, type Forms } from "./transition-policy.ts";

// The executor returns without writing for every refusing fact of the dispatch list at `submit`.
export const submitForms = { otherwise: "skip" } satisfies Forms<string>;

type Event = Parameters<Parameters<BbPluginApi["events"]["on"]>[1]>[0];
type Settled = Extract<Event, { outcome: "completed" | "failed" | "cancelled" | "archived" | "deleted"; thread: unknown }>;
type Thread = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["get"]>>;
type Lookup = { ownerThreadId: string; runId: string };
type ExternalStop = Lookup & { workerId: string; handoffId: string; target: "queued" | "running" };
const diagnostic = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000);
const missingThread = (error: unknown) => error instanceof experimental_BbHttpError &&
  error.status === 404 && error.code === "thread_not_found";
// Longer than the SDK stop deadline, so concurrent owner and panel calls share one dispatch.
const stopClaimMs = 10_000;
class WorkerIdentityConflict extends Error {}

function markDeleted(e: PhaseExecution, workerId: string) {
  if (e.attachment?.workerId !== workerId || e.workerDeleted) return false;
  e.workerDeleted = true;
  return true;
}

export function phaseExecution(bb: BbPluginApi, records: Store, checks: {
  delegate(runId: string, early: (id: string) => void): Promise<void>;
  launchGate(r: Handoff): Promise<string | undefined>;
  inventory(r: Handoff, e: PhaseExecution, workerId?: string): Promise<void>;
  cleanup(r: Handoff, e: PhaseExecution, thread: Thread): Promise<void>;
}) {
  const { sdk, pluginId } = bb;
  const { threads } = sdk;
  const signal = () => AbortSignal.timeout(5_000);

  function delivery({ ownerThreadId, handoffId }: { ownerThreadId: string; handoffId: string }) {
    const saved = records.find(handoffId);
    return saved?.id === handoffId && saved.owner === ownerThreadId ? saved : null;
  }

  function details({ ownerThreadId, runId }: Lookup) {
    const row = records.execution(runId);
    if (row?.handoff.owner === ownerThreadId) return executionView(row.handoff, row.attempt);
    return null;
  }

  function active(ownerThreadId: string) {
    return records.held(ownerThreadId).handoffs.flatMap(r => {
      const attempt = currentExecution(r);
      if (!attempt) return [];
      const view = executionView(r, attempt);
      return view.active ? [view] : [];
    });
  }

  async function notify(runId: string, key: "notice" | "holdNotice" = "notice") {
    // Claim once before sending. Losing the send reply leaves the terminal fact readable and never resends it.
    const claimed = records.updateExecution(runId, (r, e) => {
      if (e[key] || r.closed || currentExecution(r)?.id !== e.id) return false;
      if (key === "notice" ? !e.completion : e.attachment || e.completion || r.ownerStopped) return false;
      e[key] = { at: Date.now(), state: "sending" };
      return true;
    });
    if (!claimed) return;
    const { handoff: r, attempt: e } = claimed;
    let notice: NonNullable<PhaseExecution["holdNotice"]> = { at: e[key]!.at, state: "sent" };
    try {
      const owner = await threads.get({ threadId: r.owner, signal: signal() });
      const fresh = records.get(r.id);
      if (owner.id !== r.owner || owner.deletedAt != null || owner.archivedAt != null || owner.projectId !== r.projectId ||
          owner.environmentId !== r.environmentId || fresh.closed || currentExecution(fresh)?.id !== runId ||
          (key === "holdNotice" && (fresh.ownerStopped || currentExecution(fresh)?.attachment || currentExecution(fresh)?.completion))) {
        notice.state = "unavailable";
      } else {
        const reply = await threads.send({ threadId: r.owner, mode: "steer-if-active", input: [{ type: "text", mentions: [],
          visibility: "agent-only", text: key === "holdNotice"
            ? `OpenSpec Loop ${e.phase} run ${e.id} has no verified worker. Checkout held. ` +
              `Inspect bb openspec-loop status ${e.id} --json before any recovery. Do not retry dispatch.`
            : `OpenSpec Loop ${e.phase} run ${e.id} ended (${e.completion!.kind}). ` +
            `Inspect the saved attempt with bb openspec-loop status ${e.id} --json. ` +
            `Use bb openspec-loop advance ${e.id} --json for the saved outcome in this parent.` }] });
        if (reply?.delivery === "sent" && reply.messageSequence !== null) notice.messageSequence = reply.messageSequence;
      }
    } catch (error) {
      notice = { ...notice, state: missingThread(error) ? "unavailable" : "uncertain", error: diagnostic(error) };
    }
    records.updateExecution(runId, (_r, attempt) => {
      if (attempt[key]?.state !== "sending") return false;
      attempt[key] = notice;
      return true;
    });
  }

  // Keep the worker lookup separate from environment and metadata failures.
  // A prior deletion can suppress navigation but never replaces a fresh read.
  async function lookupWorker(e: PhaseExecution, workerId: string, signal?: AbortSignal) {
    function deleted() {
      if (e.workerDeleted) return;
      records.updateExecution(e.id, (_r, v) => markDeleted(v, workerId));
    }
    let thread: Thread;
    try { thread = await threads.get({ threadId: workerId, signal }); }
    catch (error) {
      if (missingThread(error)) deleted();
      throw error;
    }
    if (thread.id === workerId && thread.deletedAt != null) deleted();
    return thread;
  }

  async function verifyWorker(r: Handoff, e: PhaseExecution, workerId: string) {
    const [thread, environment, metadata] = await Promise.all([
      lookupWorker(e, workerId, signal()),
      sdk.environments.get({ environmentId: r.environmentId, signal: signal() }),
      threads.getPluginMetadata({ threadId: workerId, signal: signal() }),
    ]);
    if (thread.id !== workerId || thread.originPluginId !== pluginId || thread.originKind !== null ||
        thread.lifecycleOwnerThreadId !== r.owner || thread.projectId !== r.projectId || thread.environmentId !== r.environmentId ||
        thread.visibility !== "hidden" || thread.providerId !== e.selection.provider || thread.deletedAt != null ||
        environment.id !== r.environmentId || environment.projectId !== r.projectId || environment.hostId !== r.hostId ||
        Object.entries(workerMetadata(r, e)).some(([key, value]) => metadata?.[key] !== value))
      throw new WorkerIdentityConflict("BB worker identity conflicts with the exact Loop attempt " + e.id);
    return thread;
  }

  function readDispatch(e: PhaseExecution, workerId: string) {
    return executionEvents(sdk, workerId).then(events => dispatchEvidence(events, pluginId, e));
  }

  function rememberDispatch(runId: string, workerId: string, evidence?: Awaited<ReturnType<typeof readDispatch>>) {
    if (evidence?.observation)
      records.updateExecution(runId, (_r, attempt) => attempt.attachment?.workerId === workerId &&
        recordDispatch(attempt, evidence.observation, evidence.original));
  }

  async function originalQueuedMessage(e: PhaseExecution, workerId: string) {
    const queue = await threads.queue.list({ threadId: workerId, signal: signal() });
    const [item] = queue;
    if (queue.length === 1 && item.threadId === workerId && item.originPluginId === pluginId && item.payload.kind === "inline" &&
        exactInput(item.content, e.promptDigest) && matchesExecution(item, e)) return item;
  }

  async function individualDispatch(r: Handoff, e: PhaseExecution, workerId: string) {
    const thread = await verifyWorker(r, e, workerId);
    const dispatch = await readDispatch(e, workerId);
    const queued = !dispatch.observation ? await originalQueuedMessage(e, workerId) : undefined;
    return { thread, dispatch, queued };
  }

  function quarantineLaunch(r: Handoff, e: PhaseExecution, conflict = false) {
    if (r.closed || currentExecution(r)?.id !== e.id || r.quarantine || !e.dispatchedAt || e.attachment || e.completion ||
        (!conflict && (r.submission?.leaseUntil ?? Infinity) > Date.now())) return false;
    r.quarantine = {
      at: Date.now(), reason: conflict ? "conflicting-identity" : "ambiguous-dispatch",
      missing: [e.diagnostic ?? "Verified acknowledgement for the exact BB worker dispatch"],
      recheck: { command: `bb openspec-loop status ${e.id} --json`, instruction: "Inspect the exact dispatch and its saved evidence." },
    };
    return true;
  }

  async function attach(r: Handoff, e: PhaseExecution, originalAcknowledgement = false) {
    const workerId = e.acknowledgedWorker;
    if (!workerId || e.attachment) return;
    // The durable owner stop fences phase authority before individual attachment.
    const cancellationOnly = r.ownerStopped && !r.closed;
    let evidence: Awaited<ReturnType<typeof individualDispatch>> | undefined;
    try {
      evidence = await individualDispatch(r, e, workerId);
      if (!evidence.dispatch.original && !evidence.queued)
        throw new Error(evidence.dispatch.problem ?? "BB original request or queue evidence is unavailable for worker " + workerId);
      if (!cancellationOnly) await checks.inventory(r, e, workerId);
    } catch (error) {
      records.updateExecution(e.id, (row, v) => {
        if (v.acknowledgedWorker !== workerId || v.completion || (v.attachment && v.attachment.workerId !== workerId)) return false;
        const observed = recordDispatch(v, evidence?.dispatch.observation, evidence?.dispatch.original);
        if (v.attachment) return observed;
        v.launchHeld = true;
        v.diagnostic = diagnostic(error);
        quarantineLaunch(row, v, error instanceof WorkerIdentityConflict);
        return true;
      });
      return;
    }
    const { dispatch, queued } = evidence;
    const queueId = queued?.id;
    let bound = false;
    const attached = records.updateExecution(e.id, (row, v) => {
      if (v.acknowledgedWorker !== workerId || v.completion || (v.attachment && v.attachment.workerId !== workerId)) return false;
      const attributed = dispatch.original ? confirmsOriginal(v.dispatch, dispatch.original) : !v.dispatchObservation;
      const observed = recordDispatch(v, dispatch.observation, dispatch.original);
      if (v.attachment) {
        // Status may have bound this worker and seen more of the same turn.
        // Check the launch read against the merged proof without downgrading it.
        const matches = dispatch.original ? confirmsOriginal(dispatch.original, v.dispatch)
          : attributed && queueId === v.attachment.queueId;
        if (originalAcknowledgement && v.continuePhases && !v.launchHeld && !v.attachment.confirmed && matches &&
            v.dispatchObservation?.kind !== "conflict" &&
            !row.closed && !row.ownerStopped && !row.quarantine && !v.cancellation && !v.workerDeleted &&
            currentExecution(row)?.id === v.id) {
          v.attachment.confirmed = true;
          return true;
        }
        return observed;
      }
      if (!attributed ||
          (cancellationOnly && (!row.ownerStopped || row.closed || currentExecution(row)?.id !== v.id))) return observed;
      // Recovery can bind the original worker, but cannot renew permission
      // for that worker's completion to launch a successor.
      v.attachment = { workerId, at: Date.now(), ...(queueId && { queueId }),
        ...(v.continuePhases && originalAcknowledgement && { confirmed: true as const }) };
      delete v.diagnostic;
      if (!row.closed && currentExecution(row)?.id === v.id) {
        if (row.quarantine) row.quarantine.restored = { at: Date.now(), evidence: "Verified exact BB worker " + workerId };
        if (!row.ownerStopped) bind(row, v.id);
        if (v.trigger === "delegated") {
          const previous = row.executions?.find(p => p.id === v.predecessor);
          if (previous) previous.notice ??= { state: "delegated", at: v.attachment.at };
        }
      }
      bound = true;
      return true;
    });
    if (!attached || !bound) return;
    if (attached.handoff.closed || attached.handoff.ownerStopped) {
      return requestStop(e.id, workerId, attached.handoff.closed ? "abandoned" : "owner");
    }
  }

  async function launch(r: Handoff, e: PhaseExecution, expired: boolean, beforeDispatch?: () => Promise<void>,
    early?: (id: string) => void) {
    if (mayDispatch(r, "submit", submitForms, { attempt: e, expired, now: Date.now() })) return;
    const prompt = executionPrompt(r, e);
    if (promptDigest(prompt) !== e.promptDigest) throw new Error("The reserved Loop phase assignment changed.");
    const blocked = await checks.launchGate(r);
    if (blocked) {
      records.submission(r, v => { currentExecution(v)!.diagnostic = blocked; });
      return;
    }
    let permissionMode: PhaseExecution["permissionMode"];
    try {
      const origin = await threads.defaultExecutionOptions({ threadId: r.owner, signal: signal() });
      if (!origin) throw new Error("BB did not supply the parent's inherited permission mode.");
      if (e.trigger === "delegated" && origin.permissionMode !== r.executions?.find(p => p.id === e.predecessor)?.permissionMode)
        throw new Error("The requested spawn permission mode differs from the delegated predecessor.");
      const resolve = await selectionCatalog(sdk, r.environmentId);
      const selected = await resolve(e.selection, false, origin.permissionMode, true);
      if (!isDeepStrictEqual(selected, e.selection)) throw new Error("The frozen phase selection changed.");
      permissionMode = origin.permissionMode;
    } catch (error) {
      // This invocation is still before spawn, with no possible BB dispatch if it wins the reservation CAS.
      const saved = records.submission(r, v => {
        if (v.ownerStopped || v.submission?.state !== "reserved") return;
        const attempt = currentExecution(v)!;
        attempt.completion = { kind: "rejected", at: Date.now(), error: diagnostic(error) };
        attempt.diagnostic = attempt.completion.error;
      });
      if (currentExecution(saved)?.completion?.kind === "rejected") await notify(e.id);
      return;
    }
    if (beforeDispatch) await beforeDispatch();
    const changed = await checks.launchGate(r);
    if (changed) {
      records.submission(r, v => { currentExecution(v)!.diagnostic = changed; });
      return;
    }
    const dispatching = records.dispatch(r, expired, permissionMode);
    if (!dispatching) return;
    let child;
    try {
      child = await threads.spawn({
        lifecycleOwnerThreadId: r.owner, parentNotifications: "off", pluginMetadata: workerMetadata(r, e),
        projectId: r.projectId, environment: { type: "reuse", environmentId: r.environmentId },
        prompt, title: e.title, visibility: "hidden",
        providerId: e.selection.provider, model: e.selection.model, reasoningLevel: e.selection.reasoningLevel, permissionMode,
      });
    } catch (error) {
      records.updateExecution(e.id, (_r, v) => {
        v.launchHeld = true;
        v.diagnostic = "BB spawn acknowledgement unavailable. This attempt stays held: " + diagnostic(error);
        return true;
      });
      return;
    }
    // Save before the next await. A timeout or crash after this point can be reconciled by a read of this exact child.
    const acknowledged = records.updateExecution(e.id, (row, v) => {
      if (!v.dispatchedAt || v.acknowledgedWorker || v.completion) return false;
      v.acknowledgedWorker = child.id;
      if (!row.closed && currentExecution(row)?.id === v.id) row.submission!.state = "acknowledged";
      return true;
    });
    if (acknowledged) await inspect(e.id, undefined, early ?? continueFrom);
  }

  async function waitForAttachment(r: Handoff, e: PhaseExecution, threadId: string, cancellation?: AbortSignal) {
    // The provider can be in its begin call while the spawn RPC is still returning. Read only until attachment.
    const until = performance.now() + 2_500;
    let row = r;
    while (currentExecution(row)?.id === e.id && !row.closed && !row.ownerStopped && !row.quarantine) {
      const execution = currentExecution(row)!;
      if (execution.attachment || !execution.dispatchedAt || execution.launchHeld || execution.completion ||
          (execution.acknowledgedWorker && execution.acknowledgedWorker !== threadId) || performance.now() >= until) return row;
      await delay(50, undefined, { signal: cancellation });
      row = records.get(r.id);
    }
    return row;
  }

  async function live(r: Handoff, e: PhaseExecution, threadId: string): Promise<LiveDispatch> {
    const [thread, actual] = await Promise.all([
      verifyWorker(r, e, threadId), threads.defaultExecutionOptions({ threadId, signal: signal() }),
    ]);
    if (!matchesExecution(actual, e)) throw new Error("BB worker execution differs from the frozen Loop selection.");
    if (thread.archivedAt != null || !["starting", "active"].includes(thread.status))
      throw new Error("The exact Loop worker has no active turn.");
    const dispatch = await readDispatch(e, threadId);
    rememberDispatch(e.id, threadId, dispatch);
    const target = liveDispatch(dispatch);
    if (!target) throw new Error(dispatch.problem ?? "Wait read-only for the exact accepted BB spawn turn.");
    const proof = { runId: e.id, workerId: threadId, target };
    if (!matchesDispatchTarget(e, proof)) throw new Error("Missing or conflicting BB dispatch evidence for Loop run " + e.id);
    const blocked = await checks.launchGate(r);
    if (blocked) throw new Error(blocked);
    return proof;
  }

  function canRecheckStop(r: Handoff, e: PhaseExecution) {
    const saved = e.cancellation;
    return !!saved && saved.state !== "acknowledged" && (saved.claim?.until ?? 0) <= Date.now() &&
      saved.workerId === e.attachment?.workerId && !e.completion && !r.closed && r.ownerStopped &&
      currentExecution(r)?.id === e.id;
  }

  async function retryEvidence(r: Handoff, e: PhaseExecution) {
    if (!canRecheckStop(r, e)) return;
    const saved = e.cancellation!;
    let proof: LiveDispatch;
    let dispatch: Awaited<ReturnType<typeof readDispatch>> | undefined;
    try {
      const thread = await verifyWorker(r, e, saved.workerId);
      if (thread.archivedAt != null || thread.status !== "active") return;
      dispatch = await readDispatch(e, saved.workerId);
      const target = liveDispatch(dispatch);
      if (!target) return;
      proof = { runId: e.id, workerId: saved.workerId, target };
    } catch {
      return;
    } finally {
      rememberDispatch(e.id, saved.workerId, dispatch);
    }
    const fresh = records.execution(e.id);
    if (fresh && canRecheckStop(fresh.handoff, fresh.attempt) && isDeepStrictEqual(fresh.attempt.cancellation, saved) &&
        matchesDispatchTarget(fresh.attempt, proof))
      return saved;
  }

  function canCancelExternal(r: Handoff, e: PhaseExecution, ownerThreadId: string, workerId: string) {
    return r.owner === ownerThreadId && !r.closed && !r.ownerStopped && !r.quarantine && !e.completion && !e.cancellation &&
      currentExecution(r)?.id === e.id && r.boundRunId === e.id && e.attachment?.workerId === workerId;
  }

  async function cancelExternal(input: ExternalStop) {
    const { ownerThreadId, runId, workerId } = input;
    const row = records.execution(runId);
    if (!row || row.handoff.id !== input.handoffId || !canCancelExternal(row.handoff, row.attempt, ownerThreadId, workerId)) return false;
    return requestStop(runId, workerId, "external", input);
  }

  async function requestStop(runId: string, workerId: string, source: NonNullable<PhaseExecution["cancellation"]>["source"],
      external?: ExternalStop, retry?: PhaseExecution["cancellation"]) {
    const row = records.execution(runId);
    if (!row) return false;
    const attached = row.attempt.attachment;
    if (attached?.workerId !== workerId || row.attempt.completion ||
        !isDeepStrictEqual(row.attempt.cancellation, retry)) return false;
    let proof: InspectedDispatch;
    let inspected: Awaited<ReturnType<typeof readDispatch>> | undefined;
    try {
      const { thread, dispatch, queued } = await individualDispatch(row.handoff, row.attempt, workerId);
      inspected = dispatch;
      if (thread.archivedAt != null) return false;
      if (dispatch.observation) {
        const target = liveDispatch(dispatch);
        if (!target || !["starting", "active"].includes(thread.status)) return false;
        proof = { runId, workerId, target };
      } else {
        if (!attached.queueId || queued?.id !== attached.queueId) return false;
        inspected = await readDispatch(row.attempt, workerId);
        if (inspected.observation) return false;
        proof = { runId, workerId, target: { kind: "queued", queueId: queued.id } };
      }
    } catch {
      return false;
    } finally {
      rememberDispatch(runId, workerId, inspected);
    }
    if (external && (external.target === "queued") !== (proof.target.kind === "queued")) return false;
    const token = randomUUID();
    const claim = records.updateExecution(runId, (r, e) => {
      if (!matchesDispatchTarget(e, proof) || !isDeepStrictEqual(e.cancellation, retry) ||
          (retry && !canRecheckStop(r, e))) return false;
      const current = currentExecution(r)?.id === runId;
      const allowed = source === "external" ? external && r.id === external.handoffId && canCancelExternal(r, e, external.ownerThreadId, workerId)
        : source === "abandoned" ? r.closed : current && r.ownerStopped && !r.closed;
      if (!allowed) return false;
      const at = Date.now();
      if (r.request.continuePhases) r.delegationRevoked = true;
      e.cancellation = { workerId, source: retry?.source ?? source, at, state: "requested",
        claim: { token, until: at + stopClaimMs } };
      return true;
    });
    if (!claim) return false;
    let state: "acknowledged" | "uncertain" = "acknowledged";
    let deleted = false;
    let error: string | undefined;
    try { await threads.stop({ threadId: workerId, signal: signal() }); }
    catch (failure) { deleted = missingThread(failure); state = "uncertain"; error = diagnostic(failure); }
    records.updateExecution(runId, (_r, e) => {
      const newDeletion = deleted && markDeleted(e, workerId);
      if (e.cancellation?.workerId !== workerId || e.cancellation.claim?.token !== token) return newDeletion;
      const { at, source } = e.cancellation;
      e.cancellation = { workerId, at, source, state, ...(error && { error }) };
      return true;
    });
    return true;
  }

  async function cleanup(r: Handoff, e: PhaseExecution, thread: Thread) {
    if (!e.completion?.turnId || e.cleanup || thread.archivedAt != null || thread.deletedAt != null) return;
    // Cleanup is optional and its acknowledgement is never a settlement witness.
    try { await checks.cleanup(r, e, thread); }
    catch (error) { bb.log.warn(`Loop worker ${thread.id} cleanup deferred: ${diagnostic(error)}`); return; }
    const claim = records.updateExecution(e.id, (_r, v) => {
      if (v.attachment?.workerId !== thread.id || !v.completion || v.cleanup) return false;
      v.cleanup = { at: Date.now(), state: "archiving" };
      return true;
    });
    if (!claim) return;
    let state: "archived" | "uncertain" = "archived";
    let deleted = false;
    let error: string | undefined;
    try { await threads.archive({ threadId: thread.id, signal: signal() }); }
    catch (failure) {
      if (missingThread(failure)) deleted = true;
      else { state = "uncertain"; error = diagnostic(failure); }
    }
    records.updateExecution(e.id, (_r, v) => {
      if (v.attachment?.workerId !== thread.id || v.cleanup?.state !== "archiving") return false;
      if (deleted) markDeleted(v, thread.id);
      v.cleanup = { ...v.cleanup, state, ...(error && { error }) };
      return true;
    });
  }

  // Only the writer of a new completion gets a trigger. Drain a successor that
  // finished during spawn after returning from launch, never on a nested callback.
  async function continueFrom(first: string) {
    let pending: string | undefined = first;
    while (pending) {
      const id: string = pending;
      pending = undefined;
      try {
        await checks.delegate(id, next => { pending = next; });
      } catch (error) {
        bb.log.warn(`Loop transition from ${id} requires parent inspection: ${diagnostic(error)}`);
      }
      // A committed successor owns any launch hold. A refusal before reservation
      // still belongs to the completed predecessor.
      await notify(id);
    }
  }

  async function inspect(runId: string, lifecycle?: Settled, freshTrigger?: (id: string) => void | Promise<void>,
      onlyCurrent = false) {
    let row = records.execution(runId);
    if (!row) return;
    if (!row.attempt.attachment && row.attempt.acknowledgedWorker) {
      await attach(row.handoff, row.attempt, !!freshTrigger && !lifecycle);
      row = records.execution(runId);
      if (!row) return;
    }
    const { attempt: e } = row;
    const workerId = e.attachment?.workerId;
    if (!workerId) {
      if (e.completion) await notify(runId);
      else records.updateExecution(runId, quarantineLaunch);
      return;
    }
    let thread: Thread | undefined;
    let completion: PhaseExecution["completion"];
    let dispatch: Awaited<ReturnType<typeof readDispatch>> | undefined;
    try {
      thread = await lookupWorker(e, workerId, signal());
      if (thread.id !== workerId) return;
      const decisionSource = row.handoff.decisions?.some(d => d.run === runId && !d.delivered);
      if (!e.completion || decisionSource)
        dispatch = dispatchEvidence(await executionEvents(sdk, workerId, true), pluginId, e);
      if (!e.completion && dispatch) {
        completion = dispatch.completion;
        if (dispatch.problem) bb.log.warn(`Could not decode Loop run ${runId}: ${dispatch.problem}`);
        if (!dispatch.observation && lifecycle?.outcome === "cancelled" && lifecycle.entry.originPluginId === pluginId &&
            lifecycle.entry.threadId === workerId && lifecycle.entry.id === e.attachment?.queueId && lifecycle.entry.payload.kind === "inline" &&
            exactInput(lifecycle.entry.content, e.promptDigest) && matchesExecution(lifecycle.entry, e))
          completion = { kind: "cancelled", at: Date.now(), queueId: lifecycle.entry.id };
        if (!completion && thread.deletedAt != null)
          completion = { at: Date.now(), kind: "deleted" };
      }
    } catch (error) {
      if (missingThread(error)) completion = { at: Date.now(), kind: "deleted" };
      else {
        bb.log.warn(`Could not inspect Loop run ${runId}: ${diagnostic(error)}`);
      }
    }
    const archivedAt = thread?.archivedAt;
    let first = false;
    records.updateExecution(runId, (_r, v) => {
      if (v.attachment?.workerId !== workerId || (onlyCurrent && (_r.closed || currentExecution(_r)?.id !== v.id))) return false;
      // Prior activity fences live Stop. An exact queue lifecycle witness still has its own settlement check.
      const exactCompletion = completion?.queueId ? !v.dispatch :
        !dispatch?.completion || confirmsOriginal(v.dispatch, dispatch.original);
      const newDispatch = recordDispatch(v, dispatch?.observation, dispatch?.original);
      const newCompletion = !v.completion && exactCompletion && completion;
      const newArchive = !v.completion && archivedAt != null && v.workerArchivedAt !== archivedAt;
      const newDeletion = (thread?.deletedAt != null || completion?.kind === "deleted") && markDeleted(v, workerId);
      if (newCompletion) {
        first = true;
        v.completion = newCompletion;
        // A restart proved at this commit only suspends the grant. Stop, closure and any other interruption revoke it,
        // and later evidence cannot undo that.
        const restarted = newCompletion.kind === "interrupted" && !!newCompletion.restart && !_r.ownerStopped && !_r.closed &&
          !v.cancellation;
        if (_r.request.continuePhases && (newCompletion.kind === "cancelled" ||
            (newCompletion.kind === "interrupted" && !restarted)))
          _r.delegationRevoked = true;
      }
      if (newArchive) v.workerArchivedAt = archivedAt;
      const denied = recordDenial(v, dispatch);
      return !!(newCompletion || newDispatch || newArchive || newDeletion || denied);
    });
    const fresh = records.execution(runId);
    if (!fresh?.attempt.completion) return;
    if (first && freshTrigger && mayTrigger(fresh.handoff, fresh.attempt, archivedAt)) {
      await freshTrigger(runId);
    } else if (first || !fresh.attempt.continuePhases) await notify(runId);
    if (thread) await cleanup(fresh.handoff, fresh.attempt, thread);
  }

  // Both lifecycle hooks can establish deletion before any asynchronous inspection or teardown check.
  function observeWorker(threadId: string, projectId: string, deleted: boolean) {
    const found = records.executionForWorker(threadId);
    if (!found || found.handoff.projectId !== projectId) return;
    if (deleted && !found.attempt.workerDeleted)
      records.updateExecution(found.attempt.id, (r, e) => r.projectId === projectId && markDeleted(e, threadId));
    return found;
  }

  async function settled(event: Settled) {
    if (event.thread.originPluginId !== pluginId) return;
    const found = observeWorker(event.thread.id, event.thread.projectId, event.outcome === "deleted" || event.thread.deletedAt != null);
    if (found) await inspect(found.attempt.id, event, event.outcome === "completed" ? continueFrom : undefined);
  }

  // One bounded pass at plugin load over attached attempts that lack a completion. It reads exact history and notifies
  // the owner like a lost callback would have. Without a trigger it can never launch, release or reconcile Archive.
  async function recover(cancelled?: AbortSignal) {
    const ids = records.open().flatMap(r => {
      const e = currentExecution(r);
      return e?.attachment && !e.completion ? [e.id] : [];
    });
    for (let i = 0; i < ids.length && !cancelled?.aborted; i += 4) {
      for (const result of await Promise.allSettled(ids.slice(i, i + 4).map(id => inspect(id, undefined, undefined, true))))
        if (result.status === "rejected") bb.log.warn(`Loop load recovery skipped a run: ${diagnostic(result.reason)}`);
    }
  }

  return { active, details, launch, live, inspect, settled, recover,
    notifyHold: (id: string) => notify(id, "holdNotice"), waitForAttachment, lookupWorker, verifyWorker,
    delivery, observeWorker,
    cancelExternal,
    retryEvidence,
    async stop(r: Handoff, e: PhaseExecution) {
      if (!e.attachment) return (await attach(r, e)) ?? false;
      const retry = e.cancellation && await retryEvidence(r, e);
      if (e.cancellation && !retry) return false;
      return requestStop(e.id, e.attachment.workerId, "owner", undefined, retry);
    },
  };
}
