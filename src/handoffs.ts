import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Selections } from "./phase-skills.ts";
import type { Workspace, Handoff, Evidence } from "./host-contract.ts";
import type { History } from "./stock.ts";
import type { ArchiveIntent, reconcile } from "./native-closeout.ts";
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
}
export type Answer = OwnerDecision & { answer: string };
export type Rechecks = { [stage in "Review" | "Verify"]?: { verdict: unknown; repairs: unknown[] } };
export interface Submission {
  handoff: string;
  attempt: string;
  entry: "propose" | "review" | "reconcile" | "revise";
  change: string;
  brief: string;
  workspace: Workspace;
  skills: Selections;
  prior?: unknown;
  decision?: Answer;
  answers?: Answer[];
  revisionId?: string;
  rechecks?: Rechecks;
  intent?: string;
  existingProposal?: boolean;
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
  priorWorkers?: { call: string; child: string; phase: string }[];
  latest?: {
    fingerprint: string;
    phase: string;
    result: unknown;
    child: string;
    call: string;
    attempt: string;
  };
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
const sourceHash = createHash("sha256").update(workflowSource).digest("hex");
export const matches = (r: Record, h: History["run"]) =>
  h.originThreadId === r.owner &&
  h.projectId === r.projectId &&
  h.environmentId === r.environmentId &&
  h.sourceHash === r.sourceHash &&
  h.resumedFromRunId === r.predecessor &&
  isDeepStrictEqual(h.args, r.args);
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
  function peer(r: Pick<Record, "hostId" | "workspace" | "id">) {
    const hold = db
      .prepare("SELECT handoff,intent FROM workflow_archive_holds WHERE host=? AND root=?")
      .get(r.hostId, r.workspace.planningRoot) as { handoff: string; intent: string } | undefined;
    if (hold && hold.handoff !== r.id)
      throw new Error(
        "Inspect unresolved intent " +
          hold.intent +
          " for " +
          hold.handoff +
          " at " +
          r.workspace.planningRoot,
      );
  }
  function legacy() {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='runs'").get()) return [];
    return (db.prepare("SELECT body FROM runs").all() as { body: string }[])
      .map((row) => JSON.parse(row.body))
      .filter((r) => r.state !== "completed");
  }
  function sameRequest(a: Request, b: Request) {
    return (
      a.change === b.change &&
      a.brief === b.brief &&
      a.store === b.store &&
      a.checkout === b.checkout &&
      !!a.fromExistingPlan === !!b.fromExistingPlan
    );
  }
  function existing(owner: string, request: Request) {
    const r = rows().find((r) => r.owner === owner && !r.closed);
    if (r && !sameRequest(r.request, request)) throw new Error("Parent already owns " + r.id);
    return r;
  }
  const create = db.transaction(
    (
      target: Pick<
        Record,
        "hostId" | "owner" | "projectId" | "environmentId" | "workspace" | "admitted" | "skills" | "skillProvider"
      >,
      request: Request,
    ) => {
      const previous = existing(target.owner, request);
      if (previous) return { record: previous, submit: false };
      const id = randomUUID();
      const r: Record = {
        ...target,
        id,
        request,
        sourceHash,
        reservedAt: Date.now(),
        predecessor: null,
        args: {
          handoff: id,
          attempt: randomUUID(),
          change: request.change,
          brief: request.brief,
          workspace: target.workspace,
          skills: target.skills,
          entry: request.fromExistingPlan ? "review" : "propose",
        },
      };
      peer(r);
      for (const other of legacy()) {
        if (
          other.parentId === r.owner ||
          (r.hostId === other.hostId &&
            (other.workspace.checkout === r.workspace.checkout ||
              other.workspace.planningRoot === r.workspace.planningRoot))
        )
          throw new Error(
            "Inspect legacy run " +
              other.id +
              " at " +
              other.workspace.changeDir +
              ". Last recorded phase: " +
              other.phase +
              " (" +
              other.state +
              ").",
          );
      }
      if (
        rows().some(
          (o) =>
            !o.closed &&
            o.hostId === r.hostId &&
            (o.workspace.checkout === r.workspace.checkout ||
              o.workspace.changeDir === r.workspace.changeDir),
        )
      ) {
        throw new Error("An open Loop handoff already claims the checkout or active change.");
      }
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
        peer(r);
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
    existing,
    create,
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
    peer,
    owner(owner: string, id: string) {
      const r = get(id);
      if (r.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
      return r;
    },
    rootGeneration,
    reserve(expected: Record, intent: ArchiveIntent, pid: number, generation: number) {
      return update(expected, (r) => {
        if (r.intent || r.outcome) throw new Error("Archive already has a recorded intent.");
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
        if (outcome.kind === "success") {
          r.outcome ??= outcome;
          db.prepare("DELETE FROM workflow_archive_holds WHERE handoff=? AND intent=?").run(
            r.id,
            outcome.intentId,
          );
          r.closed = true;
        } else r.inspection = outcome;
        return r.outcome ?? r.inspection;
      });
    },
    resolve(expected: Record, intentId: string, resolution: string) {
      return update(expected, (r) => {
        if (!resolution.trim() || r.inspection?.observation !== resolution || r.intent?.id !== intentId)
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
