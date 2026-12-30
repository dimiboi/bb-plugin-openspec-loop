import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { closeoutRows } from "./closeout.ts";
import { AncestryConflict, attemptChain, currentExecution, decisionState, deliveryDisposition, governing, pendingRevision } from "./execution-projection.ts";
import type { Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { executionView, type PhaseExecution } from "./execution-record.ts";
import type { phaseExecution } from "./phase-execution.ts";
import { loopUiRpcContract, publicLaunchDiagnostics, runOutcome, type LoopRunView, type LoopDeliveryView } from "./ui-contract.ts";

type ExecutionView = ReturnType<typeof executionView>;

function publicDiagnostic(run: ExecutionView): string | null {
  // SDK and provider errors can contain private inputs. The parent CLI has the exact diagnostics.
  if (run.evidenceGap === "queue-cancellation-unproven") return run.diagnostic ?? null;
  switch (run.state) {
    case "held":
    case "rejected": return publicLaunchDiagnostics[run.state];
    case "failed":
      return run.completion?.providerCause
        ? "BB recorded a provider failure for this worker. The owning parent can inspect the cause in Loop status."
        : "BB recorded a failure for this execution. The owning parent can inspect Loop status.";
    case "reserved":
      return run.diagnostic ? publicLaunchDiagnostics.reserved : null;
    case "archived":
      return "BB archived the worker. Loop is awaiting exact completion evidence.";
    default: return null;
  }
}

function runView(run: ExecutionView): LoopRunView {
  const { runId, change, phase, title, state, active, canStop, reservedAt, selection } = run;
  const { provider, model, reasoningLevel } = selection;
  return {
    handoffId: run.handoffId, callId: run.callId, attempt: run.attempt, clearanceRefused: run.clearanceRefused,
    runId, change, phase, title, state, active, canStop, reservedAt,
    ...(run.decisionStates?.length && { decisionStates: run.decisionStates }),
    workerId: run.workerId ?? null,
    workerDeleted: !!run.workerDeleted,
    startedAt: run.startedAt ?? null,
    finishedAt: run.completion?.at ?? null,
    selection: { provider, model, reasoningLevel },
    diagnostic: publicDiagnostic(run),
    cancellation: run.cancellation?.state ?? null,
    outcome: runOutcome.safeParse(run.acceptance?.result).data?.destination ?? null,
    blocker: run.blocker ?? null,
    closeout: run.closeout ?? null,
  };
}

// Show the conditional path, never a recovery prediction. An accepted finding
// can still be stopped, including when a later permission denial arrives.
function remainingChecks(r: Handoff, head: ExecutionView, outcome: LoopRunView["outcome"]): Phase[] {
  if (r.closed || r.outcome || r.ownerStopped || r.quarantine || head.cancellation) return [];
  const normal: Phase[] = ["Review", "Apply", "Verify", "Archive"];
  const revision = governing(r).find(d => d.origin === "drift") ?? pendingRevision(r);
  if (revision && revision.id !== r.revisedDecision &&
      (head.phase !== "Revise" || r.args.revisionId !== revision.id)) return ["Revise", ...normal];
  if (head.acceptance?.stop || head.blocker === "permission" || outcome === "escalate") return [];
  if (head.completion && !["completed", "failed"].includes(head.completion.kind)) return [];
  if (!head.active && !outcome) return [];
  if (outcome === "iterate") return head.phase === "Review" ? ["Revise", ...normal] : normal.slice(1);
  return normal.slice(normal.indexOf(head.phase) + 1);
}

// Only expose a locator for a saved opening on this exact attempt. This read
// cannot establish whether BB still has the form, or authorize a submission.
function decisionProgress(r: Handoff, current: LoopRunView, hold: LoopDeliveryView["hold"]):
    Pick<LoopDeliveryView, "decision" | "decisionId"> {
  if (hold !== "decision") {
    const latest = r.decisions?.at(-1);
    const state = latest && decisionState(latest);
    return { decision: state === "reserved" || state === "delivered" || state === "answered" ? state
      : r.decision?.answer || r.answers?.length ? "answered" : null };
  }
  const pending = governing(r).filter(d => !d.answer);
  const target = pending.find(d => decisionState(d) === "presented") ?? pending[0];
  if (!target) return { decision: "waiting" };
  if (r.ownerStopped || r.quarantine || r.intent || r.outcome || r.inspection || current.cancellation ||
      current.blocker === "permission" || r.boundRunId !== current.runId || target.handoff !== r.id ||
      target.run !== current.runId || target.attempt !== current.attempt || target.call !== current.callId ||
      target.phase !== current.phase) return { decision: "blocked" };
  const state = decisionState(target);
  if (state === "presented" && target.required === "human") return { decision: state, decisionId: target.id };
  return { decision: state === "unanswered" ? "waiting" : state };
}

// Keep the cost of serialising a page independent of the size of earlier worker results.
export function deliveryView(r: Handoff, runId?: string, cursor?: string): LoopDeliveryView | null {
  const head = currentExecution(r);
  if (!head) return null;
  const attempts = r.executions ?? [];
  const selected = runId === undefined ? head : attempts.find(e => e.id === runId);
  if (!selected) return null;
  let ordered: PhaseExecution[] | undefined;
  try {
    ordered = attemptChain(r, head.id).reverse();
  } catch (error) {
    if (!(error instanceof AncestryConflict)) throw error;
    // Do not infer an order or offer actions on ambiguous records.
    for (const e of [head, selected]) {
      if (attempts.some(other => other !== e &&
          (e.id === other.id || e.call === other.call || e.attempt === other.attempt))) return null;
    }
  }
  const start = cursor === undefined ? 0 : ordered?.findIndex(e => e.id === cursor);
  if (start === undefined || start < 0) return null;
  const latest = executionView(r, head);
  const project = (e: PhaseExecution) => {
    const view = runView(e === head ? latest : executionView(r, e));
    if (!ordered) view.canStop = false;
    return view;
  };
  const current = project(head);
  // Keep the latest accepted outcome per phase in predecessor order, including repairs.
  const completed = (ordered ?? []).flatMap(e => {
    const reference = r.evidence?.[e.phase];
    if (reference?.call !== e.call || reference.attempt !== e.attempt) return [];
    const { acceptance } = executionView(r, e);
    if (!acceptance || (acceptance.acceptanceId ?? e.call) !== (reference.acceptanceId ?? e.call)) return [];
    const outcome = runOutcome.safeParse(acceptance.result);
    return outcome.success ? [{ phase: e.phase, title: e.title, outcome: outcome.data.destination }] : [];
  });
  const hold = r.closed ? null : closeoutRows([r], [])[0].reason;
  return {
    current, selected: selected === head ? current : project(selected),
    history: ordered?.slice(start, start + 20).map(project) ?? [],
    nextCursor: ordered?.[start + 20]?.id ?? null, incomplete: !ordered,
    hold, ...decisionProgress(r, current, hold),
    disposition: deliveryDisposition(r),
    checkoutReleased: !!r.closed, completed, remaining: ordered ? remainingChecks(r, latest, current.outcome) : [],
  };
}

export function registerExecutionUi(rpc: Pick<BbPluginApi["rpc"], "register">,
    execution: Pick<ReturnType<typeof phaseExecution>, "delivery" | "active" | "details" | "cancelExternal">) {
  // Client IDs select a record. The only write here is exact, external worker cancellation.
  rpc.register(loopUiRpcContract, {
    loopActiveRuns: ({ ownerThreadId }) => ({ runs: execution.active(ownerThreadId).map(runView) }),
    loopRunView: input => {
      const run = execution.details(input);
      return { run: run && runView(run) };
    },
    loopDeliveryView: input => {
      const r = execution.delivery(input);
      return { delivery: r && deliveryView(r, input.runId, input.cursor) };
    },
    loopStopRun: async input => ({ cancellationRecorded: await execution.cancelExternal(input) }),
  });
}
