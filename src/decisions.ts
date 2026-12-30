import { isDeepStrictEqual } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { currentExecution, governing, savedDenial } from "./execution-projection.ts";
import type { DecisionOpening, DecisionRecord, DecisionResume, DecisionSource, Interpretation, OwnerDecision, Record as Handoff } from "./handoffs.ts";

export function evidenceDigest(value: unknown) {
  const json = JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
  return createHash("sha256").update(json).digest("hex");
}

export function openDecision(r: Handoff, request: Omit<OwnerDecision, "id" | "answer">,
  origin: DecisionRecord["origin"], source: DecisionSource, fingerprint?: string, id: string = randomUUID()) {
  const e = currentExecution(r)!;
  const original = { ...request, id };
  const d: DecisionRecord = { ...original, binding: "", handoff: r.id, run: e.id, attempt: e.attempt,
    call: e.call, phase: e.phase, origin, openedAt: Date.now(), fingerprint,
    required: request.kind === "routine" ? "parent" : "human" };
  (r.decisions ??= []).push(d);
  (r.decisionSources ??= {})[id] = source;
  r.decision = original;
  d.binding = decisionDigest(r, d);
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

// Bind only the decision and its exact source. The worker may finish while the form waits.
function decisionEvidence(r: Handoff, d: DecisionRecord) {
  const { binding, operation, reserved, delivered, ...record } = d;
  const link = r.decisionSources?.[d.id];
  const e = r.executions?.find(e => e.id === d.run);
  if (!link || d.handoff !== r.id || !e || d.call !== e.call || d.attempt !== e.attempt || d.phase !== e.phase)
    throw new Error("Missing decision source for " + d.id);
  const key = link.fromRequest ?? link.fromBlocker;
  const entries = r.acceptances?.filter(a => !a.superseded && a.run === e.id && a.attempt === e.attempt &&
    a.call === e.call && a.phase === e.phase && a.child === e.attachment?.workerId && (a.acceptanceId ?? a.call) === key);
  const accepted = entries?.[0];
  const { kind, question, evidence, consequence, planRevision } = d;
  const request = { kind, question, evidence, consequence, planRevision };
  if (key ? entries?.length !== 1 : d.origin !== "drift" || !isDeepStrictEqual(link.finding, request))
    throw new Error("Missing exact acceptance or drift evidence for " + d.id);
  if (d.origin === "worker" && (!link.fromRequest || !isDeepStrictEqual(accepted?.requested, request)))
    throw new Error("Worker decision differs from the accepted request " + d.id);
  const digest = evidenceDigest({ owner: r.owner, project: r.projectId, environment: r.environmentId,
    host: r.hostId, workspace: r.workspace, change: r.request.change, record, link, accepted });
  return { digest, link, accepted, request, e };
}

export function decisionDigest(r: Handoff, d: DecisionRecord) {
  return decisionEvidence(r, d).digest;
}

export type DecisionTarget = { handoff: string; run: string; attempt: string; decision: string };

export function pendingDecision(r: Handoff, target: DecisionTarget, allowStopped = false) {
  const e = currentExecution(r);
  const d = governing(r).find(item => item.id === target.decision);
  if (!e || r.id !== target.handoff || r.closed || r.intent || r.outcome || r.quarantine ||
      r.boundRunId !== target.run || e.id !== target.run || e.attempt !== target.attempt ||
      !d || d.run !== e.id || d.answer || d.reserved || d.kind === "permission" || savedDenial(r, e) ||
      e.dispatchObservation?.kind === "conflict" || e.cancellation?.source === "abandoned" ||
      (!allowStopped && (r.ownerStopped || e.cancellation || e.completion?.kind === "cancelled" ||
        e.completion?.kind === "interrupted")) || d.binding !== decisionDigest(r, d))
    throw new Error("Stale owner decision.");
  return d;
}

export function currentOpening(d: DecisionRecord) {
  return d.presentations?.at(-1)?.openings.at(-1);
}

type ResponseEvidence = { clarification?: string; priorReceipt?: string } & (
  NonNullable<DecisionOpening["response"]> |
  { source: "conversation"; opening: string; recordedAt: number; text: string; option?: never }
);

export function decisionResponses(d: DecisionRecord) {
  const responses: ResponseEvidence[] = [];
  for (const p of d.presentations ?? []) {
    const response = p.openings.at(-1)?.response;
    if (response) responses.push({ ...response,
      ...(p.clarification && { clarification: p.clarification, priorReceipt: p.receipt }) });
  }
  if (d.opening) {
    const last = d.presentations!.at(-1)!;
    const clarification = d.clarification ?? last.clarification;
    responses.push({ source: "conversation", opening: d.opening, recordedAt: d.answeredAt!, text: d.answer!,
      ...(clarification && { clarification, priorReceipt: d.clarification ? d.opening : last.receipt }) });
  }
  return responses;
}

// A direct follow-up to a received answer needs its own question. An
// unanswered form already supplies its question and must keep it.
export function matchesDirectResponse(d: DecisionRecord, { opening, clarification, interpretation }: Interpretation) {
  const last = currentOpening(d);
  if (opening !== last?.opening || (last?.response ? !clarification?.trim() : clarification !== undefined))
    return false;
  return !(last?.response || d.presentations?.at(-1)?.receipt) || !!interpretation?.trim();
}

function matchesResponse(d: DecisionRecord) {
  const last = currentOpening(d);
  if (!d.receipt) return matchesDirectResponse(d, d) && (!last || !!last.outcome && d.source === "human");
  const response = last?.response;
  return !!response && d.receipt === response.receipt && d.source === "human" && !d.opening && !d.clarification &&
    !!d.interpretation?.trim() && d.answer === (response.option?.label ?? response.text);
}

export function decisionProof(r: Handoff, fingerprint: string) {
  const answers = r.answers ?? [];
  if (new Set(answers.map(a => a.id)).size !== answers.length || answers.length !== r.decisions?.length)
    throw new Error("Missing or duplicate decision answers.");
  return answers.map(answer => {
    const d = r.decisions!.find(item => item.id === answer.id);
    if (!d || !d.answer?.trim() || !d.answeredAt ||
        !(d.source === "human" || d.source === "parent" && d.required === "parent" &&
          d.kind === "routine" && !d.elevatedAt && d.origin !== "drift"))
      throw new Error("Missing decision source or authority for " + answer.id);
    const { digest, link, accepted, e, request } = decisionEvidence(r, d);
    const { id, source, answeredAt, receipt, opening, clarification, interpretation } = d;
    if (!e.completion || d.binding !== digest || !matchesResponse(d) ||
        !isDeepStrictEqual(answer, { ...request, id, answer: d.answer, source, answeredAt,
          ...(receipt && { receipt }), ...(opening && { opening }), ...(clarification && { clarification }),
          ...(interpretation && { interpretation }) }))
      throw new Error("Decision answer changed for " + id);
    if (d.origin === "drift" && !d.delivered && d.fingerprint !== fingerprint)
      throw new Error("Inputs changed since the observed drift decision " + id);
    return { decision: d, link, accepted };
  });
}
