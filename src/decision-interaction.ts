import { randomUUID } from "node:crypto";
import type { BbPluginApi, PluginAgentToolContext, PluginInteractionCancelReason } from "@get-bb/plugin-sdk";
import { decisionInput, decisionPayload, decisionRendererId, decisionSubmission, type Proposal } from "./decision-contract.ts";
import { currentOpening, matchesDirectResponse, pendingDecision, decisionDigest, type DecisionTarget } from "./decisions.ts";
import { currentExecution, governing } from "./execution-projection.ts";
import type { Authority, DecisionRecord, Interpretation, Record as Handoff, openHandoffs } from "./handoffs.ts";

// Shared by coordinators. BB can list no interaction both before opening and after
// submission while requestInput is still in flight. Neither gap permits a second call.
const outstanding = new Set<string>();

export async function decisionInteraction(bb: BbPluginApi, threadId: string, opening: string) {
  const rows = await bb.sdk.threads.interactions.list({ threadId }).catch(() => undefined);
  if (!Array.isArray(rows)) return "unknown";
  for (const row of rows) {
    if (row?.threadId !== threadId || !row.origin) return "unknown";
    if (row.origin.kind !== "plugin" || row.origin.pluginId !== bb.pluginId || row.origin.rendererId !== decisionRendererId)
      continue;
    const parsed = decisionPayload.safeParse(row.payload?.kind === "plugin" && row.payload.data);
    if (!parsed.success) return "unknown";
    if (parsed.data.opening !== opening) continue;
    if (row.status === "pending" || row.status === "resolving") return row.status;
    return "unknown";
  }
  return outstanding.has(opening) ? "in-flight" : "absent";
}

type Resolution = Interpretation & { projectId?: string };

