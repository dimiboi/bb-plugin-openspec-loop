import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { currentExecution, governing } from "./execution-projection.ts";
import type { DecisionRecord, DecisionResume, DecisionSource, OwnerDecision, Record as Handoff } from "./handoffs.ts";

export function openDecision(r: Handoff, request: Omit<OwnerDecision, "id" | "answer">,
  origin: DecisionRecord["origin"], source: DecisionSource, fingerprint?: string) {
  const e = currentExecution(r)!;
  const id = randomUUID();
  const original = { ...request, id };
  (r.decisions ??= []).push({ ...original, handoff: r.id, run: e.id, attempt: e.attempt,
    call: e.call, phase: e.phase, origin, openedAt: Date.now(), fingerprint,
    required: request.kind === "routine" ? "parent" : "human" });
  (r.decisionSources ??= {})[id] = source;
  r.decision = original;
  return id;
}

export function matchDecisionResume(r: Handoff, id: string, request?: DecisionResume) {
  const e = currentExecution(r)!;
  const pending = governing(r);
  if (!request && !pending.length) return;
  if (!request || !pending.length || e.id !== id || request.attempt !== e.attempt ||
      request.decisions.length !== pending.length || !pending.every(d => request.decisions.includes(d.id)) ||
      new Set(request.decisions).size !== pending.length)
    throw new Error("Resume requires the exact current run, attempt and each governing decision once.");
  if (!!request.afterStop !== !!r.ownerStopped)
    throw new Error("Use --after-stop only for an explicitly authorized restart of this stopped run.");
  if (!["continue", "revise"].includes(request.operation) || pending.some(d =>
    d.origin === "drift" && request.operation !== "revise" || d.operation && request.operation !== d.operation))
    throw new Error("Decision operation conflicts with the required revision or reserved operation.");
  for (const d of pending) {
    if (!d.answer) throw new Error("Answer the pending decision " + d.id);
    if (!d.reserved && (d.run !== e.id || d.attempt !== e.attempt || d.call !== e.call || e.id !== r.boundRunId))
      throw new Error("The decision does not belong to this bound call.");
  }
}

// Reconstruct the obligation from the saved source and immutable resolution at each authority boundary.
export function decisionProof(r: Handoff, fingerprint: string) {
  const answers = r.answers ?? [];
  if (new Set(answers.map(a => a.id)).size !== answers.length || answers.length !== r.decisions?.length)
    throw new Error("Missing or duplicate decision answers.");
  return answers.map(answer => {
    const d = r.decisions!.find(item => item.id === answer.id);
    const link = r.decisionSources?.[answer.id];
    const e = d && r.executions?.find(e => e.id === d.run);
    if (!d || d.handoff !== r.id || !e?.completion || d.call !== e.call || d.attempt !== e.attempt ||
        d.phase !== e.phase || !link || !d.answer?.trim() || !d.answeredAt ||
        !(d.source === "human" || d.source === "parent" && d.required === "parent" &&
          d.kind === "routine" && !d.elevatedAt && d.origin !== "drift"))
      throw new Error("Missing decision source or authority for " + answer.id);
    const { id, kind, question, evidence, consequence, planRevision, source, answeredAt } = d;
    const request = { kind, question, evidence, consequence, planRevision };
    if (!isDeepStrictEqual(answer, { ...request, id, answer: d.answer, source, answeredAt }))
      throw new Error("Decision answer changed for " + id);
    if (d.origin === "drift" && !d.delivered && d.fingerprint !== fingerprint)
      throw new Error("Inputs changed since the observed drift decision " + id);
    const key = link.fromRequest ?? link.fromBlocker;
    const entries = r.acceptances?.filter(a => !a.superseded && a.run === e.id && a.attempt === e.attempt &&
      a.call === e.call && a.phase === e.phase && a.child === e.attachment?.workerId && (a.acceptanceId ?? a.call) === key);
    if (key ? entries?.length !== 1 : d.origin !== "drift" || !isDeepStrictEqual(link.finding, request))
      throw new Error("Missing exact acceptance or drift evidence for " + id);
    const accepted = entries?.[0];
    if (d.origin === "worker" && (!link.fromRequest || !isDeepStrictEqual(accepted?.requested, request)))
      throw new Error("Worker decision differs from the accepted request " + id);
    return { decision: d, link, accepted };
  });
}
