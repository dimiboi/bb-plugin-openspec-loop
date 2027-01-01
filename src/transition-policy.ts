// The row facts that let a completed phase start its successor: reserve it, dispatch it and grant its worker the
// first clearance. Pure: no I/O, and no clock unless the caller passes `now`.
//
// Each launching action has one ordered list of named facts: advance (reserve the successor), dispatch (send it to BB)
// and clear (grant its worker the first clearance). Every stage of the action evaluates that list as an early refusal,
// within the limits named at `stages`, and the commit evaluates it again on the fresh row. The first fact that refuses
// wins. Entries marked `only` apply to one kind of transition, and entries that `need` an input are skipped at a stage
// that lacks it. Each caller maps the refusing fact to the form it reports (`Forms`).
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

// What a fact can read. `attempt` is the action's subject attempt and `prior` the delegated predecessor.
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
  // A new clearance: a begin while the row records no clearance.
  clearing?: boolean;
  // The interrupted hold that the current attempt was reserved to clear, which `decision` exempts.
  clearingHold?: string;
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

// A grant's launch authority is unproven while the launch is held, or while an inspection's binding of an attempt that
// carries a grant has not been confirmed by the original launch's own read.
export function launchUnconfirmed(e: PhaseExecution) {
  return !!e.launchHeld || (e.continuePhases && !!e.attachment && !e.attachment.confirmed);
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
  decision: ({ row, clearingHold }: Facts) => !!decisionBlockingAttempt(row, clearingHold),
  bound: ({ row }: Facts) => !!row.boundRunId,
  unbound: ({ row }: Facts) => !row.boundRunId,
  "not-reserved": ({ row }: Facts) => row.submission?.state !== "reserved",
  // A recovering dispatch wins only after the reserver's lease ran out.
  lease: ({ row, expired, now }: Facts) => !!expired && row.submission!.leaseUntil > now!,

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
  held: ({ attempt }: Facts) => !!attempt && launchUnconfirmed(attempt),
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

  // The delegated predecessor
  "predecessor-missing": ({ prior }: Facts) => !prior,
  "predecessor-unaccepted": ({ row, prior }: Facts) => !prior || !currentAcceptance(row, prior.id),
  "predecessor-no-grant": ({ prior }: Facts) => !prior?.continuePhases,
  "predecessor-held": ({ prior }: Facts) => !!prior && launchUnconfirmed(prior),
  "predecessor-deleted": ({ prior }: Facts) => !!prior?.workerDeleted,
  "predecessor-cancelled": ({ prior }: Facts) => !!prior?.cancellation,
  "predecessor-not-completed": ({ prior }: Facts) => prior?.completion?.kind !== "completed",
  "predecessor-unobserved": ({ prior }: Facts) => prior?.dispatchObservation?.kind !== "observed",
  "predecessor-no-turn": ({ prior }: Facts) => !prior?.dispatch?.turnId,
  "predecessor-denied": ({ row, prior }: Facts) => !prior || !!savedDenial(row, prior),
};
export type Fact = keyof typeof facts;

export interface Refusal<F extends string = string> { fact: Fact; form: F }
// A caller's map from the refusing fact to the form it reports, with a default for every fact it leaves out.
// `delegatedOtherwise`, when given, is the default for an entry limited to delegated transitions.
export type Forms<F extends string> = { readonly [fact in Fact]?: F } & { readonly otherwise: F; readonly delegatedOtherwise?: F };

// One entry of an action list. `only` limits it to one kind of transition. `needs` names an input without which a stage
// skips it. A `clearing` entry applies only to a new clearance.
interface Item { fact: Fact; only?: Path; needs?: "acceptance" | "input" | "worker"; clearing?: true }
const shared = (...facts: Fact[]): Item[] => facts.map(fact => ({ fact }));
const delegatedFacts = (...facts: Fact[]): Item[] => facts.map(fact => ({ fact, only: "delegated" as const }));

// Advance: the completed run (`run`) reserves its successor. Once `moved` passes, the current attempt is that run.
const advance: readonly Item[] = [
  ...shared("moved", "closed", "unfinished", "quarantined", "intent"),
  // The parent reaches Archive through `transition`, which only escalates, and may advance a failed run with a saved
  // acceptance. For advance the predecessor of `predecessor-no-turn` is the run itself.
  ...delegatedFacts("archive", "not-completed", "no-grant", "revoked", "not-requested", "held", "deleted", "unobserved",
    "predecessor-no-turn"),
  // `not-settled` decides only for a parent, because a delegated transition refuses on `not-completed` first.
  ...shared("stopped", "cancelled", "not-settled", "bound-elsewhere", "decision", "denied"),
  { fact: "acceptance-changed", needs: "acceptance" },
];

