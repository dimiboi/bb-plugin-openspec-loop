import type { Proposal } from "./decision-contract.ts";
import type { Phase } from "./phases.ts";
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, normalize, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi, PluginInteractionCancelReason } from "@get-bb/plugin-sdk";
import type { Selections } from "./phase-skills.ts";
import { sameWorkspace, type Workspace, type Handoff, type Evidence, type ClaimKeys, type ProcessIdentity } from "./host-contract.ts";
import type { ArchiveIntent, reconcile } from "./native-closeout.ts";
import type { PhasePreferences } from "./phase-preferences.ts";
import {
  completedWithoutDispatch, currentExecution, neverDispatched, reserveExecution,
  type LiveDispatch, type PhaseExecution,
} from "./execution-record.ts";
import { matchesPhaseDispatch, mayAdvance, mayClear, mayDispatch, type Forms, type Path } from "./transition-policy.ts";
import type { PermissionMode } from "./workflow-selection.ts";

export { matchesPhaseDispatch };

export interface Request {
  continuePhases?: boolean;
  change: string;
  checkout?: string;
  store?: string;
}
export interface Preparation {
  id: string;
  owner: string;
  projectId: string;
  environmentId: string;
  hostId: string;
  workspace: Workspace;
  request: Request;
  brief: string;
  reservedAt: number;
  planIdentity: string | null;
  released?: boolean;
  releasedAt?: number;
  promoted?: boolean;
  staleRelease?: StaleRelease;
  // Stale releases that cleared this preparation's way, carried onto the handoff it becomes.
  automatic?: AutomaticStep[];
}
interface StaleRelease {
  reason: string;
  by: string;
  at: number;
  // The last accepted phase, kept for the stale release report.
  phase?: string | null;
}
// A stale claim that a start released before it could continue.
export class ClaimConflict extends Error {
  kind: "handoff" | "preparation";
  id: string;
  constructor(message: string, kind: "handoff" | "preparation", id: string) {
    super(message);
    this.name = "ClaimConflict";
    this.kind = kind;
    this.id = id;
  }
}
export class EvidenceConflict extends Error {}
// The forms in which the reservation commit reports each refusing fact of the advance list. A fact the commit reported
// before the lists were shared keeps that form, and every other fact gets the compare's conflict (`changed`).
const reserveMoved = { stopped: "moved", closed: "moved", moved: "moved", quarantined: "quarantined" } as const;
export const reserveForms = {
  parent: { ...reserveMoved, otherwise: "changed" },
  delegated: { ...reserveMoved, "not-requested": "delegation", revoked: "delegation", "no-grant": "delegation",
    held: "delegation", deleted: "delegation", cancelled: "delegation", "not-completed": "delegation", otherwise: "changed" },
} satisfies { [path in Path]: Forms<string> };
// The forms of the dispatch commit. The delegation facts are raised only after the compare passes, and every other fact
// returns nothing, which is the compare's form.
export const dispatchCommitForms = {
  quarantined: "quarantined", "not-requested": "delegation", revoked: "delegation", "predecessor-no-grant": "delegation",
  "predecessor-held": "delegation", "predecessor-deleted": "delegation", "predecessor-cancelled": "delegation",
  "predecessor-not-completed": "delegation", otherwise: "skip",
} satisfies Forms<string>;
// The forms of the clearance commit: the delegation facts it checked before the lists were shared, and the compare's
// conflict (`changed`) for every other fact.
export const clearCommitForms = {
  "not-requested": "delegation", revoked: "delegation", "predecessor-no-grant": "delegation", "predecessor-held": "delegation",
  "predecessor-deleted": "delegation", "predecessor-cancelled": "delegation", "predecessor-not-completed": "delegation",
  otherwise: "changed",
} satisfies Forms<string>;
type Outcome = Awaited<ReturnType<typeof reconcile>>;
export interface OwnerDecision {
  id: string;
  kind?: "routine" | "scope" | "permission";
  question: string;
  evidence: string;
  consequence: string;
  planRevision: boolean;
  answer?: string;
}
export type Authority = "parent" | "human";
export interface DecisionOpening {
  opening: string;
  openedAt: number;
  endedAt?: number;
  outcome?: "cancelled" | "interrupted" | "invalid" | "received";
  reason?: PluginInteractionCancelReason;
  response?: {
    receipt: string;
    receivedAt: number;
    source: "composer";
    option?: Proposal["options"][number];
    text?: string;
  };
}
export interface Interpretation { receipt?: string; opening?: string; clarification?: string; interpretation?: string }
export type Answer = OwnerDecision & Interpretation & { answer: string; source: Authority; answeredAt: number };
export type Operation = "continue" | "revise";
export interface DecisionResume {
  attempt: string;
  decisions: string[];
  operation: Operation;
  afterStop?: boolean;
}
type DecisionLink = { run: string; attempt: string; call: string; at: number };
export interface DecisionRecord extends OwnerDecision, Interpretation {
  binding: string;
  presentations?: (Proposal & { openings: DecisionOpening[] })[];
  handoff: string;
  run: string;
  attempt: string;
  call: string;
  phase: Phase;
  origin: "worker" | "parent" | "drift";
  required: Authority;
  openedAt: number;
  elevatedAt?: number;
  fingerprint?: string;
  source?: Authority;
  answeredAt?: number;
  operation?: Operation;
  reserved?: DecisionLink;
  delivered?: DecisionLink;
}
export interface DecisionSource {
  checkerRestart?: "Review" | "Verify";
  fromRequest?: string;
  fromBlocker?: string;
  fromReview?: string;
  interruptedWriter?: Pick<Interrupted, "phase" | "call">;
  adoption?: { fingerprint: string; explanation?: string };
  firstBlock?: string;
  retryBlock?: string;
  question?: string;
  consequence?: string;
  finding?: Pick<OwnerDecision, "question" | "evidence" | "consequence">;
  evidence?: string;
}
export type Rechecks = { [stage in "Review" | "Verify"]?: { verdict: Acceptance; previous?: Acceptance[]; repairs: Acceptance[] } };
export interface VerifyCheckpoint {
  fingerprint: string;
  historyDigest: string;
}
interface EvidenceEntry {
  attempt: string;
  call: string;
  acceptanceId?: string;
  result: unknown;
  meaning?: string;
  full: string;
}
export type EvidenceRecord = { [phase: string]: EvidenceEntry };
interface ReleaseStep {
  kind: "stale-release";
  reason: string;
  // The handoff or preparation that was released.
  released: string;
  at: number;
}
export type AutomaticStep = ReleaseStep;
export interface ProcessEntry {
  pid: number;
  label?: string;
}
export interface Interrupted {
  phase: "Review" | "Revise" | "Apply";
  call: string;
  worker?: string;
  grant?: Writer;
  trusted?: Evidence;
  before?: Evidence;
  hold?: OwnerDecision;
}
export interface Submission {
  handoff: string;
  attempt: string;
  entry: "review" | "revise" | "apply" | "verify" | "archive";
  verifyCheckpoint?: VerifyCheckpoint;
  binding?: string;
  change: string;
  workspace: Workspace;
  skills: Selections;
  phaseModels: PhasePreferences;
  prior?: unknown;
  decision?: Answer;
  answers?: Answer[];
  revisionId?: string;
  rechecks?: Rechecks;
  interrupted?: Interrupted;
  evidence?: EvidenceRecord;
}
// The durable journal of one launch. Only the transaction that moves `reserved` to `dispatching` may send.
type Reservation = { reason: "start" } | { reason: "advance"; delegated?: true } |
  { reason: "resume"; resumeForm: "ordinary" | "verify-only" | "decision"; resumeFingerprint?: string };
