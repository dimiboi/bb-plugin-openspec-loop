import { createHash, randomUUID } from "node:crypto";
import type { BbPluginApi, MessageDispatchHookContext, MessageDispatchHookDecision } from "@get-bb/plugin-sdk";
import type { Report, Run, Runs } from "./runs.ts";
import { textIs, unprefix } from "./thread-evidence.ts";

const marker = "[openspec-loop report ";
const eventTypes = ["client/turn/requested", "turn/input/accepted", "client/turn/rejected"] as const;
type QueueEntry = MessageDispatchHookContext["queuedMessages"][number];
type PromptGroup = readonly QueueEntry["content"][number][];
type GroupReceipt = NonNullable<Report["dispatchGroup"]>;
type ReportScan = NonNullable<Report["automaticScan"]>;

function groupFingerprint(groups: readonly PromptGroup[], origin: string | null, sender: string | null, canonical?: true) {
  const inputs = canonical ? groups.map((group) => group.map((part) => {
    if (part.type !== "localFile" && part.type !== "localImage") return part;
    // BB consumes local host routing and uploaded attachment source routing before persisting turn inputs.
    const { hostId: _host, sourceProjectId: _project, ...attachment } = part;
    return attachment;
  })) : groups;
  return createHash("sha256").update(JSON.stringify([origin, sender, inputs], (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]))
      : value)).digest("hex");
}

function withoutMentionContext(group: PromptGroup, size: number | undefined) {
  // BB appends resolved plugin mention context to the final input group.
  return size !== undefined && group.slice(size).every(({ visibility }) => visibility === "agent-only")
    ? group.slice(0, size) : group;
}

function withoutSyntheticSender(group: PromptGroup, sender: string | null, size: number | undefined) {
  const first = group[0];
  const envelope = `[bb message from thread:${sender}]`;
  if (!sender || first?.type !== "text" || (first.text !== envelope && first.text !== envelope + "\n\n") ||
      first.mentions.length !== 0 || first.visibility !== undefined) return undefined;
  const attachments = withoutMentionContext(group.slice(1), size);
  return attachments.length > 0 && (size === undefined || attachments.length === size) &&
    attachments.every(({ type }) => type !== "text") ? attachments : undefined;
}

function recordedGroups(groups: readonly PromptGroup[], sender: string | null, receipt?: GroupReceipt) {
  return groups.map((original, index) => {
    const size = index === groups.length - 1 ? receipt?.lastGroupSize : undefined;
    if (receipt?.attachmentOnlyGroups?.includes(index)) {
      const attachments = withoutSyntheticSender(original, sender, size);
      if (attachments) return attachments;
    }
    const group = withoutMentionContext(original, size);
    if (!sender) return group;
    const firstText = group.findIndex((part) => part.type === "text");
    return group.map((part, index) => part.type === "text" && index === firstText
      ? { ...part, text: part.text === `[bb message from thread:${sender}]` ? "" : unprefix(part.text, sender) }
      : part);
  });
}

function matchesGroupFingerprint(receipt: GroupReceipt, original: readonly PromptGroup[], groups: readonly PromptGroup[],
  origin: string | null, sender: string | null) {
  const matches = (inputs: readonly PromptGroup[]) => receipt.fingerprint === groupFingerprint(inputs, origin, sender, receipt.canonical);
  if (matches(groups)) return true;
  if (receipt.attachmentOnlyGroups !== undefined || !sender) return false;

  // Older fingerprints can prove the original shape even though they did not save it explicitly.
  const alternatives = original.flatMap((group, index) => {
    const stripped = withoutSyntheticSender(group, sender, index === original.length - 1 ? receipt.lastGroupSize : undefined);
    return stripped ? [{ index, stripped }] : [];
  });
  if (!alternatives.length) return false;
  const candidate = [...groups];
  for (const { index, stripped } of alternatives) candidate[index] = stripped;
  if (matches(candidate)) return true;
  // Bound the work for old groups that mix genuine empty text with synthetic sender blocks.
  if (alternatives.length > 6) return false;
  for (let mask = 1; mask < (1 << alternatives.length) - 1; mask++) {
    for (const [bit, { index, stripped }] of alternatives.entries()) {
      candidate[index] = (mask & (1 << bit)) ? stripped : groups[index];
    }
    if (matches(candidate)) return true;
  }
  return false;
}

