import type { Record } from "./handoffs.ts";

// Delays before the first, second and third automatic recovery successor. Type-only imports keep this file browser-safe.
export const recoveryDelays = [60_000, 5 * 60_000, 30 * 60_000];

export type RecoveryState = "running" | "waiting" | "scheduled" | "owner-action" | "quarantined" | "stopped" | "none";
export const unavailable = "unavailable";
export interface RecoverySummary {
  state: RecoveryState;
  cause: string;
  checkpoint: { phase: string; fingerprint: string } | typeof unavailable;
  budget: { used: number; remaining: number };
  // Milliseconds since the epoch of the due time or next check.
  next: number | typeof unavailable;
  protected: { checkout: string; change: string; archiveHold: boolean };
  action: string;
}

// Derived from saved handoff fields only. It calls nothing, so repeated reads dispatch nothing and spend no budget.
export function recoverySummary(r: Record): RecoverySummary {
  const used = r.recoveryBudget?.used ?? 0;
  // A handoff without the recovery policy has no automatic successors to spend.
  const budget = { used, remaining: r.args.recovery ? Math.max(0, recoveryDelays.length - used) : 0 };
  const deferral = r.workflowId ? r.automatic?.find(s => s.kind === "deferral" && s.confirmed && s.run === r.workflowId) : undefined;
  const resume = "bb openspec-loop resume " + r.id + " --json";
  let state: RecoveryState = "running";
  let cause: string = unavailable;
  let next: RecoverySummary["next"] = r.reconciliation?.nextCheckAt ?? unavailable;
  let action: string = unavailable;
  if (r.closed) state = "none";
  else if (r.quarantine) {
    state = "quarantined"; cause = "quarantine: " + r.quarantine.reason;
    action = r.quarantine.restored ? resume : r.quarantine.recheck.command;
  } else if (r.decision && !r.decision.answer && !r.decision.automatic) { state = "owner-action"; cause = "decision"; }
  else if (r.ownerStopped || r.cancellation) { state = "stopped"; cause = r.ownerStopped ? "ownerStopped" : "cancellation"; }
  else if (r.rejectedResume) { state = "owner-action"; cause = "rejectedResume"; }
  else if (deferral) {
    cause = "Retry deferred for " + deferral.signal;
    if (budget.remaining > 0) { state = "scheduled"; if (deferral.dueAt !== undefined) next = deferral.dueAt; }
    else { state = "owner-action"; next = unavailable; }
  } else if (r.reconciliation) { state = "waiting"; cause = "reconciliation"; }
  else if (!r.workflowId) { state = "waiting"; cause = "submission"; }
  return {
    state, cause, budget, next, action,
    checkpoint: r.latest ? { phase: r.latest.phase, fingerprint: r.latest.fingerprint } : unavailable,
    protected: { checkout: r.workspace.checkout, change: r.request.change, archiveHold: !!r.intent },
  };
}

// Status only: live advice, computed from stock history, decides state, next check and action when it disagrees with the saved record.
export function adviseRecovery(saved: RecoverySummary,
  advice: { kind: string; command?: string; dueAt?: number } | undefined): RecoverySummary {
  if (!advice || saved.state === "quarantined" || saved.state === "none") return saved;
  // Advice with no command, such as an ineligible Verify's blocker, leaves the action unavailable.
  const out = { ...saved, action: advice.command ?? saved.action };
  if (saved.state === "stopped") return out;
  if (advice.kind === "scheduled") return { ...out, state: "scheduled", next: advice.dueAt ?? saved.next };
  // A due advance is not scheduled in the future: it waits for the background pass or the parent.
  if (advice.kind === "advance") return { ...out, state: "waiting" };
  if (advice.kind === "resume") return { ...out, state: "owner-action", next: unavailable };
  // A terminal Verify that needs the owner: verify-only, missing-exit or blocked.
  return { ...out, state: "owner-action", cause: saved.cause === unavailable ? advice.kind : saved.cause, next: unavailable };
}

// Card lines: saved facts only, with no raw errors and no identifier beyond the handoff in the action.
export function recoveryLines(s: RecoverySummary): string[] {
  if (s.state === "running" || s.state === "none") return [];
  return [
    "Recovery: " + s.state + (s.cause === unavailable ? "" : " (" + s.cause + ")"),
    "Checkpoint: " + (s.checkpoint === unavailable ? unavailable : s.checkpoint.phase),
    "Next check: " + (s.next === unavailable ? unavailable : new Date(s.next).toISOString()),
    "Recovery budget: " + s.budget.used + " used, " + s.budget.remaining + " left",
    "Action: " + s.action,
  ];
}
