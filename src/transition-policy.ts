// The row facts that let a completed phase start its successor: reserve it, dispatch it and grant its worker the
// first clearance. Pure: no I/O, and no clock unless the caller passes `now`.
//
// Each boundary is an ordered list of named facts, evaluated in the order the launching code checks them today.
// A boundary returns the first fact that refuses and the form its caller maps that refusal to, or nothing.
// Where a caller interleaves row checks with external reads, its boundary is split into named stages at the same
// points, so that no refusal moves across an external read. Facts marked P or D in the design apply only to parent or
// delegated transitions (`only`). Asymmetries between boundaries are kept exactly as the code had them.
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { Acceptance, Record as Handoff } from "./handoffs.ts";
import type { Phase } from "./phases.ts";
import { currentExecution, governing, pendingRevision, savedDenial } from "./execution-projection.ts";
import { matchesDispatchTarget, type DispatchObservation, type LiveDispatch, type PhaseExecution } from "./execution-record.ts";

export type Path = "parent" | "delegated";

const prose = z.string().regex(/\S/);
const finding = z.strictObject({ location: prose, evidence: prose, expected: prose });
export const destination = z.enum(["next", "iterate", "escalate"]);
export const verdict = z.strictObject({
  destination,
  reason: prose,
  findings: z.array(finding).default([]),
  checks: z.array(z.string()).default([]),
});
type Verdict = z.infer<typeof verdict>;
type Destination = z.infer<typeof destination>;
const allowedDestinations: Record<Phase, readonly Destination[]> = {
  Review: ["next", "iterate", "escalate"],
  Revise: ["next", "escalate"],
  Apply: ["next", "escalate"],
  Verify: ["next", "iterate", "escalate"],
  Archive: ["escalate"],
};
export function transition(phase: Phase, to: Destination): Phase | "escalate" {
  if (to === "escalate") return "escalate";
  const table: Record<Phase, Partial<Record<Destination, Phase>>> = {
    Review: { next: "Apply", iterate: "Revise" },
    Revise: { next: "Review" },
    Apply: { next: "Verify" },
    Verify: { next: "Archive", iterate: "Apply" },
    Archive: {},
  };
  const target = table[phase][to];
  if (!target) throw new Error("The " + phase + " phase does not allow destination " + to + ".");
  return target;
}
export function checkVerdict(phase: Phase, result: Verdict) {
  if (!allowedDestinations[phase].includes(result.destination))
    throw new Error("Invalid " + phase + " outcome: destination " + result.destination + " is not allowed for this phase.");
  if (result.destination === "iterate") {
    if (phase !== "Review" && phase !== "Verify")
      throw new Error("Invalid " + phase + " outcome: only a checker may iterate.");
    if (!result.findings.length)
      throw new Error("Invalid " + phase + " outcome: iterate requires one or more findings.");
    return;
  }
  if (result.destination === "next" && result.findings.length)
    throw new Error("Invalid " + phase + " outcome: next requires zero findings.");
}

export function acceptanceKey(entry: Pick<Acceptance, "call" | "acceptanceId">) {
  return entry.acceptanceId ?? entry.call;
}

export function currentAcceptance(r: Handoff, runId: string) {
  const latest = r.latest;
  const e = r.executions?.find(attempt => attempt.id === runId);
  if (!latest || !e?.attachment || latest.attempt !== e.attempt || latest.call !== e.call ||
      latest.phase !== e.phase || latest.child !== e.attachment.workerId) return;
  const candidates = r.acceptances?.filter(entry => !entry.superseded && entry.run === runId &&
    entry.attempt === e.attempt && entry.call === e.call && entry.phase === e.phase && entry.child === e.attachment!.workerId);
  if (candidates?.length === 1 && acceptanceKey(candidates[0]) === acceptanceKey(latest)) return candidates[0];
}

// What a fact can read. `attempt` is the boundary's subject attempt and `prior` the delegated predecessor.
interface Facts {
  row: Handoff;
  by: Path;
  attempt?: PhaseExecution;
  prior?: PhaseExecution;
  run?: string | null;
  // The acceptance that `progress` read for this advance.
  acceptance?: Acceptance;
  input?: { attempt: string; phase: string };
  worker?: string;
  archivedAt?: number | null;
  expired?: boolean;
  now?: number;
}

type Successor = { refusal: "unaccepted" | "stop" | "denied" | "escalate" | "blocker" | "revision" } |
  { refusal?: never; acceptance: Acceptance; target: Phase };