function freshReportText(report: Report) {
  return marker + report.id + "/" + randomUUID() + "]" + report.text.slice(report.text.indexOf("\n\n"));
}

export function appendReport(run: Run, id: string, body: string) {
  if (run.reports?.some((report) => report.id === id)) return run;
  const report: Report = { id, text: marker + id + "]\n\n" + body, state: "pending" };
  return { ...run, reports: [...(run.reports ?? []), report] };
}

export function reportAdmission(bb: BbPluginApi, runs: Runs, context: MessageDispatchHookContext): MessageDispatchHookDecision | Promise<MessageDispatchHookDecision> | undefined {
  const { thread, input, originPluginId, queuedMessages } = context;
  const { pluginId } = bb;
  const entries = queuedMessages.length
    ? queuedMessages.filter((row) => row.originPluginId === pluginId).flatMap((row) =>
      row.content.flatMap((part) => part.type === "text" && part.text.startsWith(marker) ? [{ text: part.text, id: row.id }] : []))
    : originPluginId === pluginId && input.text.startsWith(marker) ? [{ text: input.text, id: undefined }] : [];
  if (!entries.length) return undefined;
  const reports = runs.parentReports(thread.id);
  const seen = new Set<string>();
  for (const entry of entries) {
    const report = reports.find(({ text }) => text === entry.text);
    if (!report || report.state === "delivered" || report.state === "cancelled" ||
        (report.queuedId && report.queuedId !== entry.id) || seen.has(report.id)) {
      return queuedMessages.length > 1
        ? { action: "wait", reason: "Separate the obsolete OpenSpec Loop report from the other queued messages." }
        : { action: "reject", message: "This OpenSpec Loop report is obsolete or duplicated." };
    }
    seen.add(report.id);
  }
  // The inline call always queues. Only the recorded BB queue identity may reach the parent.
  if (!entries.every(({ id, text }) => id && reports.find((report) => report.text === text)?.queuedId === id)) {
    return { action: "wait", reason: "Recording the OpenSpec Loop report for recovery." };
  }
  if (queuedMessages.length > 1) {
    if (queuedMessages[0].payload.kind === "retry") {
      return { action: "wait", reason: "Separate the OpenSpec Loop report from the queued retry." };
    }
    return saveGroup();
  }
  return { action: "proceed" };

  async function saveGroup(): Promise<MessageDispatchHookDecision> {
    const [lead] = queuedMessages;
    const groups = queuedMessages.map(({ content }) => content);
    // BB trims the rendered sender envelope around the first text block of each row.
    const inputs = lead.senderThreadId ? groups.map((group) => {
      const firstText = group.findIndex(({ type }) => type === "text");
      return group.map((part, index) => part.type === "text" && index === firstText ? { ...part, text: part.text.trimEnd() } : part);
    }) : groups;
    const fingerprint = groupFingerprint(inputs, lead.originPluginId, lead.senderThreadId, true);
    const attachmentOnlyGroups = groups.flatMap((group, index) => group.some(({ type }) => type === "text") ? [] : [index]);
    // The durable request has a new BB request ID and no queue IDs.
    const [head] = await bb.sdk.threads.events.list({ threadId: thread.id, order: "desc", limit: "1", types: ["client/turn/requested"] });
    return runs.db.transaction((): MessageDispatchHookDecision => {
      const owned = runs.parentReports(thread.id);
      if (!entries.every(({ id, text }) => owned.some((report) => report.text === text &&
          report.queuedId === id && report.state !== "cancelled" && report.state !== "delivered"))) {
        return { action: "wait", reason: "The OpenSpec Loop report changed while the group was checked." };
      }
      for (const id of runs.parentReportIds(thread.id)) {
        const run = runs.get(id)!;
        let changed = false;
        const reports = run.reports?.map((report): Report => {
          const index = queuedMessages.findIndex((row) => row.id === report.queuedId);
          if (index < 0 || !seen.has(report.id)) return report;
          const previous = report.dispatchGroup;
          if (previous?.leadId === lead.id && previous.index === index && previous.fingerprint === fingerprint &&
              previous.canonical && previous.attachmentOnlyGroups !== undefined) return report;
          changed = true;
          return { ...report, dispatchGroup: {
            leadId: lead.id, index, fingerprint, afterSeq: head?.seq ?? 0, lastGroupSize: groups.at(-1)!.length, canonical: true, attachmentOnlyGroups,
          } };
        });
        if (changed) runs.save({ ...run, reports });
      }
      return { action: "proceed" };
    }).immediate();
  }
}