// Dispatch: the reserved successor is sent to BB. Entries before `predecessor-missing` are the shared entries, the
// rest the delegated entries.
const dispatchShared = shared("missing", "quarantined", "closed", "stopped", "intent", "bound", "not-reserved", "dispatched",
  "finished", "lease");
const dispatchDelegated = delegatedFacts("predecessor-missing", "predecessor-unaccepted", "not-requested", "revoked",
  "predecessor-no-grant", "predecessor-held", "predecessor-deleted", "predecessor-cancelled", "predecessor-not-completed",
  "predecessor-unobserved", "predecessor-no-turn", "predecessor-denied");
const dispatched = dispatchShared.findIndex(({ fact }) => fact === "dispatched") + 1;

// Clear: the dispatched successor's worker receives its first clearance for the call's attempt and phase. The live-call
// entries apply to every phase call. The clearance entries apply only to a new clearance, so predecessor cleanup or
// deletion never refuses a successor's later calls. An Archive worker keeps calling after its own intent.
const clear: readonly Item[] = [
  ...shared("quarantined", "missing"), { fact: "other-attempt", needs: "input" },
  ...shared("closed", "stopped", "outcome", "unbound"), { fact: "other-phase", needs: "input" },
  { fact: "detached", needs: "worker" }, ...shared("bound-elsewhere", "finished", "cancelled"),
  ...delegatedFacts("not-requested", "revoked", "predecessor-no-grant", "predecessor-held", "predecessor-deleted",
    "predecessor-cancelled", "predecessor-not-completed", "predecessor-unobserved", "predecessor-no-turn", "intent",
    "predecessor-denied").map(item => ({ ...item, clearing: true as const })),
];

function first<F extends string>(list: readonly Item[], s: Facts, forms: Forms<F>): Refusal<F> | undefined {
  for (const { fact, only, needs, clearing } of list) {
    if (only && only !== s.by) continue;
    if (needs && s[needs] === undefined) continue;
    if (clearing && !s.clearing) continue;
    if (facts[fact](s))
      return { fact, form: forms[fact] ?? (only === "delegated" && forms.delegatedOtherwise || forms.otherwise) };
  }
}

// The stages of each action, in the order a launch reaches them, and what each evaluates.
const advanceStages = {
  // `progress` before the parent's inspection, which records completion, attachment, dispatch evidence, denial and
  // deletion. Refusing anything else here would skip that inspection.
  lookup: advance.filter(({ fact }) => fact === "moved" || fact === "closed"),
  // `progress` after inspection. `successor` reads the acceptance after this stage, and a saved denial is left to
  // `successor` and settlement, which report it in their own forms.
  progress: advance.filter(({ fact }) => fact !== "denied" && fact !== "acceptance-changed"),
  // The entry of `resume`, after settlement, with the acceptance `progress` read.
  resume: advance,
  // The reservation commit, on the fresh row.
  reserve: advance,
};
export type AdvanceStage = keyof typeof advanceStages;
// The delegated entries are evaluated only at `delegated-launch`, inside the delegated launch handler. It follows the
// launch gate and the permission-mode read, which record their own outcomes, and saves its refusal as the reserved
// attempt's diagnostic with a hold notice.
const dispatchStages = {
  // Recovery of an expired, never dispatched reservation in `completeUnbound`, as a recovering dispatch.
  unbound: dispatchShared,
  // `launch` in the coordinator, on a fresh read.
  launch: dispatchShared,
  // `launch` in the executor, on the reservation it was given.
  submit: dispatchShared,
  // The same reservation row after the launch gate, the permission-mode read and qualification. `submit` evaluated the
  // shared entries on this row object, and nothing in between writes to it.
  "delegated-launch": dispatchDelegated,
  // The dispatch commit, on the fresh row.
  dispatch: [...dispatchShared.slice(0, dispatched), ...shared("dispatch-recorded"), ...dispatchShared.slice(dispatched),
    ...dispatchDelegated],
};
export type DispatchStage = keyof typeof dispatchStages;
const clearStages = {
  // `live` in the coordinator, on the row the phase call read. The clearance entries apply to a new clearance.
  live: clear,
  // The clearance commit, on the fresh row after `samePhase`. It is reached only for a new clearance.
  clear,
};
export type ClearStage = keyof typeof clearStages;

