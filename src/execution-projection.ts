import type { PhaseExecution } from "./execution-record.ts";
import type { Record as Handoff } from "./handoffs.ts";

export function currentExecution(r: Handoff) {
  return r.executions?.find(e => e.attempt === r.args.attempt);
}

export function savedLaterPermission(r: Handoff, e: PhaseExecution) {
  const workerId = e.attachment?.workerId;
  if (!workerId) return;
  if (e.latePermission?.worker === workerId && e.latePermission.call === e.call) return e.latePermission;
  const blocker = r.acceptances?.find(entry =>
    entry.superseded && entry.run === e.id && entry.attempt === e.attempt &&
    entry.call === e.call && entry.phase === e.phase && entry.child === workerId &&
    entry.blocker?.kind === "permission" && entry.blocker.interactionId)?.blocker;
  if (blocker?.kind === "permission") return blocker;
}