export function recordReportQueue(runs: Runs, pluginId: string, entry: QueueEntry, event: "queued" | "dispatched" | "cancelled") {
  if (entry.originPluginId !== pluginId && event !== "dispatched") return [];
  const affected: string[] = [];
  for (const id of runs.parentReportIds(entry.threadId)) {
    const run = runs.get(id)!;
    let changed = false;
    const reports = run.reports?.map((report): Report => {
      if (report.state === "delivered" || report.state === "cancelled") return report;
      const matches = entry.originPluginId === pluginId && (report.queuedId === entry.id ||
        (event === "queued" && (report.state === "sending" || report.state === "delivery-unknown") &&
          !report.queuedId && textIs(entry.content, report.text)));
      if (!matches && (event !== "dispatched" || report.dispatchGroup?.leadId !== entry.id)) return report;
      if (event === "dispatched" && matches && !textIs(entry.content, report.text)) return report;
      changed = true;
      return event === "dispatched" ? { ...report, dispatchObserved: matches ? "row" : "group" }
        : { ...report, state: event, queuedId: entry.id };
    });
    if (changed) {
      runs.save({ ...run, reports });
      affected.push(id);
    }
  }
  return affected;
}

async function inspectDelivery(bb: BbPluginApi, threadId: string, report: Report, confirmedRequestId?: string, scan?: ReportScan) {
  const { threads } = bb.sdk;
  const confirming = confirmedRequestId !== undefined;
  let after = scan?.afterSeq ?? report.afterSeq ?? 0;
  let request = scan?.request;
  let ambiguous = scan?.ambiguous ?? false;
  while (true) {
    const rows = await threads.events.list({ threadId, order: "asc", afterSeq: String(after), limit: "100", types: eventTypes });
    for (const row of rows) {
      // BB retries replay agent-only input; delivery requires a visible report in the original request.
      if (row.type === "client/turn/requested" && !request && !row.data.retryOfRequestId) {
        const { input, inputGroups, originPluginId, requestId, senderThreadId } = row.data;
        if (confirming && requestId !== confirmedRequestId) continue;
        // Send Now bypasses admission and can send a different group or a single row.
        const receipt = confirming ? undefined : report.dispatchGroup;
        const groups = inputGroups && recordedGroups(inputGroups, senderThreadId, receipt);
        const reportText = senderThreadId ? report.text.trimEnd() : report.text;
        const grouped = groups && inputGroups && receipt && textIs(groups[receipt.index] ?? [], reportText) &&
          (receipt.fingerprint
            ? receipt.afterSeq !== undefined && row.seq > receipt.afterSeq &&
              matchesGroupFingerprint(receipt, inputGroups, groups, originPluginId ?? null, senderThreadId)
            : report.dispatchObserved === "group");
        const matched = confirming
          ? matchesVisibleReport(groups ?? recordedGroups([input ?? []], senderThreadId), reportText)
          : grouped || (originPluginId === bb.pluginId && (!groups || !receipt?.fingerprint) &&
            textIs(groups?.[0] ?? input ?? [], reportText, groups ? null : senderThreadId));
        if (matched) {
          request = { id: requestId, seq: row.seq };
        } else if (groups?.some((group) => textIs(group, reportText))) {
          ambiguous = true;
        }
      } else if (request && row.type === "turn/input/accepted" && row.data.clientRequestId === request.id && request.rejected === undefined) {
        return { delivered: request.seq, acceptedRequestId: request.id };
      } else if (request && row.type === "client/turn/rejected" && row.data.requestId === request.id) {
        request = { ...request, rejected: row.seq };
      }
    }
    after = rows.at(-1)?.seq ?? after;
    if (rows.length < 100) return { afterSeq: after, request, rejected: request?.rejected, ambiguous };
  }
}

function matchesVisibleReport(groups: readonly PromptGroup[], reportText: string) {
  return groups.flat().filter((part) =>
    part.type === "text" && part.visibility !== "agent-only" && part.text === reportText).length === 1;
}