// The completion trigger keeps its own list. It reads only the attempt and selects a candidate for `progress`.
const trigger = shared("no-grant", "held", "not-completed", "archive", "unobserved", "deleted", "archived");
const find = (r: Handoff, id: string | null | undefined) => r.executions?.find(e => e.id === id);

// The current run of an advance is the completed attempt it names.
export function mayAdvance<F extends string>(row: Handoff, run: string, by: Path, stage: AdvanceStage, forms: Forms<F>,
  acceptance?: Acceptance) {
  return first(advanceStages[stage], { row, by, run, acceptance, attempt: currentExecution(row), prior: find(row, run) }, forms);
}

// `expired` marks a recovering dispatch, which `lease` refuses before the reserver's lease ends at `now`.
export function mayDispatch<F extends string>(row: Handoff, stage: DispatchStage, forms: Forms<F>,
  subject: { attempt?: PhaseExecution; expired?: boolean; now?: number } = {}) {
  const attempt = subject.attempt ?? currentExecution(row);
  return first(dispatchStages[stage], { ...subject, row, attempt, prior: find(row, attempt?.predecessor),
    by: attempt?.trigger === "delegated" ? "delegated" : "parent" }, forms);
}

// `clearing` marks a new clearance at `live`. The commit always evaluates the clearance entries.
export function mayClear<F extends string>(row: Handoff, stage: ClearStage, forms: Forms<F>,
  subject: { input?: Facts["input"]; worker?: string; clearing?: boolean } = {}) {
  const attempt = currentExecution(row);
  return first(clearStages[stage], { ...subject, clearing: stage === "clear" || subject.clearing, row, attempt,
    prior: find(row, attempt?.predecessor), by: attempt?.trigger === "delegated" ? "delegated" : "parent" }, forms);
}

export function mayTrigger(row: Handoff, attempt: PhaseExecution, archivedAt: number | null | undefined) {
  return !first(trigger, { row, by: "delegated", attempt, archivedAt }, { otherwise: "skip" });
}

// Settlement accounts for all work that ran on an attempt. Retirement can settle later activity, but it cannot
// attribute that activity to the single dispatch that authorized a delegated transition. `observation` merges the
// saved dispatch observation with settlement's read.
export function soleDispatch(settled: { observation?: DispatchObservation }) {
  return settled.observation?.kind !== "conflict";
}

// The status projection of a full delivery's grant, in precedence order. Each value is a named part of the advance
// list, evaluated on the current attempt as for a delegated transition. Like `phaseStep`, `decision` exempts the hold
// that the current attempt was reserved to clear. Any completion or diagnostic on the current attempt also suspends, as
// projection-only terms.
type Continuation = "explicit" | "ended" | "revoked" | "suspended" | "granted";
const projection = ([
  ["explicit", ["not-requested"]],
  ["ended", ["closed", "intent", "archive"]],
  ["revoked", ["revoked", "stopped", "cancelled"]],
  ["suspended", ["no-grant", "quarantined", "held", "denied", "decision"]],
] as const).map(([value, part]) => [value, advance.filter(({ fact }) => (part as readonly Fact[]).includes(fact))] as const);
export function continuation(r: Handoff): Continuation {
  const s: Facts = { row: r, by: "delegated", attempt: currentExecution(r), clearingHold: r.args.interrupted?.hold?.id };
  for (const [value, part] of projection) {
    if (first(part, s, { otherwise: value })) return value;
    if (value === "suspended" && (s.attempt?.completion || s.attempt?.diagnostic)) return value;
  }
  return "granted";
}

// The live dispatch of the current attempt. `samePhase` holds it on the read and fresh rows of each phase commit.
export function matchesPhaseDispatch(r: Handoff, proof: LiveDispatch) {
  const attempt = currentExecution(r);
  return !!attempt && !r.closed && !r.ownerStopped && !r.quarantine && !r.outcome &&
    r.boundRunId === proof.runId && !attempt.cancellation && matchesDispatchTarget(attempt, proof);
}