// The successor that the current run's accepted outcome names, after `progress` found that run current and complete.
// An invalid saved verdict throws.
export function successor(row: Handoff, runId: string): Successor {
  const e = currentExecution(row)!;
  const acceptance = currentAcceptance(row, runId);
  if (!acceptance) return { refusal: "unaccepted" };
  const parsed = verdict.parse(acceptance.result);
  checkVerdict(e.phase, parsed);
  const target = transition(e.phase, parsed.destination);
  if (acceptance.stop) return { refusal: "stop" };
  if (savedDenial(row, e)) return { refusal: "denied" };
  if (target === "escalate") return { refusal: "escalate" };
  // A native Review blocker still lets Review iterate into Revise.
  if (acceptance.blocker && !(target === "Revise" && acceptance.blocker.kind === "native-review")) return { refusal: "blocker" };
  const revision = pendingRevision(row);
  if (revision && !(revision.answer && row.args.revisionId === revision.id && row.revisedDecision === revision.id &&
      (target === "Review" || target === "Revise"))) return { refusal: "revision" };
  return { acceptance, target };
}

export const awaitingOwner = (decision: Handoff["decision"]) => !!decision && !decision.answer;

export function decisionBlockingAttempt(r: Handoff, clearingBaseline?: string) {
  const hold = r.interrupted?.hold;
  if (hold && hold.id !== clearingBaseline) return hold;
  const pending = governing(r).find(d => !d.reserved);
  if (pending) return pending;
  if (awaitingOwner(r.decision)) return r.decision;
}

// Each predicate returns true when its fact refuses the action.
const facts = {
  // The handoff
  "not-requested": ({ row }: Facts) => !row.request.continuePhases,
  revoked: ({ row }: Facts) => !!row.delegationRevoked,
  closed: ({ row }: Facts) => !!row.closed,
  stopped: ({ row }: Facts) => !!row.ownerStopped,
  quarantined: ({ row }: Facts) => !!row.quarantine,
  intent: ({ row }: Facts) => !!row.intent,
  outcome: ({ row }: Facts) => !!row.outcome,
  decision: ({ row }: Facts) => !!decisionBlockingAttempt(row),
  bound: ({ row }: Facts) => !!row.boundRunId,
  unbound: ({ row }: Facts) => !row.boundRunId,
  "not-reserved": ({ row }: Facts) => row.submission?.state !== "reserved",
  // A recovering dispatch wins only after the reserver's lease ran out.
  lease: ({ row, expired, now }: Facts) => !!expired && row.submission!.leaseUntil > now!,
  unexpired: ({ row, now }: Facts) => row.submission!.leaseUntil > now!,

  // The subject attempt
  moved: ({ attempt, run }: Facts) => attempt?.id !== run,
  missing: ({ attempt }: Facts) => !attempt,
  "other-attempt": ({ attempt, input }: Facts) => attempt?.attempt !== input?.attempt,
  "other-phase": ({ attempt, input }: Facts) => attempt?.phase !== input?.phase,
  "bound-elsewhere": ({ row, attempt }: Facts) => row.boundRunId !== attempt?.id,
  detached: ({ attempt, worker }: Facts) => attempt?.attachment?.workerId !== worker,
  unfinished: ({ attempt }: Facts) => !attempt?.completion,
  finished: ({ attempt }: Facts) => !!attempt?.completion,
  "not-completed": ({ attempt }: Facts) => attempt?.completion?.kind !== "completed",
  "not-settled": ({ attempt }: Facts) => !["completed", "failed"].includes(attempt?.completion?.kind as string),
  archive: ({ attempt }: Facts) => attempt?.phase === "Archive",
  "no-grant": ({ attempt }: Facts) => !attempt?.continuePhases,
  held: ({ attempt }: Facts) => !!attempt?.launchHeld,
  deleted: ({ attempt }: Facts) => !!attempt?.workerDeleted,
  // The fresh thread read at the completion trigger, not a saved field.
  archived: ({ archivedAt }: Facts) => archivedAt != null,
  cancelled: ({ attempt }: Facts) => !!attempt?.cancellation,
  denied: ({ row, attempt }: Facts) => !!attempt && !!savedDenial(row, attempt),
  unobserved: ({ attempt }: Facts) => attempt?.dispatchObservation?.kind !== "observed",
  // The executor and the unbound recovery test the timestamp. The dispatch commit tests that one was recorded.
  dispatched: ({ attempt }: Facts) => !!attempt?.dispatchedAt,
  "dispatch-recorded": ({ attempt }: Facts) => attempt?.dispatchedAt !== undefined,
  // The acceptance of the completed run no longer equals the one `progress` read.
  "acceptance-changed": ({ row, run, acceptance }: Facts) => {
    const accepted = currentAcceptance(row, run!);
    return !accepted || !isDeepStrictEqual(accepted, acceptance);
  },
  "not-delegated": ({ row }: Facts) => !row.submission || row.submission.reason !== "advance" || !row.submission.delegated,

  // The delegated predecessor
  "predecessor-missing": ({ prior }: Facts) => !prior,
  "predecessor-unaccepted": ({ row, prior }: Facts) => !prior || !currentAcceptance(row, prior.id),
  "predecessor-no-grant": ({ prior }: Facts) => !prior?.continuePhases,
  "predecessor-held": ({ prior }: Facts) => !!prior?.launchHeld,
  "predecessor-deleted": ({ prior }: Facts) => !!prior?.workerDeleted,
  "predecessor-cancelled": ({ prior }: Facts) => !!prior?.cancellation,
  "predecessor-not-completed": ({ prior }: Facts) => prior?.completion?.kind !== "completed",
  "predecessor-unobserved": ({ prior }: Facts) => prior?.dispatchObservation?.kind !== "observed",
  "predecessor-no-turn": ({ prior }: Facts) => !prior?.dispatch?.turnId,
  "predecessor-denied": ({ row, prior }: Facts) => !prior || !!savedDenial(row, prior),
};
export type Fact = keyof typeof facts;