function sameDelivery(current: Report | undefined, report: Report) {
  return current?.state === report.state && current.text === report.text && current.afterSeq === report.afterSeq &&
    current.queuedId === report.queuedId && current.dispatchObserved === report.dispatchObserved &&
    JSON.stringify(current.dispatchGroup) === JSON.stringify(report.dispatchGroup);
}

function matchingReportCopy(row: QueueEntry, pluginId: string, report: Report) {
  return row.id === report.queuedId || (row.originPluginId === pluginId && textIs(row.content, report.text));
}

export async function reconcileReport(bb: BbPluginApi, runs: Runs, parentId: string, runId: string, reportId: string, requestId: string) {
  runs.assertParent(parentId);
  const run = runs.parentRun(parentId, runId)!;
  const report = run.reports?.find(({ id }) => id === reportId);
  if (report?.state === "delivered" && report.acceptedRequestId === requestId) {
    return { id: runId, reportId, state: "delivered", requestId, sequence: report.sequence };
  }
  if (report?.afterSeq === undefined ||
      (report.state !== "sending" && report.state !== "queued" && report.state !== "delivery-unknown")) {
    throw new Error("This report is not awaiting delivery reconciliation.");
  }
  const delivery = await inspectDelivery(bb, parentId, report, requestId);
  if (delivery.delivered === undefined) {
    throw new Error("BB has not confirmed this exact request delivered the selected report in the parent thread.");
  }
  const queue = await bb.sdk.threads.queuedMessages.list({ threadId: parentId });
  if (queue.some((row) => matchingReportCopy(row, bb.pluginId, report))) {
    throw new Error("BB still has a queued copy of the report. Reconciliation remains fenced.");
  }
  return runs.db.transaction(() => {
    const latest = runs.get(runId)!;
    const current = latest.reports?.find(({ id }) => id === reportId);
    if (current?.state !== "delivered" || current.acceptedRequestId !== requestId) {
      if (!sameDelivery(current, report)) throw new Error("This report reconciliation is stale.");
      const delivered: Report = { ...report, state: "delivered", sequence: delivery.delivered, acceptedRequestId: requestId, automaticScan: undefined };
      runs.save({ ...latest, reports: latest.reports!.map((row) => row.id === reportId ? delivered : row) });
    }
    return { id: runId, reportId, state: "delivered", requestId, sequence: delivery.delivered };
  }).immediate();
}

export async function redeliverReport(bb: BbPluginApi, runs: Runs, parentId: string, runId: string, reportId: string, evidence: string) {
  runs.assertParent(parentId);
  const run = runs.parentRun(parentId, runId)!;
  const report = run.reports?.find(({ id }) => id === reportId);
  if (!report || (report.state !== "cancelled" && report.state !== "delivery-unknown")) {
    throw new Error("This report is not awaiting explicit redelivery.");
  }
  const [queue, delivery] = await Promise.all([
    bb.sdk.threads.queuedMessages.list({ threadId: parentId }), inspectDelivery(bb, parentId, report),
  ]);
  if (report.dispatchObserved === "row" || delivery.ambiguous || queue.some((row) => matchingReportCopy(row, bb.pluginId, report)) ||
      delivery.delivered !== undefined || (delivery.request && delivery.rejected === undefined)) {
    throw new Error("BB still has evidence of the original report delivery. Redelivery remains fenced.");
  }
  return runs.db.transaction(() => {
    const latest = runs.get(runId)!;
    const current = latest.reports?.find(({ id }) => id === reportId);
    if (!sameDelivery(current, report)) throw new Error("This redelivery request is stale.");
    const pending: Report = { id: report.id, state: "pending", text: freshReportText(report), redeliveryEvidence: evidence };
    runs.save({ ...latest, reports: latest.reports!.map((row) => row.id === reportId ? pending : row) });
    return { id: runId, reportId, state: "pending" };
  }).immediate();
}