type SubmissionJournal = Reservation & {
  version: 1;
  state: "reserved" | "dispatching" | "acknowledged" | "bound";
  leaseUntil: number;
};
// How long the reserving invocation alone may dispatch.
const reservationLease = 60_000;

export function reserveAttempt(r: Record, phase: Phase, reservation: Reservation) {
  const attempt = reserveExecution(r, phase, reservation.reason === "advance" && reservation.delegated ? "delegated" : reservation.reason);
  (r.executions ??= []).push(attempt);
  r.submission = { ...reservation, version: 1, state: "reserved", leaseUntil: Date.now() + reservationLease };
}

export function bind(v: Record, runId: string) {
  v.boundRunId = runId;
  if (v.submission) v.submission.state = "bound";
}
export interface Writer {
  run: string;
  attempt: string;
  call: string;
  child: string;
  phase: string;
  processes?: ProcessEntry[];
}
export interface Acceptance {
  at?: number;
  run: string;
  attempt: string;
  call: string;
  // The first acceptance uses the call ID. A later submission needs its own reference.
  acceptanceId?: string;
  // A later blocked report kept as evidence without superseding the authoritative result.
  superseded?: true;
  child: string;
  phase: string;
  fingerprint: string;
  meaning?: string;
  result: unknown;
  blocker?: PermissionBlocker |
    { kind: "native-review" | "native-archive" | "decision" | "revision" | "checker-progress"; evidence: string };
  // Provenance for the worker view of a revision or Review decision blocker. A pending revision has no new source.
  revision?: { id: string; source?: "requested" | "blocker" | "review"; firstBlock?: string };
  pendingDecisionId?: string;
  requested?: Omit<OwnerDecision, "id" | "answer">;
  stop?: true;
}
export interface PermissionBlocker {
  kind: "permission";
  evidence: string;
  denied?: boolean;
  interactionId?: string;
  worker?: string;
  call?: string;
}
export interface Record {
  id: string;
  owner: string;
  projectId: string;
  environmentId: string;
  hostId: string;
  workspace: Workspace;
  request: Request;
  skills: Selections;
  args: Submission;
  reservedAt: number;
  predecessor: string | null;
  boundRunId?: string;
  submission?: SubmissionJournal;
  executions?: PhaseExecution[];
  // The exact error a worker's refused begin received. A diagnostic only: it carries no clearance, grant or verdict.
  beginRefusal?: { attempt: string; phase: string; call: string; worker: string; error: string; at: number };
  admitted: Handoff;
  revisedDecision?: string;
  reviewedDecision?: string;
  // The interrupted call whose partial work no accepted Apply has accounted for yet. The attempt's args carry a copy.
  interrupted?: Interrupted;
  // The change files as first admitted, for comparison when a later revision changes the plan.
  approved?: { path: string; content: string }[];
  reviewed?: Evidence;
  // Drift baseline while an authorized plan correction has invalidated Review.
  revisionBaseline?: Evidence;
  returns?: Partial<{ [phase in Phase]: { call: string; fingerprint: string; operation: Operation; work: string }[] }>;
  // The accepted clean Verify, which Archive needs in whatever attempt it continues.
  verified?: Evidence;
  checks?: string[];
  assessed?: ArchiveIntent;
  intent?: ArchiveIntent;
  nativePid?: number;
  nativeProcess?: ProcessIdentity;
  outcome?: Outcome;
  closed?: boolean;
  closedAt?: number;
  staleRelease?: StaleRelease;
  ownerClosure?: {
    kind: "closed" | "abandoned-unbound";
    reason?: string;
    phase: string | null;
    callId?: string | null;
    child: string | null;
  };
  started?: boolean;
  applied?: Evidence;
  writerEvidence: { grants: Writer[] };
  latest?: Omit<Acceptance, "run"> & {
    at?: number;
  };
  // Exact results and blocked resubmissions in acceptance order, retained with this handoff.
  acceptances?: Acceptance[];
  // Each checker's last findings round. `repaired` is set once a writer accepted a repair after those findings.
  progress?: { [stage in "Review" | "Verify"]?: { rounds: number; fingerprint: string; repaired: boolean } };
  evidence?: EvidenceRecord;
  automatic?: AutomaticStep[];
  ownerStopped?: boolean;
  delegationRevoked?: true;
  // A delivery whose outcome Loop cannot resolve. Written alone and never compared. It blocks every
  // automatic path and stale release until `restored` exact evidence lets an explicit owner resume reactivate delivery.
  quarantine?: { at: number; reason: "ambiguous-dispatch" | "conflicting-identity"; missing: string[];
    recheck: { command: string; instruction: string }; restored?: { at: number; evidence: string } };
  clearance?: {
    child: string;
    phase: string;
    call: string;
    before: Evidence;
    original?: Evidence;
    opened?: boolean;
    processes?: ProcessEntry[];
  };
  decision?: OwnerDecision;
  decisions?: DecisionRecord[];
  decisionSources?: { [id: string]: DecisionSource };
  answers?: Answer[];
  inspection?: Outcome;
}
// Closed handoffs are deleted this long after they close.
const retention = 30 * 24 * 60 * 60 * 1000;
const abandoned = "Owner abandoned unbound submission. Submission outcome unknown.";
export function isAbandoned(r: Record) {
  return r.closed === true && r.ownerClosure?.kind === "abandoned-unbound" &&
    r.ownerClosure.phase === null && r.ownerClosure.child === null;
}