interface Entry<F extends string> { fact: Fact; form: F; only?: Path }
export interface Refusal<F extends string = string> { fact: Fact; form: F }

function evaluate<F extends string>(list: readonly Entry<F>[], s: Facts): Refusal<F> | undefined {
  for (const { fact, form, only } of list)
    if ((!only || only === s.by) && facts[fact](s)) return { fact, form };
}
const entries = <F extends string>(form: F, list: Fact[], only?: Path): Entry<F>[] =>
  list.map(fact => ({ fact, form, ...(only && { only }) }));

// The delegated fact group. Historical deletion can merge with bookkeeping, so a delegated transition inspects its
// direct predecessor on the committing row.
const delegationFacts = entries("delegation", ["not-requested", "revoked", "predecessor-no-grant", "predecessor-held",
  "predecessor-deleted", "predecessor-cancelled", "predecessor-not-completed"]);
// The row half of the delegated launch checks, which run with the parent's launch gate and workspace reads.
const delegated = [
  ...delegationFacts,
  ...entries("delegated", ["predecessor-unobserved", "predecessor-no-turn", "closed", "stopped", "intent", "quarantined",
    "predecessor-denied"]),
];
const delegatedOnly = <F extends string>(list: Entry<F>[]) => list.map(entry => ({ ...entry, only: "delegated" as const }));

// The design inventory as data. Keys are stages in the order a launch reaches them.
const boundaries = {
  // The fresh-completion filter in the executor's inspection. It selects a candidate. `progress` decides.
  trigger: entries("skip", ["no-grant", "held", "not-completed", "archive", "unobserved", "deleted", "archived"]),
  // `progress` before the parent's inspection.
  lookup: entries("report", ["closed", "moved"]),
  // `progress` after inspection, before the acceptance checks and settlement.
  progress: [
    ...entries("report", ["moved", "closed", "unfinished", "quarantined"]),
    ...entries("report", ["intent", "archive", "not-completed", "no-grant", "revoked", "bound-elsewhere"], "delegated"),
    ...entries("reconcile", ["intent"]),
    ...entries("settle", ["stopped", "cancelled", "not-settled", "decision"]),
  ],
  // `progress` after settlement.
  settled: entries("report", ["stopped", "closed", "moved", "decision"]),
  // The advance form of `resume` on entry.
  resume: [
    ...entries("report", ["moved", "stopped", "denied", "closed"]),
    ...entries("status", ["intent"]),
    ...entries("quarantined", ["quarantined"]),
    ...entries("report", ["decision"]),
  ],
  // The advance form of `resume` after settlement, where the delegated launch checks run.
  "reserve-ready": [
    ...entries("acceptance", ["acceptance-changed"]),
    ...delegatedOnly(delegated),
  ],
  // The reservation commit, on the fresh row.
  reserve: [
    ...entries("moved", ["stopped", "closed", "moved"]),
    ...entries("quarantined", ["quarantined"]),
    ...delegatedOnly(delegationFacts),
  ],
  // `launch` in the coordinator, on a fresh read.
  launch: entries("report", ["closed", "stopped"]),
  // `launch` in the executor, on the reservation it was given.
  submit: entries("skip", ["dispatched", "finished", "not-reserved"]),
  // Recovery of an expired, never dispatched reservation.
  unbound: entries("skip", ["missing", "not-reserved", "unexpired", "dispatched", "finished", "stopped", "closed", "intent"]),
  // The delegated successor before dispatch, on the reservation it was given.
  "delegated-launch": [
    ...entries("predecessor", ["predecessor-missing", "predecessor-unaccepted", "no-grant", "not-delegated"]),
    ...delegated,
  ],
  // The dispatch commit, on the fresh row. The compare runs between `skip` and `delegation`.
  dispatch: [
    ...entries("quarantined", ["quarantined"]),
    ...entries("skip", ["closed", "stopped", "bound", "not-reserved", "lease", "missing", "dispatch-recorded", "finished"]),
    ...delegatedOnly(delegationFacts),
  ],
  // `live` in the coordinator, for every phase call.
  live: [
    ...entries("quarantined", ["quarantined"]),
    ...entries("unbound", ["missing", "other-attempt", "closed", "stopped", "outcome", "unbound"]),
    ...entries("phase", ["other-phase"]),
  ],
  // `live` in the executor, before its BB reads.
  attached: entries("detached", ["closed", "stopped", "quarantined", "detached", "bound-elsewhere", "finished", "cancelled"]),
  // A new clearance, where the delegated launch checks run.
  "clear-ready": delegatedOnly(delegated),
  // The clearance commit, on the fresh row, after `matchesPhaseDispatch` held for the read and fresh rows.
  clear: delegatedOnly(delegationFacts),
} satisfies { [stage: string]: Entry<string>[] };
export type Boundary = keyof typeof boundaries;
type Form<B extends Boundary> = (typeof boundaries)[B][number]["form"];

