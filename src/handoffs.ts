import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Selections } from "./phase-skills.ts";
import { sameWorkspace, type Workspace, type Handoff, type Evidence, type ClaimKeys } from "./host-contract.ts";
import type { History } from "./stock.ts";
import type { ArchiveIntent, reconcile } from "./native-closeout.ts";
import type { PhasePreferences } from "./phase-preferences.ts";
import { workflowSource } from "./workflow.ts";

export interface Request {
  change: string;
  brief: string;
  checkout?: string;
  store?: string;
  fromExistingPlan?: boolean;
}
export type Outcome = Awaited<ReturnType<typeof reconcile>>;
export interface OwnerDecision {
  id: string;
  question: string;
  evidence: string;
  consequence: string;
  planRevision: boolean;
  answer?: string;
  // Loop pre-answered this plan revision. It is progress, not an owner answer.
  automatic?: boolean;
}
export type Answer = OwnerDecision & { answer: string };
export type Rechecks = { [stage in "Review" | "Verify"]?: { verdict: unknown; repairs: unknown[] } };
export interface VerifyCheckpoint {
  fingerprint: string;
  historyDigest: string;
}
export interface EvidenceEntry {
  attempt: string;
  call: string;
  result: unknown;
  meaning?: string;
  full: string;
}
export type EvidenceRecord = { [phase: string]: EvidenceEntry };
export interface AutomaticStep {
  kind: "failed-call-retry" | "blocked-retry" | "verify-repair" | "plan-revision";
  reason: string;
  run: string;
  call: string;
  worker: string;
  at: number;
  // The clean Review verdict that cleared a plan revision.
  verdict?: string;
}
export interface Submission {
  handoff: string;
  attempt: string;
  entry: "propose" | "review" | "reconcile" | "revise" | "verify";
  verifyFingerprint?: string;
  verifyCheckpoint?: VerifyCheckpoint;
  change: string;
  brief: string;
  workspace: Workspace;
  skills: Selections;
  phaseModels?: PhasePreferences;
  prior?: unknown;
  decision?: Answer;
  answers?: Answer[];
  revisionId?: string;
  // The pending automatic revision's finding, apart from the owner answers.
  revision?: { id: string; finding: Pick<OwnerDecision, "question" | "evidence" | "consequence"> };
  rechecks?: Rechecks;
  evidence?: EvidenceRecord;
  intent?: string;
  existingProposal?: boolean;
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
  observations?: {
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
  limits?: string;
  materialEventDigest?: string;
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
  skillProvider?: string;
  args: Submission;
  sourceHash: string;
  reservedAt: number;
  predecessor: string | null;
  workflowId?: string;
  submissionDiagnostic?: string;
  rejectedResume?: { attempt: string; diagnostic: string };
  admitted?: Handoff;
  proposed?: string;
  proposalComplete?: boolean;
  revisedDecision?: string;
  reviewedDecision?: string;
  reviewed?: Evidence;
  verified?: Evidence;
  checks?: string[];
  assessed?: ArchiveIntent;
  intent?: ArchiveIntent;
  nativePid?: number;
  outcome?: Outcome;
  closed?: boolean;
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
  writerEvidence?: { complete: boolean; grants: Writer[] };
  missingExitException?: MissingExitException;
  priorWorkers?: { call: string; child: string; phase: string }[];
  latest?: {
    fingerprint: string;
    phase: string;
    result: unknown;
    child: string;
    call: string;
    attempt: string;
    // When Loop accepted the verdict, and the first block's requested decision for a retryable block.
    at?: number;
    requested?: Omit<OwnerDecision, "id" | "answer">;
  };
  evidence?: EvidenceRecord;
  automatic?: AutomaticStep[];
  autoRevisions?: number;
  clearance?: {
    child: string;
    phase: string;
    call: string;
    before: Evidence;
    opened?: boolean;
    processes?: string[];
  };
  decision?: OwnerDecision;
  answers?: Answer[];
  inspection?: Outcome;
}
const abandoned = "Owner abandoned unbound submission. Submission outcome unknown.";
const sourceHash = createHash("sha256").update(workflowSource).digest("hex");
export function hasExecutionEvidence(r: Record) {
  return !!(r.clearance || r.priorWorkers?.length || r.latest || r.proposed || r.proposalComplete ||
    r.started || r.revisedDecision || r.reviewedDecision || r.reviewed || r.applied || r.decision ||
    r.answers?.length || r.verified || r.checks?.length || r.assessed || r.intent || r.nativePid ||
    r.outcome || r.inspection || r.ownerClosure || r.writerEvidence?.grants.length);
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
export function openHandoffs(db: ReturnType<BbPluginApi["storage"]["database"]>) {
  db.exec(`CREATE TABLE IF NOT EXISTS workflow_handoffs (id TEXT PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS workflow_archive_holds (host TEXT, root TEXT, handoff TEXT NOT NULL, intent TEXT NOT NULL, PRIMARY KEY(host,root))`);
  const rows = () =>
    (db.prepare("SELECT body FROM workflow_handoffs ORDER BY rowid DESC").all() as { body: string }[]).map(
      (row) => JSON.parse(row.body) as Record,
    );
  const get = (id: string) => {
    const row = db
      .prepare("SELECT body FROM workflow_handoffs WHERE id=? OR json_extract(body,'$.workflowId')=?")
      .get(id, id) as { body: string } | undefined;
    if (!row) throw new Error("Unknown Loop handoff " + id);
    return JSON.parse(row.body) as Record;
  };
  const save = (record: Record) =>
    db
      .prepare("INSERT INTO workflow_handoffs VALUES (?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body")
      .run(record.id, JSON.stringify(record));
  const archiveHold = (host: string, root: string) =>
    db.prepare("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?")
      .get(host, root) as { handoff: string; intent: string } | undefined;
  function conflict(resource: string, id: string, owner: string, inspect = "status " + id): never {
    throw new Error(resource + " is claimed by " + id + ", owning parent " + owner +
      ". In that parent, run bb openspec-loop " + inspect + " --json.");
  }
  function peer(host: string, root: string, id?: string) {
    const hold = archiveHold(host, root);
    if (hold && hold.handoff !== id)
      conflict("Archive intent " + hold.intent + " at " + root, hold.handoff, get(hold.handoff).owner);
  }
  function legacy() {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='runs'").get()) return [];
    return (db.prepare("SELECT body FROM runs").all() as { body: string }[])
      .map((row) => JSON.parse(row.body))
      .filter((r) => r.state !== "completed");
  }
  function sameOptions(a: Request, b: Request) {
    return (
      a.change === b.change &&
      a.brief === b.brief &&
      a.store === b.store &&
      !!a.fromExistingPlan === !!b.fromExistingPlan
    );
  }
  function existing(owner: string, request: Request, identity?:
    { hostId: string; workspace: Workspace } | { hostId?: string; keys?: ClaimKeys }) {
    const host = identity?.hostId;
    const workspace = identity && "workspace" in identity ? identity.workspace : undefined;
    const keys = workspace ?? (identity && "keys" in identity ? identity.keys : undefined) ?? {};
    const open = rows().filter(r => !r.closed);
    const owned = open.find(r => r.owner === owner);
    if (owned) {
      if (sameOptions(owned.request, request)) {
        if (owned.request.checkout === request.checkout) return owned;
        if (owned.request.checkout && request.checkout) {
          if (!identity) return;
          if (host && host === owned.hostId && workspace?.checkout && workspace.planningRoot && workspace.changeDir &&
              sameWorkspace(owned.workspace, workspace)) return owned;
        }
      }
      conflict("Parent " + owner, owned.id, owner);
    }
    for (const other of open) {
      if (other.hostId !== host) continue;
      if (keys.checkout && keys.checkout === other.workspace.checkout)
        conflict("Checkout " + keys.checkout, other.id, other.owner);
      if (keys.changeDir && keys.changeDir === other.workspace.changeDir)
        conflict("Active change " + keys.changeDir, other.id, other.owner);
    }
    for (const other of legacy()) {
      if (other.parentId === owner)
        conflict("Parent " + owner + " with legacy run", other.id, other.parentId, "legacy");
      if (host && other.hostId === host) {
        if (keys.checkout && keys.checkout === other.workspace.checkout)
          conflict("Checkout " + keys.checkout + " with legacy run", other.id, other.parentId, "legacy");
        if (keys.planningRoot && keys.planningRoot === other.workspace.planningRoot)
          conflict("Planning root " + keys.planningRoot + " with legacy run", other.id, other.parentId, "legacy");
      }
    }
    if (host && keys.planningRoot) peer(host, keys.planningRoot);
  }
  const create = db.transaction(
    (
      target: Pick<
        Record,
        "hostId" | "owner" | "projectId" | "environmentId" | "workspace" | "admitted" | "skills" | "skillProvider"
      >,
      request: Request,
      phaseModels?: PhasePreferences,
    ) => {
      const previous = existing(target.owner, request, target);
      if (previous) return { record: previous, submit: false };
      const id = randomUUID();
      const r: Record = {
        ...target,
        id,
        request,
        sourceHash,
        reservedAt: Date.now(),
        predecessor: null,
        writerEvidence: { complete: true, grants: [] },
        args: {
          handoff: id,
          attempt: randomUUID(),
          change: request.change,
          brief: request.brief,
          workspace: target.workspace,
          skills: target.skills,
          phaseModels,
          entry: request.fromExistingPlan ? "review" : "propose",
        },
      };
      save(r);
      return { record: r, submit: true };
    },
  );
  function current(expected: Record, r = get(expected.id)) {
    if (!isDeepStrictEqual(r, JSON.parse(JSON.stringify(expected))))
      throw new Error("Loop evidence changed concurrently for " + expected.id + ". Inspect the current handoff.");
    return r;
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
  // Intents survive success and owner resolution. A completed peer therefore
  // invalidates a concurrent gate even after its exclusive hold is released.
  function rootGeneration(r: Record) {
    return (
      db
        .prepare(
          `SELECT count(*) AS count FROM workflow_handoffs
      WHERE json_extract(body,'$.hostId')=? AND json_extract(body,'$.workspace.planningRoot')=?
      AND json_extract(body,'$.intent.id') IS NOT NULL AND json_extract(body,'$.closed')=1`,
        )
        .get(r.hostId, r.workspace.planningRoot) as { count: number }
    ).count;
  }
  return {
    get,
    rows,
    submission: db.transaction((expected: Record, change: (r: Record) => Record | void) => {
      const row = get(expected.id);
      if (row.closed || row.workflowId || row.args.attempt !== expected.args.attempt ||
          !isDeepStrictEqual(row, JSON.parse(JSON.stringify(expected)))) return row;
      const next = change(row) ?? row;
      save(next);
      return next;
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
        current({ ...expected, closed: true, ownerClosure: closure }, row);
        return;
      }
      current(expected, row);
      if (row.closed || !row.workflowId || row.intent)
        throw new Error("Handoff is no longer eligible for close: " + row.id);
      row.closed = true;
      row.ownerClosure = closure;
      save(row);
    }).immediate,
    legacy,
    owner(owner: string, id: string) {
      const r = get(id);
      if (r.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
      return r;
    },
    rootGeneration,
    reserve(expected: Record, intent: ArchiveIntent, pid: number, generation: number) {
      return update(expected, (r) => {
        if (r.closed || r.intent || r.outcome) throw new Error("Archive handoff is closed or already has an intent.");
        if (rootGeneration(r) !== generation)
          throw new Error("Peer closeout changed the shared spec root during the archive gate.");
        db.prepare("INSERT INTO workflow_archive_holds VALUES (?,?,?,?)").run(
          r.hostId,
          r.workspace.planningRoot,
          r.id,
          intent.id,
        );
        r.intent = intent;
        r.nativePid = pid;
      });
    },
    finish(expected: Record, outcome: Outcome) {
      return update(expected, (r) => {
        if (r.intent?.id !== outcome.intentId) throw new Error("Archive intent changed.");
        if (r.closed || r.outcome) throw new Error("Archive disposition already recorded.");
        if (outcome.kind === "success") r.outcome = outcome;
        else r.inspection = outcome;
        return r;
      });
    },
    release(expected: Record) {
      return update(expected, (r) => {
        if (r.closed || !r.outcome || !r.intent || r.outcome.intentId !== r.intent.id)
          throw new Error("No open confirmed archive to release.");
        db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=? AND intent=?").run(r.id, r.intent.id);
        r.closed = true;
        return r;
      });
    },
    resolve(expected: Record, intentId: string, resolution: string) {
      return update(expected, (r) => {
        if (r.closed || r.outcome || !resolution.trim() || r.inspection?.observation !== resolution || r.intent?.id !== intentId)
          throw new Error("Resolution must match the inspected archive intent.");
        db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=? AND intent=?").run(r.id, intentId);
        r.closed = true;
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