export function decisionControls(bb: BbPluginApi, records: ReturnType<typeof openHandoffs>,
  check: (r: Handoff, d: DecisionRecord, allowStopped: boolean) => Promise<void>) {

  type Control = {
    owner: string; project?: string; target: DecisionTarget; recover?: string;
    form?: { signal: AbortSignal; binding?: string };
  };
  async function commit<T>({ owner, target, project, form, recover }: Control,
    change: (r: Handoff, d: DecisionRecord) => T) {
    const row = records.owner(owner, target.handoff);
    const original = pendingDecision(row, target, !form);
    if ((project !== undefined && project !== row.projectId) || (form && original.required !== "human") ||
        (form?.binding && form.binding !== original.binding)) throw new Error("Stale decision or missing parent authority.");
    if (recover !== undefined && (recover !== currentOpening(original)?.opening ||
        await decisionInteraction(bb, owner, recover) !== "absent"))
      throw new Error("Inspect the original interaction. It may still receive a response.");
    await check(row, original, !form);
    form?.signal.throwIfAborted();
    // Read through settlement and compatible notice updates. Check all governing
    // facts again on the row committing the change, with no external wait.
    return records.update(records.get(row.id), r => {
      const d = pendingDecision(r, target, !form);
      if (r.owner !== owner || d.binding !== original.binding || row.ownerStopped !== r.ownerStopped ||
          currentExecution(row)?.cancellation?.source !== currentExecution(r)?.cancellation?.source)
        throw new Error("Decision changed during inspection.");
      const result = change(r, d);
      d.binding = decisionDigest(r, d);
      return { result, binding: d.binding };
    });
  }

  async function present(input: unknown, ctx: PluginAgentToolContext) {
    const { handoff, run, attempt, decision, reopen, ...content } = decisionInput.parse(input);
    if (!ctx.projectId || !ctx.threadId) throw new Error("The owning project and parent are required.");
    const target = { handoff, run, attempt, decision };
    const opening = randomUUID();
    const owner = ctx.threadId;
    const control = { owner, target, project: ctx.projectId, form: { signal: ctx.signal } };
    const prepare = () => commit({ ...control, recover: reopen }, (r, d) => {
      if (governing(r).some(other => other !== d && currentOpening(other) && !currentOpening(other)?.outcome))
        throw new Error("Inspect the other outstanding interaction first.");
      const prior = currentOpening(d);
      if (reopen) {
        if (!prior || prior.response) throw new Error("No unanswered opening to recover.");
        if (!prior.outcome) Object.assign(prior, { outcome: "interrupted", endedAt: Date.now() });
      } else {
        if (prior ? !prior.response || prior.response.receipt !== content.receipt : content.receipt)
          throw new Error("Inspect the last opening or clarify against its exact receipt.");
        (d.presentations ??= []).push({ ...content as Proposal, openings: [] });
      }
      const { openings, ...proposal } = d.presentations!.at(-1)!;
      openings.push({ opening, openedAt: Date.now() });
      const { question, evidence, consequence, phase, call } = d;
      return decisionPayload.parse({ ...target, ...proposal, question, evidence, consequence, phase, call,
        change: r.request.change, opening });
    });
    let binding: string | undefined;
    let outcome: "interrupted" | "cancelled" | "invalid" = "interrupted";
    let reason: PluginInteractionCancelReason | undefined;
    let received = false;
    outstanding.add(opening);
    try {
      const prepared = await prepare();
      binding = prepared.binding;
      if (pendingDecision(records.get(handoff), target).binding !== binding) throw new Error("Stale decision opening.");
      ctx.signal.throwIfAborted();
      const result = await bb.ui.requestInput({
        threadId: owner, rendererId: decisionRendererId, title: "OpenSpec Loop decision", payload: prepared.result,
        describeSubmission: () => ({ title: "OpenSpec Loop response submitted" }),
      }, { signal: ctx.signal });
      if (result.outcome === "cancelled") {
        outcome = "cancelled";
        reason = result.reason;
        throw new Error("Decision cancelled. Inspect the pending decision before retrying.");
      }
      ctx.signal.throwIfAborted();
      const value = decisionSubmission.safeParse(result.value).data;
      if (!value || value.opening !== opening) {
        outcome = "invalid";
        throw new Error("Invalid decision response. Inspect the pending decision.");
      }
      await commit({ ...control, form: { signal: ctx.signal, binding } }, (_, d) => {
        const last = currentOpening(d);
        if (!last || last.opening !== opening || last.outcome) throw new Error("Stale decision response.");
        const option = "option" in value ? d.presentations!.at(-1)!.options.find(item => item.id === value.option) : undefined;
        if ("option" in value && !option) {
          outcome = "invalid";
          throw new Error("Invalid decision response. Inspect the pending decision.");
        }
        last.outcome = "received";
        last.endedAt = Date.now();
        last.response = { receipt: opening, receivedAt: last.endedAt, source: "composer",
          ...("text" in value ? { text: value.text } : { option }) };
      });
      received = true;
      return { ...target, receipt: opening };
    } finally {
      outstanding.delete(opening);
      // Cleanup grants nothing. A late cancellation can only end this exact opening.
      if (!received && binding) records.updateExecution(run, r => {
        const d = r.decisions?.find(item => item.id === decision);
        const last = d && currentOpening(d);
        if (!d || d.binding !== binding || !last || last.opening !== opening || last.outcome) return false;
        if (decisionDigest(r, d) !== binding) return false;
        Object.assign(last, { outcome, reason, endedAt: Date.now() });
        d.binding = decisionDigest(r, d);
        return true;
      });
    }
  }

  async function answer(owner: string, handoff: string, attempt: string, decision: string,
    text: string | undefined, source: Authority, options: Resolution = {}) {
    const { receipt, opening, clarification, interpretation, projectId } = options;
    const run = currentExecution(records.owner(owner, handoff))?.id;
    if (!run) throw new Error("Stale owner decision.");
    const target = { handoff, run, attempt, decision };
    const { result } = await commit({ owner, target, project: projectId, recover: opening }, (r, d) => {
      const last = currentOpening(d);
      const response = last?.response;
      if (receipt !== undefined) {
        if (!response || receipt !== response.receipt || !interpretation?.trim() || text !== undefined ||
            opening !== undefined || clarification !== undefined || source !== "human") throw new Error("Interpret the current receipt by reference.");
        text = response.option?.label ?? response.text;
      } else if (!matchesDirectResponse(d, options)) {
        throw new Error("Inspect the latest opening. Include a separate interpretation for a direct clarification.");
      }
      if (!text?.trim() || (interpretation !== undefined && !interpretation.trim()) ||
          !(source === "human" || source === "parent" && d.required === "parent" && !interpretation))
        throw new Error("A nonblank answer from the required source is needed.");
      if (last && !last.outcome) Object.assign(last, { outcome: "interrupted", endedAt: Date.now() });
      const { id, kind, question, evidence, consequence, planRevision } = d;
      const resolution = { answer: text, source, answeredAt: Date.now(),
        ...(receipt && { receipt }), ...(opening && { opening }), ...(clarification && { clarification }),
        ...(interpretation && { interpretation }) };
      Object.assign(d, resolution);
      (r.answers ??= []).push({ id, kind, question, evidence, consequence, planRevision, ...resolution });
      if (r.decision?.id === id) r.decision.answer = text;
      return { accepted: true };
    });
    return result;
  }
  return { present, answer };
}