function check<B extends Boundary>(boundary: B, s: Facts) {
  return evaluate(boundaries[boundary] as Entry<Form<B>>[], s);
}
const find = (r: Handoff, id: string | null | undefined) => r.executions?.find(e => e.id === id);

// The delegated fact group alone, for the delegated successor that names `predecessor`.
export function delegation(row: Handoff, predecessor: string | null) {
  return evaluate(delegationFacts, { row, by: "delegated", prior: find(row, predecessor) });
}

// The current run of an advance is the completed attempt it names.
export function mayAdvance<B extends "lookup" | "progress" | "settled" | "resume" | "reserve-ready" | "reserve">(
  row: Handoff, run: string, by: Path, boundary: B, acceptance?: Acceptance) {
  return check(boundary, { row, by, run, acceptance, attempt: currentExecution(row), prior: find(row, run) });
}

export function mayDispatch<B extends "launch" | "submit" | "unbound" | "delegated-launch" | "dispatch">(
  row: Handoff, boundary: B, subject: { attempt?: PhaseExecution; expired?: boolean; now?: number } = {}) {
  const attempt = subject.attempt ?? currentExecution(row);
  return check(boundary, { ...subject, row, attempt, prior: find(row, attempt?.predecessor),
    by: attempt?.trigger === "delegated" ? "delegated" : "parent" });
}

export function mayClear<B extends "live" | "attached" | "clear-ready" | "clear">(
  row: Handoff, boundary: B, subject: { attempt?: PhaseExecution; input?: Facts["input"]; worker?: string } = {}) {
  const attempt = subject.attempt ?? currentExecution(row);
  return check(boundary, { ...subject, row, attempt, prior: find(row, attempt?.predecessor),
    by: attempt?.trigger === "delegated" ? "delegated" : "parent" });
}

export function mayTrigger(row: Handoff, attempt: PhaseExecution, archivedAt: number | null | undefined) {
  return !check("trigger", { row, by: "delegated", attempt, archivedAt });
}

// Settlement accounts for all work that ran on an attempt. Retirement can settle later activity, but it cannot
// attribute that activity to the single dispatch that authorized a delegated transition. `observation` merges the
// saved dispatch observation with settlement's read.
export function soleDispatch(settled: { observation?: DispatchObservation }) {
  return settled.observation?.kind !== "conflict";
}

// The status projection of a full delivery's grant. Its terms share the launching fact predicates where they are
// identical. Any completion, launch hold or diagnostic on the current attempt and any unreserved decision are
// projection-only terms, so the reported value can differ from what a launching boundary would decide.
export function continuation(r: Handoff): "explicit" | "ended" | "revoked" | "suspended" | "granted" {
  const s: Facts = { row: r, by: "delegated", attempt: currentExecution(r) };
  const active = s.attempt;
  if (facts["not-requested"](s)) return "explicit";
  if (facts.closed(s) || facts.intent(s) || facts.archive(s)) return "ended";
  if (facts.revoked(s) || facts.stopped(s) || facts.cancelled(s)) return "revoked";
  if (facts["no-grant"](s) || facts.quarantined(s) || active?.completion || active?.launchHeld || active?.diagnostic ||
      facts.denied(s) || r.decisions?.some(d => !d.reserved)) return "suspended";
  return "granted";
}

// The live dispatch of the current attempt. `samePhase` holds it on the read and fresh rows of each phase commit.
export function matchesPhaseDispatch(r: Handoff, proof: LiveDispatch) {
  const attempt = currentExecution(r);
  return !!attempt && !r.closed && !r.ownerStopped && !r.quarantine && !r.outcome &&
    r.boundRunId === proof.runId && !attempt.cancellation && matchesDispatchTarget(attempt, proof);
}