export async function deliverReports(bb: BbPluginApi, runs: Runs, run: Run) {
  const { threads } = bb.sdk;
  const threadId = run.parentId;
  function update(report: Report, changes: Partial<Report>, checked = true) {
    const latest = runs.get(run.id);
    const saved = latest?.reports?.find(({ id }) => id === report.id);
    if (!latest?.reports || !saved || saved.text !== report.text || saved.state === "cancelled" || saved.state === "delivered" ||
        (changes.queuedId && saved.queuedId && changes.queuedId !== saved.queuedId)) return false;
    if (checked && (!sameDelivery(saved, report) ||
        JSON.stringify(saved.automaticScan) !== JSON.stringify(report.automaticScan))) return false;
    if (Object.keys(changes).some((key) => !Object.is(saved[key as keyof Report], changes[key as keyof Report]))) {
      runs.save({ ...latest, reports: latest.reports.map((row) => row.id === report.id ? { ...row, ...changes } : row) });
    }
    return true;
  }
  async function enqueue(report: Report, afterSeq: number, redelivery = false) {
    const sending: Report = { ...report, state: "sending", afterSeq, text: redelivery ? freshReportText(report) : report.text,
      queuedId: undefined, dispatchObserved: undefined, dispatchGroup: undefined, automaticScan: undefined };
    if (!update(report, sending)) return;
    const result = await threads.send({
      threadId, originPluginId: bb.pluginId,
      input: [{ type: "text", text: sending.text, mentions: [] }], mode: "queue-if-active",
    });
    if (result.delivery === "queued") {
      if (update(sending, { state: "queued", queuedId: result.queuedMessage.id }, false)) await bb.experimental_hooks.recheck("message.dispatch");
    } else if (result.messageSequence !== null) {
      update(sending, { state: "delivered", sequence: result.messageSequence }, false);
    }
  }
  for (const report of run.reports ?? []) {
    if (report.state === "delivered" || report.state === "cancelled") continue;
    if (report.state === "pending") {
      const [latest] = await threads.events.list({ threadId, order: "desc", limit: "1" });
      await enqueue(report, latest?.seq ?? 0);
      continue;
    }
    // BB hides claimed rows from the public queue while they drain. Keep an
    // already-selected identity until the timeline confirms acceptance or rejection.
    const queue = (await threads.queuedMessages.list({ threadId }))
      .filter((row) => row.originPluginId === bb.pluginId && textIs(row.content, report.text));
    // A changed admission or newly observed legacy group can make older events match.
    const basis = createHash("sha256").update(JSON.stringify([
      report.afterSeq, report.dispatchGroup, report.dispatchObserved === "group" && !report.dispatchGroup?.fingerprint,
    ])).digest("hex");
    const scan = report.automaticScan?.basis === basis ? report.automaticScan : undefined;
    const delivery = await inspectDelivery(bb, threadId, report, undefined, scan);
    if (delivery.delivered !== undefined) {
      if (update(report, { state: "delivered", sequence: delivery.delivered, acceptedRequestId: delivery.acceptedRequestId, automaticScan: undefined })) {
        await Promise.allSettled(queue.map((row) => threads.queuedMessages.delete({ threadId, queuedMessageId: row.id })));
      }
      continue;
    }
    const checkpoint: ReportScan = { basis, afterSeq: delivery.afterSeq, request: delivery.request, ambiguous: delivery.ambiguous };
    const progress = JSON.stringify(checkpoint) === JSON.stringify(report.automaticScan) ? {} : { automaticScan: checkpoint };
    if (delivery.request && delivery.rejected === undefined) {
      update(report, { ...progress, state: "queued" });
    } else {
      const queued = report.queuedId ? queue.find((row) => row.id === report.queuedId) : queue[0];
      if (queued) {
        if (!update(report, { ...progress, state: "queued", queuedId: queued.id })) continue;
        await Promise.allSettled(queue.filter((row) => row.id !== queued.id)
          .map((row) => threads.queuedMessages.delete({ threadId, queuedMessageId: row.id })));
        if (queued.waitingOn?.kind === "plugin" && queued.waitingOn.pluginId === bb.pluginId) {
          await bb.experimental_hooks.recheck("message.dispatch");
        }
      } else if (delivery.rejected !== undefined ||
          (report.state === "sending" && !report.queuedId && !delivery.ambiguous && report.afterSeq !== undefined)) {
        await enqueue(report, delivery.rejected ?? report.afterSeq!, delivery.rejected !== undefined);
      } else {
        update(report, { ...progress, state: "delivery-unknown" });
      }
    }
  }
}
