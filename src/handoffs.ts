import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, normalize, relative, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Selections } from "./phase-skills.ts";
import { sameWorkspace, type Workspace, type Handoff, type Evidence, type ClaimKeys, type ProcessIdentity } from "./host-contract.ts";
import type { History } from "./stock.ts";
import type { ArchiveIntent, reconcile } from "./native-closeout.ts";
import type { PhasePreferences } from "./phase-preferences.ts";
import { workflowSource } from "./workflow.ts";

export interface Request {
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
export interface StaleRelease {
  reason: string;
  by: string;
  at: number;
  // The last recorded phase, kept for status once stock history is gone.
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
export type Outcome = Awaited<ReturnType<typeof reconcile>>;
export interface OwnerDecision {
  id: string;
  kind?: "routine" | "scope" | "permission";
  question: string;
  evidence: string;
  consequence: string;
  planRevision: boolean;
  answer?: string;
  // Loop recorded this plan revision as progress. It has no answer and never waits for the owner.
  automatic?: boolean;
}
export type Answer = OwnerDecision & { answer: string };
export interface DecisionSource {
  fromRequest?: string;
  fromBlocker?: string;
  fromReview?: string;
  interruptedWriter?: Pick<Interrupted, "phase" | "call">;
  firstBlock?: string;
  retryBlock?: string;
  priorRevisions?: string[];
  question?: string;
  consequence?: string;
  finding?: Pick<OwnerDecision, "question" | "evidence" | "consequence">;
  evidence?: string;
}
export type Rechecks = { [stage in "Review" | "Verify"]?: { verdict: Acceptance; repairs: Acceptance[] } };
export interface VerifyCheckpoint {
  fingerprint: string;
  historyDigest: string;
}
export interface EvidenceEntry {
  attempt: string;
  call: string;
  acceptanceId?: string;
  result: unknown;
  meaning?: string;
  full: string;
}
export type EvidenceRecord = { [phase: string]: EvidenceEntry };
export type AutomaticStep = RunStep | ReleaseStep;
export interface ReleaseStep {
  kind: "stale-release";
  reason: string;
  // The handoff or preparation that was released.
  released: string;
  at: number;
  // Release steps have no stock run, call or worker.
  run?: undefined;
  call?: undefined;
  worker?: undefined;
  request?: undefined;
  missing?: undefined;
  verdict?: undefined;
  signal?: undefined;
  confirmed?: undefined;
  unconfirmed?: undefined;
  dueAt?: undefined;
}
export interface RunStep {
  kind: "failed-call-retry" | "blocked-retry" | "verify-repair" | "plan-revision" | "deferral";
  reason: string;
  // Identifiers that were never observed are omitted and named in `missing`.
  run?: string;
  call?: string;
  worker?: string;
  // The request of the dispatches entry this step was backfilled from.
  request?: string;
  missing?: ("run" | "call" | "worker")[];
  at: number;
  // The clean Review verdict that cleared a plan revision.
  verdict?: string;
  revisionId?: string;
  // A deferral's classified signal, whether the coordinator reconfirmed it, and why not when it could not.
  signal?: string;
  confirmed?: boolean;
  unconfirmed?: string;
  // The terminal event and timing inputs that supported the deferral.
  deferredFailure?: { eventId: string; finishedAt: number; providerDelayMs: number };
  // A deferral's absolute due time for its recovery successor.
  dueAt?: number;
}
// One observed retry dispatch, recorded whether or not its worker ever obtained clearance.
export interface Dispatch {
  kind: "provider-retry" | "stock-replacement" | "loop-retry";
  run: string;
  call?: string;
  worker?: string;
  request?: string;
  missing?: ("call" | "worker" | "request")[];
  failure?: string;
  cleared: boolean;
  completed: boolean;
}
// A Review, Revise or Apply call that ended without an accepted result. Its edits and checked boxes are untrusted.
export interface Interrupted {
  phase: "Review" | "Revise" | "Apply";
  call: string;
  worker?: string;
  // The last write grant of that worker, when it had one.
  grant?: Writer;
  // The inputs last trusted before the first untrusted write. Review compares against them, and they survive every
  // further interruption until the interruption clears.
  trusted?: Evidence;
  // The interrupted Revise's own inputs before it wrote: the baseline of the Revise write-scope guard.
  before?: Evidence;
  // The owner decision that holds this interruption at resume. Once it is answered, the next resume records the live
  // inputs as the accepted baseline.
  hold?: string;
}
export interface Submission {
  handoff: string;
  attempt: string;
  entry: "review" | "reconcile" | "revise" | "verify";
  coordinatorVersion?: 1;
  // Pinned on new admissions only; an absent field keeps recovery owner-controlled.
  recovery?: { version: 1 };
  verifyCheckpoint?: VerifyCheckpoint;
  change: string;
  workspace: Workspace;
  skills: Selections;
  phaseModels: PhasePreferences;
  prior?: unknown;
  decision?: Answer;
  answers?: Answer[];
  revisionId?: string;
  // The pending automatic revision's finding, apart from the owner answers.
  revision?: { id: string; finding: Pick<OwnerDecision, "question" | "evidence" | "consequence"> };
  rechecks?: Rechecks;
  interrupted?: Interrupted;
  evidence?: EvidenceRecord;
  intent?: string;
}
// The durable journal of one launch. Only the transaction that moves `reserved` to `dispatching` may send.
// A rejected resume restores the retained predecessor record, which carries its own journal.
export interface SubmissionJournal {
  version: 1;
  state: "reserved" | "dispatching" | "acknowledged" | "bound";
  attempt: string;
  sourceHash: string;
  reason: "start" | "resume" | "verify-only" | "advance" | "recovery";
  // The inputs at the time a recovery was reserved. The dispatch step refuses if they changed.
  inputs?: Evidence;
  // Retained until the run is bound, so a crash cannot lose the previous binding.
  predecessor?: Record;
  checkpoint?: VerifyCheckpoint;
  token: string;
  leaseUntil: number;
  // The trusted run ID from the launch reply.
  runId?: string;
}
// How long the reserving invocation alone may dispatch.
export const reservationLease = 60_000;
export function reservation(r: Pick<Record, "args" | "sourceHash">, reason: SubmissionJournal["reason"],
    predecessor?: Record): SubmissionJournal {
  return {
    version: 1, state: "reserved", attempt: r.args.attempt, sourceHash: r.sourceHash, reason,
    ...(predecessor && { predecessor: JSON.parse(JSON.stringify(predecessor)) }),
    ...(r.args.verifyCheckpoint && { checkpoint: r.args.verifyCheckpoint }),
    token: randomUUID(), leaseUntil: Date.now() + reservationLease,
  };
}
// The shared bind step: a verified run, or an exact completion notice, binds the unbound reservation.
export function bind(v: Record, runId: string) {
  v.workflowId = runId;
  delete v.submissionDiagnostic;
  if (v.submission) {
    v.submission.state = "bound";
    v.submission.runId = runId;
    delete v.submission.predecessor;
  }
}
export interface Writer {
  run: string;
  attempt: string;
  call: string;
  child: string;
  phase: string;
  processes?: string[];
}
export interface MissingExitException {
  owner: string;
  acceptedAt: number;
  riskAcceptance: string;
  attempt: string;
  sourceHash: string;
  recordedExitCode: null;
  commandSequence: number;
  execFamily: string;
  applyFingerprint: string;
  runError: string | null;
  callError: string | null;
  host: string;
  run: string;
  call: string;
  worker: string;
  command: string;
  archiveTime: number;
  eventDigest: string;
  observations: {
    commandLine: string;
    cwd: string;
    providerSession: string;
    turn: string;
    commandStartSequence: number;
    interruptedSequence: number;
    linkedTask: string;
    taskStopSequence: number;
    failedTurnSequence: number;
  };
  limits: string;
  materialEventDigest: string;
}
export interface Acceptance {
  run: string;
  attempt: string;
  call: string;
  // The first acceptance uses the call ID. A later submission needs its own reference.
  acceptanceId?: string;
  // Retained as decision evidence after a later result became current for this call.
  superseded?: true;
  child: string;
  phase: string;
  fingerprint: string;
  meaning?: string;
  result: unknown;
  retryable?: true;
  reroute?: "revise";
  blocker?: { kind: "native-review" | "native-archive" | "decision" | "revision" | "permission" | "checker-progress"; evidence: string };
  // Provenance for the worker view of a revision or Review decision blocker. A pending revision has no new source.
  revision?: { id: string; source?: "requested" | "blocker" | "review"; firstBlock?: string };
  pendingDecisionId?: string;
  requested?: Omit<OwnerDecision, "id" | "answer">;
  stop?: true;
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
  sourceHash: string;
  reservedAt: number;
  predecessor: string | null;
  workflowId?: string;
  submissionDiagnostic?: string;
  // Absent on a record written before the journal existed. It is read as it always was.
  submission?: SubmissionJournal;
  rejectedResume?: { attempt: string; diagnostic: string };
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
    reason?: string;
    phase: string | null;
    callId?: string | null;
    callPhase?: string | null;
    child: string | null;
    stockResult?: unknown;
    stockError?: string | null;
    callResult?: unknown;
    callError?: string | null;
  };
  started?: boolean;
  applied?: Evidence;
  writerEvidence: { grants: Writer[] };
  missingExitException?: MissingExitException;
  latest?: Omit<Acceptance, "run"> & {
    // The acceptance time starts the settlement window for a retryable block.
    at?: number;
  };
  // Latest accepted verdicts and earlier verdicts referenced by decisions, newest last.
  acceptances?: Acceptance[];
  // Each checker's last findings round. `repaired` is set once a writer accepted a repair after those findings.
  progress?: { [stage in "Review" | "Verify"]?: { rounds: number; fingerprint: string; repaired: boolean } };
  evidence?: EvidenceRecord;
  automatic?: AutomaticStep[];
  dispatches?: Dispatch[];
  // Automatic recovery successors: a slot is claimed at reservation and counts as used once dispatched.
  recoveryBudget?: { used: number; slots: { attempt: string; run: string; reservedAt: number; dispatchedAt?: number }[] };
  autoRevisions?: number;
  continuation?: {
    version: 1;
    // Consumed notices stay recognizable after binding a successor or reloading.
    runs: string[];
  };
  ownerStopped?: boolean;
  // Why the background pass could not reconcile this handoff, and when it next tries. Written alone, never compared.
  reconciliation?: { at: number; reason: string; nextCheckAt: number };
  // A delivery whose outcome Loop cannot resolve. Written alone and never compared, like `reconciliation`. It blocks every
  // automatic path and stale release until `restored` exact evidence lets an explicit owner resume reactivate delivery.
  quarantine?: { at: number; reason: "ambiguous-dispatch" | "conflicting-identity"; missing: string[];
    recheck: { command: string; instruction: string }; restored?: { at: number; evidence: string } };
  // Stock cancellation Loop requested for a stopped handoff's run. A pending request holds a bounded claim (`leaseUntil`)
  // while it is sent and becomes acknowledged when stock answers. `error` marks a failed request outstanding.
  cancellation?: { runId: string; requestedAt: number; state?: "pending" | "acknowledged"; token?: string; leaseUntil?: number; error?: string };
  clearance?: {
    child: string;
    phase: string;
    call: string;
    before: Evidence;
    // Inputs from before the first writer of this step wrote, kept across an automatic same-run retry.
    original?: Evidence;
    opened?: boolean;
    processes?: string[];
  };
  decision?: OwnerDecision;
  decisionSources?: { [id: string]: DecisionSource };
  answers?: Answer[];
  inspection?: Outcome;
}
// Closed handoffs are deleted this long after they close.
const retention = 30 * 24 * 60 * 60 * 1000;
const abandoned = "Owner abandoned unbound submission. Submission outcome unknown.";
const sourceHash = createHash("sha256").update(workflowSource).digest("hex");
export function hasExecutionEvidence(r: Record) {
  return !!(r.clearance || r.latest ||
    r.started || r.revisedDecision || r.reviewedDecision || r.reviewed || r.applied || r.decision ||
    r.answers?.length || r.verified || r.checks?.length || r.assessed || r.intent || r.nativePid ||
    r.outcome || r.inspection || r.ownerClosure || r.writerEvidence.grants.length);
}
export const matches = (r: Record, h: History["run"]) =>
  h.originThreadId === r.owner &&
  h.projectId === r.projectId &&
  h.environmentId === r.environmentId &&
  h.sourceHash === r.sourceHash &&
  h.resumedFromRunId === r.predecessor &&
  isDeepStrictEqual(h.args, JSON.parse(JSON.stringify(r.args)));
export const terminal = (status: string) => ["succeeded", "failed", "cancelled"].includes(status);
export type Store = ReturnType<typeof openHandoffs>;
export function openHandoffs(db: ReturnType<BbPluginApi["storage"]["database"]>, onChange?: (owner: string) => void) {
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
  const write = (table: "workflow_handoffs" | "workflow_preparations", id: string, owner: string, body: string) => {
    const before = db.prepare(`SELECT json_extract(body,'$.owner') AS owner FROM ${table} WHERE id=?`).get(id) as
      { owner: string } | undefined;
    const result = db.prepare(`INSERT INTO ${table} VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body`).run(id, body);
    if (before && before.owner !== owner) onChange?.(before.owner);
    onChange?.(owner);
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
    db.prepare(`DELETE FROM workflow_handoffs WHERE json_extract(body,'$.closed')=1
      AND json_extract(body,'$.closedAt')<? AND id NOT IN (SELECT handoff FROM workflow_archive_holds)`)
      .run(Date.now() - retention);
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
      .prepare("SELECT body FROM workflow_handoffs WHERE id=? OR json_extract(body,'$.workflowId')=?")
      .get(id, id) as { body: string } | undefined;
    return row && parse(row);
  };
  const get = (id: string) => {
    const record = find(id);
    if (!record) throw new Error("Unknown Loop handoff " + id);
    return record;
  };
  const save = (record: Record) => write("workflow_handoffs", record.id, record.owner, JSON.stringify(record));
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
      coordinatorVersion?: 1,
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
        sourceHash,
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
          ...(coordinatorVersion && { coordinatorVersion }),
          recovery: { version: 1 },
        },
      };
      r.submission = reservation(r, "start");
      save(r);
      if (pending) savePreparation({ ...pending, promoted: true });
      return { record: r, submit: true };
    },
  );
  // Whole-row comparison that ignores the background reconciliation record, which a pass writes between reads and writes.
  function sameRow(row: Record, expected: Record) {
    const bare = (r: Record) => {
      const c = JSON.parse(JSON.stringify(r)) as Record;
      delete c.reconciliation;
      delete c.quarantine;
      return c;
    };
    return isDeepStrictEqual(bare(row), bare(expected));
  }
  function current(expected: Record, r = get(expected.id)) {
    if (!sameRow(r, expected))
      throw new EvidenceConflict("Loop evidence changed concurrently for " + expected.id + ". Inspect the current handoff.");
    return r;
  }
  // A row that differs from the expected record only in the owner-stop fields.
  function sameBesidesStop(row: Record, expected: Record) {
    const bare = (r: Record) => {
      const c = JSON.parse(JSON.stringify(r)) as Record;
      delete c.ownerStopped;
      delete c.cancellation;
      delete c.reconciliation;
      delete c.quarantine;
      return c;
    };
    return isDeepStrictEqual(bare(row), bare(expected));
  }
  function update<T>(expected: Record, fn: (r: Record) => T) {
    return db
      .transaction(() => {
        const r = current(expected);
        peer(r.hostId, r.workspace.planningRoot, r.id);
        const result = fn(r);
        save(r);
        return result;
      })
      .immediate();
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
    // Closes another parent's handoff after a history-free proof. No closeout happened, so the root generation stays.
    staleRelease: db.transaction((expected: Record, by: string, reason: string) => {
      const row = find(expected.id);
      if (!row || row.closed || row.intent || row.quarantine || !sameRow(row, expected) ||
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
    completed(id: string) {
      const row = db.prepare(`SELECT body FROM workflow_handoffs
        WHERE EXISTS (SELECT 1 FROM json_each(body,'$.continuation.runs') WHERE value=?)`).get(id) as { body: string } | undefined;
      return row && parse(row);
    },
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
      if (row.closed || row.workflowId || row.args.attempt !== expected.args.attempt ||
          !(lenient ? sameBesidesStop(row, expected) : sameRow(row, expected))) return row;
      const next = change(row) ?? row;
      save(next);
      return next;
    }).immediate,
    // The one transaction that may lead to a launch. Only the exact reserved record moves to dispatching.
    // A recovering resume passes `expired` and wins only after the reserver's lease ran out.
    dispatch: db.transaction((expected: Record, expired = false) => {
      const row = get(expected.id);
      if (row.quarantine) throw new Error("Handoff " + row.id + " is quarantined (" + row.quarantine.reason + "). Nothing is dispatched.");
      if (row.closed || row.ownerStopped || row.workflowId || row.submission?.state !== "reserved" ||
          !sameRow(row, expected) ||
          (expired && row.submission.leaseUntil > Date.now())) return undefined;
      row.submission.state = "dispatching";
      const budget = row.recoveryBudget;
      const slot = row.submission.reason === "recovery" ? budget?.slots.find(s => s.attempt === row.submission!.attempt) : undefined;
      if (budget && slot) {
        slot.dispatchedAt = Date.now();
        budget.used = budget.slots.filter(s => s.dispatchedAt !== undefined).length;
      }
      save(row);
      return row;
    }).immediate,
    // Saves the trusted launch reply before any history read.
    acknowledge: db.transaction((expected: Record, runId: string) => {
      const row = get(expected.id);
      if (row.closed || row.workflowId || row.submission?.state !== "dispatching" || !sameBesidesStop(row, expected)) return row;
      row.submission.state = "acknowledged";
      row.submission.runId = runId;
      save(row);
      return row;
    }).immediate,
    // The owner stop: one immediate write of this row alone. It adds no work, so it ignores peer holds and concurrent changes.
    stop: db.transaction((owner: string, id: string) => {
      const row = get(id);
      if (row.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
      if (!row.ownerStopped) {
        row.ownerStopped = true;
        save(row);
      }
      return row;
    }).immediate,
    // Writes only the cancellation record of a stopped handoff, whatever else changed.
    cancel: db.transaction((id: string, change: (r: Record) => void) => {
      const row = get(id);
      change(row);
      save(row);
      return row;
    }).immediate,
    // Writes only the background reconciliation record of an open handoff; undefined removes it. With `expected`, the
    // write applies only while the row still has the attempt and run the caller observed.
    reconciliation: db.transaction((id: string, value: Record["reconciliation"], expected?: { attempt: string; run?: string }) => {
      const row = get(id);
      if (row.closed) return row;
      if (expected && (row.args.attempt !== expected.attempt || row.workflowId !== expected.run)) return row;
      if (value) row.reconciliation = value; else delete row.reconciliation;
      save(row);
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
      if (row.closed && row.ownerClosure?.reason === abandoned)
        return row;
      if (row.closed || row.workflowId || row.predecessor || hasExecutionEvidence(row))
        throw new Error("Only an initial unbound submission without execution evidence can be abandoned.");
      row.closed = true;
      row.closedAt = Date.now();
      row.ownerClosure = {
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
    current,
    close: db.transaction((expected: Record, owner: string, closure: NonNullable<Record["ownerClosure"]>) => {
      const row = get(expected.id);
      if (row.owner !== owner) throw new Error("Only the owning parent may close this handoff.");
      if (row.ownerClosure) {
        current({ ...expected, closed: true, closedAt: row.closedAt, ownerClosure: closure }, row);
        return;
      }
      current(expected, row);
      if (row.closed || !row.workflowId || row.intent)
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
    reserve(expected: Record, intent: ArchiveIntent, pid: number, generation: number, nativeProcess?: ProcessIdentity) {
      return update(expected, (r) => {
        if (r.closed || r.intent || r.outcome) throw new Error("Archive handoff is closed or already has an intent.");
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
          if (outcome.kind !== "success" && !sameRow(row, expected) && !row.closed && !row.outcome &&
              row.intent?.id === outcome.intentId && sameRow(row, { ...expected, inspection: outcome })) {
            peer(row.hostId, row.workspace.planningRoot, row.id);
            return row;
          }
          const r = current(expected, row);
          peer(r.hostId, r.workspace.planningRoot, r.id);
          if (r.intent?.id !== outcome.intentId) throw new Error("Archive intent changed.");
          if (r.closed || r.outcome) throw new Error("Archive disposition already recorded.");
          if (outcome.kind === "success") r.outcome = outcome;
          else r.inspection = outcome;
          save(r);
          return r;
        })
        .immediate();
    },
    release(expected: Record) {
      return update(expected, (r) => {
        if (r.closed || !r.outcome || !r.intent || r.outcome.intentId !== r.intent.id)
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
        if (r.closed || r.outcome || !resolution.trim() || r.inspection?.observation !== resolution || r.intent?.id !== intentId)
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
