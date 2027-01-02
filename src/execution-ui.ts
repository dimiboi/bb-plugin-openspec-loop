import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { closeoutRows } from "./closeout.ts";
import { AncestryConflict, attemptChain, currentExecution, decisionEligible, decisionState, deliveryDisposition, governing, pendingRevision } from "./execution-projection.ts";
import type { Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { executionView, type PhaseExecution } from "./execution-record.ts";
import type { phaseExecution } from "./phase-execution.ts";
import { repairTitle } from "./assignment.ts";
import { headings, loopUiRpcContract, publicLaunchDiagnostics, runOutcome, type Heading, type LoopRunView, type LoopDeliveryView } from "./ui-contract.ts";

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

// Revise belongs under Review. A repair is the Apply attempt that carries the saved Repair title.
function headingOf(e: Pick<PhaseExecution, "phase" | "title">, change: string): Heading {
  if (e.phase === "Revise") return "Review";
  return e.phase === "Apply" && e.title === repairTitle(change) ? "Verify" : e.phase;
}

// Workerless attempts are told apart by saved typed facts, never by diagnostic text.
function launchState(run: ExecutionView): LoopRunView["launch"] {
  if (run.workerId) return null;
  switch (run.state) {
    case "rejected": return "rejected";
    case "held": return "uncertain";
    case "reserved": return run.diagnostic ? "blocked" : "waiting";
    case "dispatching": return "waiting";
    default: return null;
  }
}

// Show a short name only when the frozen model identifies a known family and version.
// Catalog aliases and custom deployments need not have a public display name.
function reviewModelLabel(run: ExecutionView) {
  if (run.phase !== "Review" || run.state !== "running" || !run.active || !run.workerId) return;
  const model = run.selection.model;
  const claude = /^(?:claude-)?(opus|sonnet|haiku)[- ](\d+)[.-](\d+)(?:-\d{8})?$/i.exec(model);
  if (claude) {
    const [, family, major, minor] = claude;
    return family[0].toUpperCase() + family.slice(1).toLowerCase() + ` ${major}.${minor}`;
  }
  const codex = /^(gpt-\d+(?:\.\d+)?)(?:-(astra|sol|luna|codex|mini|nano))?$/i.exec(model);
  if (codex) {
    const [, version, variant] = codex;
    return version.toUpperCase() + (variant ? " " + variant[0].toUpperCase() + variant.slice(1).toLowerCase() : "");
  }
}

function runView(run: ExecutionView, heading: Heading, from: Heading | null, recheck: boolean): LoopRunView {
  const { runId, change, phase, title, state, active, canStop, reservedAt } = run;
  const modelLabel = reviewModelLabel(run);
  return {
    handoffId: run.handoffId, callId: run.callId, attempt: run.attempt,
    runId, change, phase, title, state, active, canStop, reservedAt, continuation: run.continuation,
    heading, from, recheck, launch: launchState(run),
    ...(modelLabel && { modelLabel }),
    ...(run.decisionStates?.length && { decisionStates: run.decisionStates }),
    workerId: run.workerId ?? null,
    workerDeleted: !!run.workerDeleted,
    startedAt: run.startedAt ?? null,
    finishedAt: run.completion?.at ?? null,
    diagnostic: publicDiagnostic(run),
    cancellation: run.cancellation?.state ?? null,
    clearanceRefused: run.clearanceRefused,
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
function decisionProgress(r: Handoff, head: PhaseExecution, hold: LoopDeliveryView["hold"]):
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
  if (r.inspection || !decisionEligible(r, head, target)) return { decision: "blocked" };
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
  const change = r.request.change;
  const order = (h: Heading) => headings.indexOf(h);
  const byId = new Map(attempts.map(e => [e.id, e]));
  const checkpoints = { Review: r.reviewed, Apply: r.applied, Verify: r.verified, Archive: r.outcome };
  const invalidated = new Set<string>();
  let earliestLaterHeading: number = headings.length;
  // A return invalidates downstream work even after the delivery reaches
  // that heading again. Its saved checkpoint, rather than dispatch, clears it.
  for (const e of [...ordered ?? []].reverse()) {
    const heading = headingOf(e, change);
    const index = order(heading);
    if (index > earliestLaterHeading && !checkpoints[heading]) invalidated.add(e.id);
    earliestLaterHeading = Math.min(earliestLaterHeading, index);
  }
  const project = (e: PhaseExecution) => {
    const view = e === head ? latest : executionView(r, e);
    const heading = headingOf(e, change);
    const previous = ordered && e.predecessor ? byId.get(e.predecessor) : undefined;
    const earlier = previous && headingOf(previous, change);
    const run = runView(view, heading, earlier && order(heading) < order(earlier) ? earlier : null,
      invalidated.has(e.id) && runOutcome.safeParse(view.acceptance?.result).data?.destination === "next");
    if (previous && ((e.phase === "Review" && previous.phase === "Revise") ||
        (e.phase === "Verify" && previous.phase === "Apply" && earlier === "Verify")) &&
        runOutcome.safeParse(executionView(r, previous).acceptance?.result).data?.destination === "next")
      run.afterCorrection = true;
    if (!ordered) run.canStop = false;
    return run;
  };
  const current = project(head);
  const hold = r.closed ? null : closeoutRows([r], [])[0].reason;
  const disposition = deliveryDisposition(r);
  const remaining = ordered ? remainingChecks(r, latest, current.outcome) : [];
  return {
    current, selected: selected === head ? current : project(selected),
    history: ordered?.slice(start, start + 20).map(project) ?? [],
    nextCursor: ordered?.[start + 20]?.id ?? null, incomplete: !ordered,
    hold, ...decisionProgress(r, head, hold),
    disposition,
    checkoutReleased: !!r.closed,
    phases: phaseSummaries(r, ordered ?? [head], head, current, remaining, hold, disposition),
  };
}

const blockingHolds: (LoopDeliveryView["hold"])[] = [
  "decision", "inspection", "submission-unproven", "launch-rejected", "owner-stopped", "baseline-adopted",
];
const failedStates: LoopRunView["state"][] = ["failed", "interrupted", "cancelled", "held", "deleted", "rejected"];

// One heading per phase, from saved facts only. Work that ran after the current heading is historical.
function phaseSummaries(r: Handoff, chain: PhaseExecution[], head: PhaseExecution, current: LoopRunView,
    remaining: Phase[], hold: LoopDeliveryView["hold"], disposition: LoopDeliveryView["disposition"]): LoopDeliveryView["phases"] {
  const change = r.request.change;
  const order = (h: Heading) => headings.indexOf(h);
  const headIndex = order(current.heading);
  const outcomes = new Map<Heading, LoopRunView["outcome"]>();
  // The latest attempt under a heading speaks for it. A fresh attempt without a result clears an earlier one.
  for (const e of chain) {
    const heading = headingOf(e, change);
    const view = executionView(r, e);
    const outcome = runOutcome.safeParse(view.acceptance?.result).data?.destination ?? null;
    const checker = heading === "Review" || heading === "Verify";
    const checkpoint = heading === "Review" ? r.reviewed : r.verified;
    // A successful correction belongs to its row. A checker's own fresh
    // acceptance can satisfy a recheck still carried in its entry arguments.
    const unchecked = checker && (e.phase !== heading || !checkpoint || view.blocker ||
      (r.args.rechecks?.[heading] && e !== head));
    const awaitingSettlement = e === head && view.state !== "completed";
    outcomes.set(heading, outcome === "next" && (unchecked || awaitingSettlement) ? null : outcome);
  }
  const closed = disposition !== "pending" && disposition !== "confirmed-archive" && disposition !== "inspection";
  const blocked = current.blocker !== null || current.outcome === "escalate" ||
    (current.launch !== null && current.launch !== "waiting") || failedStates.includes(current.state) ||
    blockingHolds.includes(hold);
  const headStatus = disposition === "confirmed-archive" && current.heading === "Archive" ? "done" as const :
    closed ? "stopped" as const : blocked ? "blocked" as const :
    outcomes.get(current.heading) === "next" && current.phase !== "Archive" ? "done" as const : "active" as const;
  const planned = headings.map(() => [] as LoopDeliveryView["phases"][number]["planned"]);
  remaining.forEach((phase, index) => {
    const repair = index === 0 && phase === "Apply" && head.phase === "Verify";
    const heading: Heading = repair ? "Verify" : phase === "Revise" ? "Review" : phase as Heading;
    planned[order(heading)].push(repair ? "Repair" : phase as "Review");
  });
  return headings.map((phase, index) => {
    const has = outcomes.has(phase);
    const outcome = outcomes.get(phase) ?? null;
    const needsCheck = (phase === "Review" || phase === "Verify") && outcome !== "next";
    const status = index === headIndex ? headStatus : !has ? "planned" as const :
      index < headIndex && !needsCheck ? "done" as const : "recheck" as const;
    return { phase, status, outcome, planned: planned[index] };
  });
}

export function registerExecutionUi(rpc: Pick<BbPluginApi["rpc"], "register">,
    execution: Pick<ReturnType<typeof phaseExecution>, "delivery" | "cancelExternal">) {
  // Client IDs select a record. The only write here is exact, external worker cancellation.
  rpc.register(loopUiRpcContract, {
    loopDeliveryView: input => {
      const r = execution.delivery(input);
      return { delivery: r && deliveryView(r, input.runId, input.cursor) };
    },
    loopStopRun: async input => ({ cancellationRecorded: await execution.cancelExternal(input) }),
  });
}