function hasExecutionEvidence(r: Record) {
  return !!(r.clearance || r.latest ||
    r.started || r.revisedDecision || r.reviewedDecision || r.reviewed || r.applied || r.decision ||
    r.answers?.length || r.verified || r.checks?.length || r.assessed || r.intent || r.nativePid ||
    r.outcome || r.inspection || r.ownerClosure || r.writerEvidence.grants.length);
}
export type Store = ReturnType<typeof openHandoffs>;
export function openHandoffs(db: ReturnType<BbPluginApi["storage"]["database"]>, onChange?: (owner: string, runId?: string) => void) {
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_handoffs (id TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_preparations (id TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_archive_holds (host TEXT, root TEXT, handoff TEXT NOT NULL, intent TEXT NOT NULL, PRIMARY KEY(host,root));
    CREATE TABLE IF NOT EXISTS workflow_root_generations (host TEXT, root TEXT, generation INTEGER NOT NULL, PRIMARY KEY(host,root))`);
  const parse = (row: { body: string }) => JSON.parse(row.body) as Record;
  const openRows = () =>
    (db.prepare("SELECT body FROM workflow_handoffs WHERE coalesce(json_extract(body,'$.closed'),0)<>1 ORDER BY rowid DESC")
      .all() as { body: string }[]).map(parse);
  const preparations = () => (db.prepare("SELECT body FROM workflow_preparations ORDER BY rowid DESC").all() as { body: string }[])
    .map(row => JSON.parse(row.body) as Preparation);
  const activePreparations = () => (db.prepare(`SELECT body FROM workflow_preparations
    WHERE coalesce(json_extract(body,'$.released'),0)<>1 AND coalesce(json_extract(body,'$.promoted'),0)<>1
    ORDER BY rowid DESC`).all() as { body: string }[]).map(row => JSON.parse(row.body) as Preparation);
  const preparation = (id: string) => {
    const row = db.prepare("SELECT body FROM workflow_preparations WHERE id=?").get(id) as { body: string } | undefined;
    return row ? JSON.parse(row.body) as Preparation : undefined;
  };
  // Every write of a row goes through here, so the owner's card refreshes whichever path saved it.
  const write = (table: "workflow_handoffs" | "workflow_preparations", id: string, owner: string, body: string, runId?: string) => {
    const before = db.prepare(`SELECT json_extract(body,'$.owner') AS owner FROM ${table} WHERE id=?`).get(id) as
      { owner: string } | undefined;
    const result = db.prepare(`INSERT INTO ${table} VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`).run(id, body);
    if (before && before.owner !== owner) onChange?.(before.owner);
    onChange?.(owner, runId);
    return result;
  };
  const savePreparation = (p: Preparation) => write("workflow_preparations", p.id, p.owner, JSON.stringify(p));
  const latest = (owner: string) => {
    const row = db.prepare("SELECT body FROM workflow_handoffs WHERE json_extract(body,'$.owner')=? ORDER BY rowid DESC LIMIT 1")
      .get(owner) as { body: string } | undefined;
    return row && parse(row);
  };
  // Rows without closedAt never match, and a hold keeps its handoff.
  const prune = () => {
    const removed = db.prepare(`DELETE FROM workflow_handoffs WHERE json_extract(body,'$.closed')=1
      AND json_extract(body,'$.closedAt')<? AND id NOT IN (SELECT handoff FROM workflow_archive_holds)
      RETURNING json_extract(body,'$.owner') AS owner`)
      .all(Date.now() - retention) as { owner: string }[];
    for (const owner of new Set(removed.map(row => row.owner))) onChange?.(owner);
    db.prepare(`DELETE FROM workflow_preparations WHERE
      (json_extract(body,'$.released')=1 AND json_extract(body,'$.releasedAt')<?)
      OR (json_extract(body,'$.promoted')=1 AND id NOT IN (SELECT id FROM workflow_handoffs))`)
      .run(Date.now() - retention);
  };
  prune();
  const advance = (r: Pick<Record, "hostId" | "workspace">) =>
    db.prepare(`INSERT INTO workflow_root_generations VALUES (?,?,1)
      ON CONFLICT(host,root) DO UPDATE SET generation=generation+1`).run(r.hostId, r.workspace.planningRoot);
  const find = (id: string) => {
    const row = db
      .prepare(`SELECT body FROM workflow_handoffs WHERE id=? OR EXISTS
        (SELECT 1 FROM json_each(body,'$.executions') WHERE json_extract(value,'$.id')=?)`)
      .get(id, id) as { body: string } | undefined;
    return row && parse(row);
  };
  const get = (id: string) => {
    const record = find(id);
    if (!record) throw new Error("Unknown Loop handoff " + id);
    return record;
  };
  const save = (record: Record, runId = currentExecution(record)?.id) =>
    write("workflow_handoffs", record.id, record.owner, JSON.stringify(record), runId);
  const execution = (id: string) => {
    const handoff = find(id);
    const attempt = handoff?.executions?.find(e => e.id === id);
    return handoff && attempt ? { handoff, attempt } : undefined;
  };
  const archiveHold = (host: string, root: string) =>
    db.prepare("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?")
      .get(host, root) as { handoff: string; intent: string } | undefined;
  function conflict(resource: string, id: string, owner: string, kind: "handoff" | "preparation" = "handoff"): never {
    throw new ClaimConflict(resource + " is claimed by " + id + ", owning parent " + owner +
      ". In that parent, run bb openspec-loop status " + id + " --json.", kind, id);
  }
  function peer(host: string, root: string, id?: string) {
    const hold = archiveHold(host, root);
    if (hold && hold.handoff !== id)
      conflict("Archive intent " + hold.intent + " at " + root, hold.handoff, get(hold.handoff).owner);
  }
  // True when no path of `a` equals, contains or lies inside any path of `b`. Every path must be absolute, nonblank
  // and already in normalize form, because the transaction cannot resolve aliases itself.
  function independent(a: Workspace, b: Workspace) {
    const paths = (w: Workspace) => [w.checkout, w.changeDir, w.planningRoot];
    const valid = (x: unknown) => typeof x === "string" && x.trim() !== "" && isAbsolute(x) && normalize(x) === x;
    if (![...paths(a), ...paths(b)].every(valid)) return false;
    const related = (x: string, y: string) => {
      const rel = relative(x, y);
      return rel === "" || (rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel));
    };
    return !paths(a).some(x => paths(b).some(y => related(x, y) || related(y, x)));
  }
  function sameOptions(a: Request, b: Request) {
    return a.change === b.change && a.store === b.store;
  }
  function existing(owner: string, request: Request, identity?:
    { hostId: string; workspace: Workspace } | { hostId?: string; keys?: ClaimKeys }) {
    const host = identity?.hostId;
    const workspace = identity && "workspace" in identity ? identity.workspace : undefined;
    const keys = workspace ?? (identity && "keys" in identity ? identity.keys : undefined) ?? {};
    const open = openRows();
    const owned = open.filter(r => r.owner === owner);
    for (const o of owned) {
      if (!sameOptions(o.request, request)) continue;
      if (o.request.checkout === request.checkout) return o;
      if (o.request.checkout && request.checkout) {
        if (!identity) return;
        if (host && host === o.hostId && workspace?.checkout && workspace.planningRoot && workspace.changeDir &&
            sameWorkspace(o.workspace, workspace)) return o;
      }
    }
    // A quarantined record does not block the parent's other delivery, unless the identified admission cannot prove
    // the new workspace independent of it. The identity-less replay probe never raises a conflict for it.
    for (const o of owned)
      if (!o.quarantine || (workspace && !(host === o.hostId && independent(o.workspace, workspace))))
        conflict("Parent " + owner, o.id, owner);
    for (const other of open) {
      if (other.hostId !== host) continue;
      if (keys.checkout && keys.checkout === other.workspace.checkout)
        conflict("Checkout " + keys.checkout, other.id, other.owner);
      if (keys.changeDir && keys.changeDir === other.workspace.changeDir)
        conflict("Active change " + keys.changeDir, other.id, other.owner);
    }
    for (const p of activePreparations()) {
      if (p.owner === owner) {
        if (sameOptions(p.request, request) && (!workspace || (p.hostId === host && sameWorkspace(p.workspace, workspace)))) continue;
        conflict("Parent " + owner, p.id, p.owner, "preparation");
      }
      if (p.hostId !== host) continue;
      if (keys.checkout && keys.checkout === p.workspace.checkout)
        conflict("Checkout " + keys.checkout, p.id, p.owner, "preparation");
      if (keys.changeDir && keys.changeDir === p.workspace.changeDir)
        conflict("Active change " + keys.changeDir, p.id, p.owner, "preparation");
    }
    if (host && keys.planningRoot) peer(host, keys.planningRoot);
  }
  const create = db.transaction(
    (
      target: Pick<
        Record,
        "hostId" | "owner" | "projectId" | "environmentId" | "workspace" | "admitted" | "skills"
      >,
      request: Request,
      phaseModels: PhasePreferences,
      expectedPreparation?: Preparation,
      released: AutomaticStep[] = [],
    ) => {
      prune();
      const previous = existing(target.owner, request, target);
      if (previous) return { record: previous, submit: false };
      const pending = activePreparations().find(p => p.owner === target.owner);
      if (pending || expectedPreparation) {
        if (!pending || !expectedPreparation || !isDeepStrictEqual(pending, expectedPreparation) ||
            !sameWorkspace(pending.workspace, target.workspace) || pending.hostId !== target.hostId ||
            pending.projectId !== target.projectId || pending.environmentId !== target.environmentId ||
            (pending.planIdentity !== null && pending.planIdentity !== target.admitted.identity))
          throw new Error("Planning preparation changed during admission. Retry start from the pinned parent.");
      }
      const id = pending?.id ?? randomUUID();
      const steps = [...(pending?.automatic ?? []), ...released];
      const r: Record = {
        ...target,
        id,
        request,
        reservedAt: Date.now(),
        predecessor: null,
        writerEvidence: { grants: [] },
        ...(steps.length && { automatic: steps }),
        args: {
          handoff: id,
          attempt: randomUUID(),
          change: request.change,
          workspace: target.workspace,
          skills: target.skills,
          phaseModels,
          entry: "review",
        },
      };
      reserveAttempt(r, "Review", { reason: "start" });
      save(r);
      if (pending) savePreparation({ ...pending, promoted: true });
      return { record: r, submit: true };
    },
  );
  // Quarantine has operation-specific guards. Historical updates can merge worker deletion
  // alongside notice and cleanup. matchesDispatchTarget checks deletion for the exact live action.
  function sameRow(row: Record, expected: Record, options?: {
    allowTeardownWitness?: boolean; allowStop?: boolean;
  }) {
    const bare = (r: Record) => {
      const c = JSON.parse(JSON.stringify(r)) as Record;
      delete c.quarantine;
      if (options?.allowStop) delete c.ownerStopped;
      for (const attempt of c.executions ?? []) {
        if (options?.allowTeardownWitness) delete attempt.deletionProof;
        delete attempt.notice;
        delete attempt.holdNotice;
        delete attempt.cleanup;
        delete attempt.workerDeleted;
      }
      return c;
    };
    return isDeepStrictEqual(bare(row), bare(expected));
  }

  function evidenceChanged(expected: Record) {
    return new EvidenceConflict("Loop evidence changed concurrently for " + expected.id + ". Inspect the current handoff.");
  }
  function current(expected: Record, r = get(expected.id)) {
    if (!sameRow(r, expected)) throw evidenceChanged(expected);
    return r;
  }

  function samePhase(r: Record, expected: Record, proof: LiveDispatch) {
    if (!matchesPhaseDispatch(expected, proof) || !matchesPhaseDispatch(r, proof)) return false;
    const { dispatch, dispatchObservation } = currentExecution(r)!;
    // Both observations agree with the fresh proof. Compare the remaining handoff inputs normally.
    const executions = expected.executions?.map(e => e.id === proof.runId ? { ...e, dispatch, dispatchObservation } : e);
    return sameRow(r, { ...expected, executions });
  }
  function currentPhase(expected: Record, proof: LiveDispatch) {
    const r = get(expected.id);
    if (!samePhase(r, expected, proof)) throw evidenceChanged(expected);
    return r;
  }

  function writeChecked<T>(read: () => Record, fn: (r: Record) => T) {
    return db
      .transaction(() => {
        const r = read();
        peer(r.hostId, r.workspace.planningRoot, r.id);
        const result = fn(r);
        save(r);
        return result;
      })
      .immediate();
  }
  function update<T>(expected: Record, fn: (r: Record) => T) {
    return writeChecked(() => current(expected), fn);
  }
  function updatePhase<T>(expected: Record, proof: LiveDispatch, fn: (r: Record) => T) {
    return writeChecked(() => currentPhase(expected, proof), fn);
  }
  // A new clearance. `currentPhase` holds the live dispatch on the read and fresh rows, then the policy decides on the
  // fresh row, for the call's attempt and phase and the proof's worker, before `change` records the grant.
  function grantClearance<T>(expected: Record, proof: LiveDispatch, input: { attempt: string; phase: string },
    change: (r: Record) => T) {
    return updatePhase(expected, proof, r => {
      const refusal = mayClear(r, "clear", clearCommitForms, { input, worker: proof.workerId });
      if (refusal?.form === "delegation") throw new EvidenceConflict("No current delegation from " + currentExecution(r)!.predecessor);
      if (refusal) throw evidenceChanged(expected);
      return change(r);
    });
  }
  // The advance reservation. An advance acts only on the completed run it was authorized for: a stop or successor
  // that landed meanwhile wins. The policy decides on the fresh row, after the compare, before `change` reserves the
  // successor.
  function reserveAdvance<T>(expected: Record, run: string, by: Path, acceptance: Acceptance, change: (r: Record) => T) {
    return update(expected, r => {
      const refusal = mayAdvance(r, run, by, "reserve", reserveForms[by], acceptance);
      if (refusal?.form === "moved")
        throw new Error("Cannot advance handoff " + r.id + ": it was stopped or already moved past run " + run + ".");
      if (refusal?.form === "quarantined") throw new Error("The Loop attempt is quarantined.");
      if (refusal?.form === "delegation") throw new EvidenceConflict("No current delegation from " + run);
      if (refusal) throw evidenceChanged(expected);
      return change(r);
    });
  }

  // Release and resolve advance a counter that deleting handoffs never lowers.
  // A completed peer therefore invalidates a concurrent gate even after its
  // exclusive hold is released and its row is pruned.
  function rootGeneration(r: Pick<Record, "hostId" | "workspace">) {
    const row = db.prepare("SELECT generation FROM workflow_root_generations WHERE host=? AND root=?")
      .get(r.hostId, r.workspace.planningRoot) as { generation: number } | undefined;
    return row?.generation ?? 0;
  }
  return {
    get,
    find,
    execution,
    executionForWorker(workerId: string) {
      const rows = db.prepare(`SELECT json_extract(value,'$.id') AS id
        FROM workflow_handoffs, json_each(body,'$.executions')
        WHERE json_extract(value,'$.attachment.workerId')=? LIMIT 2`).all(workerId) as { id: string }[];
      if (rows.length > 1) throw new EvidenceConflict("Conflicting Loop attachments for worker " + workerId);
      return rows[0] && execution(rows[0].id);
    },
    updateExecution: db.transaction((runId: string, change: (r: Record, e: PhaseExecution) => boolean) => {
      const row = execution(runId);
      if (!row || !change(row.handoff, row.attempt)) return undefined;
      save(row.handoff, runId);
      return row;
    }).immediate,
    preparation,
    preparations,
    activePreparation: (owner: string) => activePreparations().find(p => p.owner === owner),
    prepare: db.transaction((target: Omit<Preparation, "id" | "reservedAt">, generation: number, expected?: Preparation,
        released: AutomaticStep[] = []) => {
      prune();
      const previous = existing(target.owner, target.request, target);
      const pending = activePreparations().find(p => p.owner === target.owner);
      if (expected && (!pending || !isDeepStrictEqual(pending, expected)))
        throw new Error("Planning preparation changed concurrently. Inspect its status before retrying.");
      if (pending) {
        if (pending.brief !== target.brief || pending.projectId !== target.projectId ||
            pending.environmentId !== target.environmentId || !sameWorkspace(pending.workspace, target.workspace) ||
            (pending.planIdentity !== null && pending.planIdentity !== target.planIdentity))
          throw new Error("The owning parent's preparation pins a different brief or workspace.");
        if (pending.planIdentity === null && target.planIdentity !== null) {
          pending.planIdentity = target.planIdentity;
          savePreparation(pending);
        }
        return pending;
      }
      const handoff = openRows().find(r => r.owner === target.owner && (!r.quarantine || r.id === previous?.id));
      if (handoff) conflict("Parent " + target.owner, handoff.id, handoff.owner);
      if (rootGeneration(target) !== generation)
        throw new Error("Shared spec root changed during preparation. Retry prepare.");
      const p: Preparation = { ...target, id: randomUUID(), reservedAt: Date.now(),
        ...(released.length && { automatic: released }) };
      savePreparation(p);
      advance(p);
      return p;
    }).immediate,
    releasePreparation: db.transaction((owner: string, id: string) => {
      const p = preparation(id);
      if (!p || p.owner !== owner) throw new Error("Only the owning parent may release this preparation.");
      if (p.promoted) throw new Error("Preparation was promoted to a delivery handoff; use its status and close controls.");
      if (!p.released) {
        p.released = true;
        p.releasedAt = Date.now();
        savePreparation(p);
        advance(p);
      }
      return p;
    }).immediate,
    // Closes a deleted parent's handoff after settlement. No closeout happened, so the root generation stays.
    staleRelease: db.transaction((expected: Record, by: string, reason: string) => {
      const row = find(expected.id);
      if (!row || row.closed || row.intent || row.quarantine || !sameRow(row, expected, { allowTeardownWitness: true }) ||
          archiveHold(row.hostId, row.workspace.planningRoot)?.handoff === row.id) return;
      row.closed = true;
      row.closedAt = Date.now();
      row.staleRelease = { reason, by, at: row.closedAt, phase: row.latest?.phase ?? null };
      save(row);
      return row;
    }).immediate,
    // Only a preparation whose owner was deleted. Plan files stay in place.
    staleReleasePreparation: db.transaction((expected: Preparation, by: string, reason: string) => {
      const p = preparation(expected.id);
      if (!p || p.promoted || p.released || !isDeepStrictEqual(p, expected)) return;
      p.released = true;
      p.releasedAt = Date.now();
      p.staleRelease = { reason, by, at: p.releasedAt };
      savePreparation(p);
      advance(p);
      return p;
    }).immediate,
    open: openRows,
    // What one owner still holds: its open handoffs and active preparations.
    held: (owner: string) => ({
      handoffs: openRows().filter(r => r.owner === owner),
      preparations: activePreparations().filter(p => p.owner === owner),
    }),
    latest,
    // `lenient` also accepts a row that only gained an owner stop since `expected` was read, so a late run still binds.
    submission: db.transaction((expected: Record, change: (r: Record) => Record | void, lenient = false) => {
      const row = get(expected.id);
      if (row.closed || row.boundRunId || row.args.attempt !== expected.args.attempt ||
          !sameRow(row, expected, { allowStop: lenient })) return row;
      const next = change(row) ?? row;
      save(next);
      return next;
    }).immediate,
    // The one transaction that may lead to a launch. Only the exact reserved record moves to dispatching.
    // A recovering resume passes `expired` and wins only after the reserver's lease ran out.
    dispatch: db.transaction((expected: Record, expired = false, permissionMode?: PermissionMode) => {
      const row = get(expected.id);
      const refusal = mayDispatch(row, "dispatch", dispatchCommitForms, { expired, now: Date.now() });
      if (refusal?.form === "quarantined")
        throw new Error("Handoff " + row.id + " is quarantined (" + row.quarantine!.reason + "). Nothing is dispatched.");
      if (refusal?.form === "skip" || !sameRow(row, expected) || !permissionMode) return undefined;
      const attempt = currentExecution(row)!;
      if (refusal) throw new EvidenceConflict("No current delegation from " + attempt.predecessor);
      // A peer can acquire the root between reservation and dispatch without
      // changing this handoff. Preserve the unsent reservation for the owner.
      try { peer(row.hostId, row.workspace.planningRoot, row.id); }
      catch (error) {
        if (!(error instanceof ClaimConflict)) throw error;
        attempt.diagnostic = error.message;
        save(row);
        return undefined;
      }
      attempt.permissionMode = permissionMode;
      attempt.dispatchedAt = Date.now();
      row.submission!.state = "dispatching";
      save(row);
      return row;
    }).immediate,
    // The owner stop: one immediate write of this row alone. It adds no work, so it ignores peer holds and concurrent changes.
    stop: db.transaction((owner: string, id: string) => {
      const row = get(id);
      if (row.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
      if (id !== row.id && id !== currentExecution(row)?.id) throw new Error("Stop requires the current Loop run.");
      if (!row.closed && !row.ownerStopped) {
        row.ownerStopped = true;
        if (row.request.continuePhases) row.delegationRevoked = true;
        const attempt = currentExecution(row);
        if (row.submission?.state === "reserved" && attempt && !attempt.completion && neverDispatched(attempt)) {
          attempt.completion = { kind: "cancelled", at: Date.now() };
          attempt.diagnostic = "The owner stopped this attempt before BB dispatch.";
        }
        save(row);
      }
      return row;
    }).immediate,
    // Writes only the quarantine record of an open handoff. `change` sees the fresh row and edits `row.quarantine` alone.
    quarantine: db.transaction((id: string, change: (r: Record) => void) => {
      const row = get(id);
      if (row.closed) return row;
      change(row);
      save(row);
      return row;
    }).immediate,
    abandon: db.transaction((id: string, owner: string, attempt: string) => {
      const row = get(id);
      if (row.owner !== owner || row.id !== id || row.args.attempt !== attempt)
        throw new Error("Abandonment requires the owning parent and exact handoff and attempt.");
      if (isAbandoned(row))
        return row;
      const execution = currentExecution(row);
      if (!execution) throw new Error("Abandonment requires the exact Loop attempt.");
      if (execution.completion?.kind === "rejected")
        throw new Error("This Loop launch was rejected before spawn. Use ordinary close to check settlement.");
      if (completedWithoutDispatch(execution))
        throw new Error("This Loop launch was cancelled before spawn. Use ordinary close to check settlement.");
      if (row.closed || row.boundRunId || row.predecessor || execution.attachment || hasExecutionEvidence(row))
        throw new Error("Only an initial unbound submission without execution evidence can be abandoned.");
      row.closed = true;
      row.closedAt = Date.now();
      row.ownerClosure = {
        kind: "abandoned-unbound",
        reason: abandoned,
        phase: null,
        child: null,
      };
      save(row);
      return row;
    }).immediate,
    existing,
    archiveHold,
    create: create.immediate,
    update,
    reserveAdvance,
    current,
    currentPhase,
    updatePhase,
    grantClearance,
    retainDrift: db.transaction((expected: Record, applyResult: LiveDispatch | undefined, append: (row: Record) => boolean) => {
      const row = get(expected.id);
      const source = currentExecution(expected), latest = currentExecution(row);
      if (row.closed || row.intent || !source || latest?.id !== source.id ||
          latest.attempt !== source.attempt || latest.call !== source.call ||
          !isDeepStrictEqual(row.revisionBaseline ?? row.reviewed, expected.revisionBaseline ?? expected.reviewed))
        throw evidenceChanged(expected);
      // Stop, a concurrent answer or a peer Archive hold can block work while the observation still stands.
      const live = applyResult && samePhase(row, expected, applyResult) && !archiveHold(row.hostId, row.workspace.planningRoot);
      if (!append(row)) throw evidenceChanged(expected);
      save(row);
      return live ? row : undefined;
    }).immediate,
    close: db.transaction((expected: Record, owner: string, closure: NonNullable<Record["ownerClosure"]>) => {
      const row = get(expected.id);
      if (row.owner !== owner) throw new Error("Only the owning parent may close this handoff.");
      if (row.ownerClosure) {
        current({ ...expected, closed: true, closedAt: row.closedAt, ownerClosure: closure }, row);
        return;
      }
      current(expected, row);
      const e = currentExecution(row);
      if (row.closed || (row.quarantine && !row.quarantine.restored) ||
          !e?.completion || (!completedWithoutDispatch(e) && !e.attachment) || row.intent ||
          archiveHold(row.hostId, row.workspace.planningRoot))
        throw new Error("Handoff is no longer eligible for close: " + row.id);
      row.closed = true;
      row.closedAt = Date.now();
      row.ownerClosure = closure;
      save(row);
    }).immediate,
    owner(owner: string, id: string) {
      const r = get(id);
      if (r.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
      return r;
    },
    rootGeneration,
    reserve(expected: Record, proof: LiveDispatch, intent: ArchiveIntent, pid: number, generation: number, nativeProcess?: ProcessIdentity) {
      return updatePhase(expected, proof, (r) => {
        if (r.intent) throw new Error("Archive handoff already has an intent.");
        const planning = activePreparations().find(p => p.hostId === r.hostId && p.workspace.planningRoot === r.workspace.planningRoot);
        if (planning) conflict("Planning preparation at " + r.workspace.planningRoot, planning.id, planning.owner, "preparation");
        if (rootGeneration(r) !== generation)
          throw new Error("Peer closeout changed the shared spec root during the archive gate.");
        db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)").run(
          r.hostId,
          r.workspace.planningRoot,
          r.id,
          intent.id,
        );
        // A refreshed assessment is saved with the same compare-and-swap that records the intent.
        r.assessed = intent;
        r.intent = intent;
        r.nativePid = pid;
        if (nativeProcess?.started || nativeProcess?.boot) r.nativeProcess = nativeProcess;
      });
    },
    // A moved row stays a conflict, except that an identical inspection is reused: the row must equal the expected one
    // with only that inspection substituted, under the ordinary snapshot rules, so no write is needed.
    finish(expected: Record, outcome: Outcome) {
      return db
        .transaction(() => {
          const row = get(expected.id);
          if (outcome.kind !== "success" && !sameRow(row, expected) && !row.closed && !row.quarantine && !row.outcome &&
              row.intent?.id === outcome.intentId && sameRow(row, { ...expected, inspection: outcome })) {
            peer(row.hostId, row.workspace.planningRoot, row.id);
            return row;
          }
          const r = current(expected, row);
          peer(r.hostId, r.workspace.planningRoot, r.id);
          if (r.intent?.id !== outcome.intentId) throw new Error("Archive intent changed.");
          if (r.closed || r.quarantine || r.outcome) throw new Error("Archive is quarantined or has a recorded disposition.");
          if (outcome.kind === "success") r.outcome = outcome;
          else r.inspection = outcome;
          save(r);
          return r;
        })
        .immediate();
    },
    release(expected: Record) {
      return update(expected, (r) => {
        if (r.closed || r.quarantine || !r.outcome || !r.intent || r.outcome.intentId !== r.intent.id)
          throw new Error("No open confirmed archive to release.");
        db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=? AND intent=?").run(r.id, r.intent.id);
        r.closed = true;
        r.closedAt = Date.now();
        advance(r);
        return r;
      });
    },
    resolve(expected: Record, intentId: string, resolution: string) {
      return update(expected, (r) => {
        if (r.closed || r.quarantine || r.outcome || !resolution.trim() ||
            r.inspection?.observation !== resolution || r.intent?.id !== intentId)
          throw new Error("Resolution must match the inspected archive intent.");
        db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=? AND intent=?").run(r.id, intentId);
        r.closed = true;
        r.closedAt = Date.now();
        advance(r);
        r.decision = {
          id: intentId,
          question: "Resolve inspected closeout",
          answer: resolution,
          evidence: JSON.stringify(r.inspection),
          consequence: "Closed for fresh review",
          planRevision: false,
        };
      });
    },
  };
}
