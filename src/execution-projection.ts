import type { PhaseExecution } from "./execution-record.ts";
import type { Answer, DecisionRecord, Record as Handoff } from "./handoffs.ts";

export function currentExecution(r: Handoff) {
  return r.executions?.find(e => e.attempt === r.args.attempt);
}

export function ownerAnswers(r: Handoff): Answer[] {
  return r.answers ?? [];
}

export function governing(r: Handoff) {
  return r.decisions?.filter(d => !d.delivered) ?? [];
}

export function decisionState(d: DecisionRecord) {
  const last = d.presentations?.at(-1)?.openings.at(-1);
  return d.delivered ? "delivered" : d.reserved ? "reserved" : d.answer ? "answered" :
    !last ? "unanswered" : last.response ? "received" : last.outcome ? "interrupted" : "presented";
}

export function pendingRevision(r: Handoff) {
  const revision = r.decisions?.filter(d => d.operation === "revise").at(-1);
  return revision?.id !== r.reviewedDecision ? revision : undefined;
}

export function deliveryDisposition(r: Handoff) {
  return r.outcome ? "confirmed-archive" : r.staleRelease ? "stale-released" : r.ownerClosure ? "owner-closed"
    : r.closed ? "owner-resolved" : r.inspection ? "inspection" : "pending";
}

export function savedDenial(r: Handoff, e: PhaseExecution) {
  const workerId = e.attachment?.workerId;
  if (!workerId) return;
  if (e.latePermission?.worker === workerId && e.latePermission.call === e.call) return e.latePermission;
  const blocker = r.acceptances?.find(entry =>
    entry.run === e.id && entry.attempt === e.attempt && entry.call === e.call &&
    entry.phase === e.phase && entry.child === workerId && entry.blocker?.kind === "permission" &&
    entry.blocker.denied && entry.blocker.interactionId && entry.blocker.call === e.call &&
    entry.blocker.worker === workerId)?.blocker;
  if (blocker?.kind === "permission") return blocker;
}

export function interruptedCompletion(kind: NonNullable<PhaseExecution["completion"]>["kind"] | undefined) {
  return kind === "cancelled" || kind === "interrupted";
}

// Shared by the widget and the decision controls. Writes also verify the source digest and live BB evidence.
export function decisionEligible(r: Handoff, e: PhaseExecution, d: DecisionRecord, allowStopped = false) {
  return !r.closed && !r.intent && !r.outcome && !r.quarantine && r.boundRunId === e.id &&
    d.handoff === r.id && d.run === e.id && d.attempt === e.attempt && d.call === e.call && d.phase === e.phase &&
    !d.answer && !d.reserved && d.kind !== "permission" && !savedDenial(r, e) &&
    e.dispatchObservation?.kind !== "conflict" && e.cancellation?.source !== "abandoned" &&
    (allowStopped || (!r.ownerStopped && !e.cancellation && !interruptedCompletion(e.completion?.kind)));
}

export class AncestryConflict extends Error {}

export function attemptChain(r: Handoff, runId: string): PhaseExecution[] {
  const executions = r.executions ?? [];
  const head = currentExecution(r);
  const byId = new Map(executions.map(e => [e.id, e]));
  const unique = (values: string[]) => new Set(values).size === executions.length;
  if (!head || head.predecessor !== r.predecessor || byId.size !== executions.length ||
      !unique(executions.map(e => e.call)) || !unique(executions.map(e => e.attempt)))
    throw new AncestryConflict("Conflicting Loop attempt ancestry for " + r.id);
  const ordered: PhaseExecution[] = [];
  const seen = new Set<string>();
  for (let cursor: string | null = head.id; cursor !== null;) {
    const attempt = byId.get(cursor);
    if (!attempt || seen.has(cursor)) throw new AncestryConflict("Missing or conflicting predecessor attempt " + cursor);
    seen.add(cursor);
    ordered.push(attempt);
    cursor = attempt.predecessor;
  }
  if (ordered.length !== executions.length) throw new AncestryConflict("Unaccounted Loop attempts for " + r.id);
  const offset = ordered.findIndex(e => e.id === runId);
  if (offset < 0) throw new AncestryConflict("Missing exact Loop attempt " + runId);
  return ordered.slice(offset);
}
