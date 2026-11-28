import { isDeepStrictEqual } from "node:util";
import { assignmentInput } from "./assignment.ts";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Attempt } from "./runs.ts";

type Threads = BbPluginApi["sdk"]["threads"];
type Event = Awaited<ReturnType<Threads["events"]["list"]>>[number];
type Request = Extract<Event, { type: "client/turn/requested" }>["data"];

// Bound both the lookup and the authority of a continuation to recorded turn lineage.
export async function turnEvidence(threads: Threads, threadId: string) {
  const events = await threads.events.list({
    threadId, order: "desc", limit: "100",
    types: ["client/turn/requested", "turn/input/accepted", "turn/started", "turn/completed", "client/turn/rejected"],
  });
  const requests = events.flatMap((row) => row.type === "client/turn/requested" ? [row.data] : []);
  let liveId: string | undefined;
  let acceptedSequence: number | undefined;
  for (const row of events) {
    if (row.type === "turn/completed" || row.type === "turn/started") break;
    if (row.type === "turn/input/accepted" && row.data.clientRequestId) {
      liveId = row.data.clientRequestId;
      acceptedSequence = row.seq;
      break;
    }
  }
  return { requests, liveId, acceptedSequence };
}

export function originalAssignment(request: Request, attempt: Attempt, pluginId: string) {
  // A grouped request records only the lead row's origin and sender.
  const lead = request.inputGroups?.[0] ?? request.input;
  return !request.retryOfRequestId && request.originPluginId === pluginId && lead &&
    assignmentMatches(lead, attempt, request.senderThreadId);
}

export function belongsToAttempt(requests: Request[], current: string, attempt: Attempt, pluginId: string) {
  const visited = new Set<string>();
  let id: string | undefined = current;
  while (id && !visited.has(id)) {
    visited.add(id);
    if (id === attempt.requestId) return true;
    const request = requests.find((entry) => entry.requestId === id);
    if (!request) return false;
    if (originalAssignment(request, attempt, pluginId) && !attempt.requestId) return true;
    id = request.retryOfRequestId;
  }
  return false;
}

export function unprefix(text: string, sender: string | null) {
  const prefix = sender ? `[bb message from thread:${sender}]\n\n` : "";
  return text.startsWith(prefix) ? text.slice(prefix.length) : text;
}

export function textIs(content: readonly { type: string; text?: string }[], text: string, sender: string | null = null) {
  return content.some((part) => part.type === "text" && part.text !== undefined && unprefix(part.text, sender) === text);
}

export function assignmentMatches(content: readonly { type: string; text?: string; mentions?: readonly unknown[] }[], attempt: Attempt, sender: string | null) {
  if (!attempt.skill) return textIs(content, attempt.input, sender);
  const [part] = content;
  if (content.length !== 1 || part?.type !== "text" || !part.text || unprefix(part.text, sender) !== attempt.input) return false;
  const offset = part.text.length - attempt.input.length;
  const [selected] = assignmentInput(attempt)[0].mentions;
  return isDeepStrictEqual(part.mentions, [{ ...selected, start: selected.start + offset, end: selected.end + offset }]);
}
