import { randomUUID } from "node:crypto";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Evidence, LocalWrite, ScopeReceipt, Workspace } from "./host-contract.ts";
import { workspaceContains } from "./workspace-paths.ts";

export type MainSpecsState = Pick<Evidence, "mainSpecs" | "mainSpecsIndex" | "legacyMainSpecsIndex">;
type SyncWrite = { id: string; baseline: MainSpecsState };
type SyncRestoreProof = { observed: MainSpecsState; ownerEvidence?: string };

function canObserveLocalWrites({ planningRoot, checkout }: Pick<Workspace, "planningRoot" | "checkout">) {
  return !workspaceContains(planningRoot, checkout);
}

export function sameMainSpecsIndex(before: MainSpecsState, after: MainSpecsState, observed = after) {
  const oldIndex = before.mainSpecsIndex;
  const newIndex = after.mainSpecsIndex;
  if (oldIndex === undefined || newIndex === undefined) return false;
  if (oldIndex === newIndex) return true;
  // Accept an earlier spelling only when the same staged records proved both digests.
  const { mainSpecsIndex: canonical, legacyMainSpecsIndex: legacy } = observed;
  return typeof canonical === "string" && legacy !== undefined &&
    ((oldIndex === legacy && newIndex === canonical) || (oldIndex === canonical && newIndex === legacy));
}

export function sameMainSpecs(before: MainSpecsState | undefined, after: MainSpecsState, observed = after) {
  return !!before && before.mainSpecs === after.mainSpecs && sameMainSpecsIndex(before, after, observed);
}

export const peerSyncWait = "Waiting for the peer's Sync to verify or restore the shared main specs.";

export interface StartRequest {
  change: string;
  brief: string;
  fromExistingPlan?: boolean;
  store?: string;
  checkout?: string;
}

export interface RunTarget {
  parentId: string;
  projectId: string;
  environmentId: string;
  hostId: string;
  providerId: string;
  workspace: Workspace;
  handoff?: import("./host-contract.ts").Handoff;
}

export type Phase = "propose" | "review" | "revise" | "apply" | "verify" | "sync" | "archive";
export type Role = "author" | "reviewer" | "implementer" | "verifier";

export interface Run extends RunTarget {
  id: string;
  request: StartRequest;
  phase: Phase;
  state: "running" | "paused" | "stopping" | "stopped" | "completed";
  generation: number;
  recovering?: boolean;
  blocker?: string;
  checkerCorrection?: string;
  attemptId?: string;
  reviewed?: import("./host-contract.ts").Evidence;
  verified?: import("./host-contract.ts").Evidence;
  verificationChecks?: string[];
  proposeReceipt?: string;
  startedApply?: boolean;
  reviewedApplyStarted?: boolean;
  reopenTasks?: boolean;
  approvedTasks?: { line: number; description: string }[];
  reopenedTasks?: { lines: number[]; rationale: string };
  planRounds?: Round[];
  implementationRounds?: Round[];
  planFindings?: Finding[];
  repairFindings?: Finding[];
  reportRetries?: number;
  followupEvidence?: import("./host-contract.ts").Evidence;
  decision?: Decision;
  previousDecision?: string;
  nativeDecisionNotice?: string;
  resolvedDecisions?: { id: string; attemptId: string; question: string; answer: string; evidence?: string; consequence?: string; planRevision?: "proceed" | "reject" }[];
  archivePath?: string;
  archiveStarted?: number;
  archiveAttemptId?: string;
  archiveCommandReceipt?: { attemptId: string; issuedAt: number; threadId: string; observation: import("./archive-events.ts").ArchiveObservation };
  archiveEvidence?: Evidence;
  archiveGaps?: ArchiveGapRecord[];
  syncPlan?: import("./host-contract.ts").SyncPlan;
  pendingSync?: string[];
  synced?: import("./host-contract.ts").Evidence;
  reports?: Report[];
  createdAt: string;
}

export type ArchiveGapRecord = import("./host-contract.ts").ArchiveGap & {
  id: string;
  attemptId: string;
  issuedAt: number;
  revision: number;
  reference?: string;
  resolved?: true;
};

export interface Finding {
  location: string;
  expected: string;
  evidence: string;
}

interface Round {
  digest: string;
  findings: Finding[];
}

export interface Decision {
  id: string;
  attemptId: string;
  question: string;
  evidence: string;
  consequence: string;
  planRevision?: boolean;
  warning?: string;
  rejectedAnswer?: string;
  interactionId?: string;
  nativeOutcome?: "approved" | "resolved" | "denied" | "cancelled";
  threadId?: string;
  answer?: string;
}

export interface Report {
  id: string;
  state: "pending" | "sending" | "queued" | "delivery-unknown" | "cancelled" | "delivered";
  text: string;
  queuedId?: string;
  sequence?: number;
  acceptedRequestId?: string;
  afterSeq?: number;
  automaticScan?: {
    basis: string;
    afterSeq: number;
    request?: { id: string; seq: number; rejected?: number };
    ambiguous?: boolean;
  };
  dispatchObserved?: "row" | "group";
  dispatchGroup?: {
    leadId: string;
    index: number;
    fingerprint?: string;
    afterSeq?: number;
    lastGroupSize?: number;
    canonical?: true;
    attachmentOnlyGroups?: number[];
  };
  redeliveryEvidence?: string;
}

export interface WorkResult {
  kind: "done" | "clean" | "findings" | "blocked";
  checks: string[];
  findings: Finding[];
  liveProcesses: string[];
  reopenedTasks?: { lines: number[]; rationale: string };
  decision?: Pick<Decision, "question" | "evidence" | "consequence" | "planRevision">;
}

export interface Attempt {
  id: string;
  runId: string;
  generation: number;
  phase: Phase;
  role: Role;
  state: "intent" | "claimed" | "acknowledged" | "settled";
  input: string;
  skill?: import("./phase-skills.ts").SkillSelection;
  before: import("./host-contract.ts").Evidence;
  createdAt: number;
  requestId?: string;
  clearedRequest?: string;
  clearedSequence?: number;
  localWrite?: { before?: string; after?: string; endedAt?: number };
  queuedId?: string;
  dispatchCancelled?: boolean;
  dispatchSettlement?: string;
  result?: WorkResult;
  decisionAnswer?: string;
  archiveRetryApproved?: true;
  archiveGrant?: {
    setup: import("./host-contract.ts").ArchiveSetup;
    threadId: string;
    requestId: string;
    sequence: number;
    zone: string;
    destination: string;
    artifacts: string;
    revoked?: true;
    claim?: {
      binding: import("./host-contract.ts").ArchiveBinding;
      source: import("./host-contract.ts").ArchiveSource;
      command: string;
      at: number;
      foregroundEndedAt?: number;
      invalidated?: "retired" | "started";
      observation?: import("./archive-events.ts").ArchiveObservation;
      launchConflict?: true;
    };
  };
  lateProcesses?: string[];
  processReportRevision?: number;
  processesSettled?: boolean;
  processEvidence?: Record<number, string>;
  stopEvidence?: Pick<Evidence, "full" | "version" | "authorScope"> & { otherInputs?: string; peerMainSpecs?: true };
  workerPayloads?: string[];
  retiringPayloads?: true;
  syncStages?: import("./host-contract.ts").SyncStage[];
  rejectReason?: string;
}

type Db = ReturnType<BbPluginApi["storage"]["database"]>;
type Row = { body: string } | undefined;
type IdRow = { id: string };

const pendingReports = "pending_reports = 1";
const needsWork = `json_extract(body, '$.state') IN ('running', 'stopping') OR ${pendingReports}`;

function decode<T>(row: Row): T | null {
  return row ? JSON.parse(row.body) as T : null;
}

export function phaseFindings(run: Run) {
  return run.phase === "apply" || run.phase === "verify" ? run.repairFindings : run.planFindings;
}

export function openRuns(db: Db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS runs (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL,
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS runs_by_parent ON runs(parent_id);
    CREATE TABLE IF NOT EXISTS claims (
      key TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id)
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id),
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS attempts_by_run ON attempts(run_id);
    CREATE TABLE IF NOT EXISTS main_specs_receipts (
      id INTEGER PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id),
      host_id TEXT NOT NULL,
      planning_root TEXT NOT NULL,
      body TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS main_specs_receipts_by_store ON main_specs_receipts(host_id, planning_root, id);
    CREATE TABLE IF NOT EXISTS workers (
      thread_id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL REFERENCES runs(id),
      role TEXT NOT NULL,
      UNIQUE (run_id, role)
    );
  `);
  db.transaction(() => {
    const columns = db.pragma("table_info(runs)") as { name: string }[];
    if (!columns.some(({ name }) => name === "pending_reports")) {
      db.exec(`
        ALTER TABLE runs ADD COLUMN pending_reports INTEGER NOT NULL DEFAULT 0;
        UPDATE runs SET pending_reports = 1 WHERE EXISTS (
          SELECT 1 FROM json_each(runs.body, '$.reports')
          WHERE type = 'object' AND json_extract(value, '$.state') NOT IN ('delivered', 'cancelled')
        );
      `);
    }
    if (!columns.some(({ name }) => name === "claims_released_at")) {
      db.exec("ALTER TABLE runs ADD COLUMN claims_released_at INTEGER");
    }
    if (!columns.some(({ name }) => name === "claims_released_scope")) {
      db.exec("ALTER TABLE runs ADD COLUMN claims_released_scope TEXT");
    }
    if (!columns.some(({ name }) => name === "sync_write")) {
      // Legacy retirement handoffs left no stage to distinguish them from a cleared Sync turn.
      db.exec(`
        ALTER TABLE runs ADD COLUMN sync_write TEXT;
        UPDATE runs SET sync_write = json_object('id', lower(hex(randomblob(16))), 'baseline',
          json(CASE WHEN json_type(body, '$.verified.mainSpecsIndex') IS NULL
            THEN json_object('mainSpecs', json_extract(body, '$.verified.mainSpecs'))
            ELSE json_object('mainSpecs', json_extract(body, '$.verified.mainSpecs'),
              'mainSpecsIndex', json_extract(body, '$.verified.mainSpecsIndex')) END))
        WHERE (json_extract(body, '$.phase') = 'sync' OR (json_extract(body, '$.phase') = 'archive'
          AND json_extract(body, '$.state') != 'completed' AND coalesce(json_type(body, '$.synced.mainSpecs'), '') != 'text'))
          AND EXISTS (SELECT 1 FROM attempts a WHERE a.run_id = runs.id AND json_extract(a.body, '$.phase') = 'sync'
            AND (json_array_length(a.body, '$.syncStages') > 0 OR (
              (json_extract(a.body, '$.clearedRequest') IS NOT NULL OR json_extract(a.body, '$.clearedSequence') IS NOT NULL
                OR json_extract(a.body, '$.result.kind') = 'done')
              AND EXISTS (SELECT 1 FROM json_each(runs.body, '$.syncPlan.updates') u
                WHERE json_extract(u.value, '$.baseline') IS NOT json_extract(u.value, '$.expected')))));
      `);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS runs_with_work ON runs (id) WHERE ${needsWork};
      CREATE INDEX IF NOT EXISTS runs_with_reports_by_parent ON runs (parent_id) WHERE ${pendingReports};
      CREATE INDEX IF NOT EXISTS runs_by_planning_scope ON runs (
        json_extract(body, '$.hostId'), json_extract(body, '$.workspace.planningRoot')
      );
      CREATE INDEX IF NOT EXISTS runs_with_sync_write_by_store ON runs (
        json_extract(body, '$.hostId'), json_extract(body, '$.workspace.planningRoot')
      ) WHERE sync_write IS NOT NULL;
    `);
  }).immediate();
  const byId = db.prepare("SELECT body FROM runs WHERE id = ?");
  const defaultParentRun = db.prepare(`
    SELECT body FROM runs WHERE id = coalesce(
      (SELECT run_id FROM claims WHERE key = ?),
      (SELECT id FROM runs WHERE parent_id = ? ORDER BY rowid DESC LIMIT 1)
    )
  `);
  const claimed = db.prepare("SELECT runs.body FROM claims JOIN runs ON runs.id = claims.run_id WHERE claims.key = ?");
  const statements = {
    addClaim: db.prepare("INSERT INTO claims (key, run_id) VALUES (?, ?)"),
    removeClaim: db.prepare("DELETE FROM claims WHERE key = ? AND run_id = ?"),
    releaseClaims: db.prepare("DELETE FROM claims WHERE run_id = ?"),
    recordClaimRelease: db.prepare("UPDATE runs SET claims_released_at = ?, claims_released_scope = ? WHERE id = ?"),
    recordMainSpecs: db.prepare("INSERT INTO main_specs_receipts (run_id, host_id, planning_root, body) VALUES (?, ?, ?, ?)"),
    lastMainSpecs: db.prepare("SELECT id, body FROM main_specs_receipts WHERE host_id = ? AND planning_root = ? ORDER BY id DESC LIMIT 1"),
    unsettledPeerSyncs: db.prepare(`
      SELECT r.id, r.sync_write AS receipt, json_extract(r.body, '$.state') AS state,
        json_extract(r.body, '$.generation') AS generation,
        EXISTS (SELECT 1 FROM claims c WHERE c.run_id = r.id
          AND c.key = json_array('closeout', ?, ?)) AS active
      FROM runs r WHERE json_extract(r.body, '$.hostId') = ? AND json_extract(r.body, '$.workspace.planningRoot') = ?
        AND r.id <> ? AND r.sync_write IS NOT NULL
    `),
    syncWrite: db.prepare("SELECT sync_write AS receipt FROM runs WHERE id = ?"),
    setSyncWrite: db.prepare("UPDATE runs SET sync_write = ? WHERE id = ?"),
    restoredSync: db.prepare("UPDATE runs SET sync_write = NULL WHERE id = ? AND json_extract(sync_write, '$.id') = ?"),
    peerMainSpecs: db.prepare(`SELECT body FROM main_specs_receipts WHERE host_id = ? AND planning_root = ?
      AND id > ? AND id <= ? AND run_id <> ? ORDER BY id`),
    localWrites: db.prepare(`
      SELECT a.rowid AS writeOrder, json_extract(a.body, '$.localWrite.before') AS before,
        json_extract(a.body, '$.localWrite.after') AS after
      FROM runs r JOIN attempts a ON a.run_id = r.id
      WHERE json_extract(r.body, '$.hostId') = ? AND json_extract(r.body, '$.workspace.planningRoot') = ?
        AND json_extract(r.body, '$.workspace.checkout') = json_extract(r.body, '$.workspace.planningRoot')
        AND json_type(a.body, '$.localWrite') = 'object'
        AND ( (json_extract(a.body, '$.localWrite.endedAt') >= ? AND json_type(a.body, '$.localWrite.after') = 'text')
          OR (json_type(a.body, '$.localWrite.endedAt') IS NULL AND a.id = json_extract(r.body, '$.attemptId')
            AND ( (json_extract(r.body, '$.state') = 'running' AND json_extract(r.body, '$.generation') = json_extract(a.body, '$.generation'))
              OR (json_extract(r.body, '$.state') = 'stopping' AND json_extract(r.body, '$.generation') = json_extract(a.body, '$.generation') + 1))
            AND EXISTS (SELECT 1 FROM claims c WHERE c.run_id = r.id AND c.key =
              json_array('checkout', json_extract(r.body, '$.hostId'), json_extract(r.body, '$.workspace.checkout')))))
      ORDER BY a.rowid
    `),
    registeredPeers: db.prepare(`
      SELECT json_extract(body, '$.workspace.checkout') AS checkout
      FROM runs WHERE json_extract(body, '$.hostId') = ? AND json_extract(body, '$.workspace.planningRoot') = ?
        AND json_extract(body, '$.workspace.checkout') <> json_extract(body, '$.workspace.planningRoot')
        AND json_extract(body, '$.state') <> 'completed'
    `),
    peerClaims: db.prepare(`
      SELECT id, changeDir, archivePath, releasedScope, active, archiveStarted, artifacts, destination, workspace, change FROM (
        SELECT r.id, json_extract(r.body, '$.workspace.changeDir') AS changeDir,
          json_extract(r.body, '$.archivePath') AS archivePath,
          CASE WHEN json_extract(r.body, '$.phase') = 'archive' AND EXISTS (SELECT 1 FROM claims c
            WHERE c.key = json_array('closeout', json_extract(r.body, '$.hostId'), json_extract(r.body, '$.workspace.planningRoot'))
            AND c.run_id = r.id) THEN json_extract(r.body, '$.archiveStarted') END AS archiveStarted,
          json_extract(r.body, '$.verified.artifacts') AS artifacts, json_extract(r.body, '$.syncPlan.destination') AS destination,
          json_extract(r.body, '$.workspace') AS workspace, json_extract(r.body, '$.request.change') AS change,
          r.claims_released_at AS releasedAt, r.claims_released_scope AS releasedScope, r.rowid AS runOrder,
          EXISTS (SELECT 1 FROM claims c WHERE c.key = json_array('change', json_extract(r.body, '$.hostId'),
            json_extract(r.body, '$.workspace.changeDir')) AND c.run_id = r.id) AS active
        FROM runs r WHERE json_extract(r.body, '$.hostId') = ? AND json_extract(r.body, '$.workspace.planningRoot') = ? AND r.id <> ?
      ) WHERE active OR releasedAt >= ? ORDER BY releasedAt, runOrder
    `),
    start: db.prepare("INSERT INTO runs (id, parent_id, body) VALUES (?, ?, ?)"),
    save: db.prepare("UPDATE runs SET body = ?, pending_reports = ? WHERE id = ?"),
    // Ordering by rowid would otherwise let SQLite scan the full runs table.
    work: db.prepare(`SELECT id FROM runs INDEXED BY runs_with_work WHERE ${needsWork} ORDER BY rowid`),
    workerWork: db.prepare(`
      SELECT runs.id FROM workers JOIN runs INDEXED BY runs_with_work ON runs.id = workers.run_id
      WHERE workers.thread_id = ? AND (${needsWork})
    `),
    parentReportIds: db.prepare(`SELECT id FROM runs WHERE parent_id = ? AND ${pendingReports} ORDER BY rowid`),
    parentReports: db.prepare(`
      SELECT json_extract(body, '$.reports') AS body FROM runs WHERE parent_id = ? AND ${pendingReports} ORDER BY rowid
    `),
    attempt: db.prepare("SELECT body FROM attempts WHERE id = ?"),
    attempts: db.prepare("SELECT body FROM attempts WHERE run_id = ?"),
    saveAttempt: db.prepare(`INSERT INTO attempts (id, run_id, body) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET body = excluded.body`),
    bindWorker: db.prepare("INSERT INTO workers (thread_id, run_id, role) VALUES (?, ?, ?)"),
    workers: db.prepare("SELECT role, thread_id AS id FROM workers WHERE run_id = ?"),
  };
  const legacyVerifySteps = db.prepare(`
    SELECT json_extract(body, '$.phase') AS phase, json_extract(body, '$.state') AS state,
      json_extract(body, '$.result.kind') AS kind, json_extract(body, '$.result.findings') AS findings,
      json_extract(body, '$.before.full') AS digest FROM attempts WHERE run_id = ? ORDER BY rowid
  `);
  function decodeRun(row: Row) {
    const run = decode<Run & { nextFindings?: Finding[] }>(row);
    if (!run) return null;
    // Older runs used one list for both checkers. A retained Verify receipt
    // identifies the repair round even if Review has since replaced its list.
    const previousRepair = run.implementationRounds?.at(-1);
    if (run.followupEvidence && previousRepair?.digest === run.followupEvidence.full) {
      run.repairFindings ??= previousRepair.findings;
    }
    if (run.nextFindings?.length) {
      if (run.phase === "apply" || run.phase === "verify" || run.phase === "review" || (run.phase === "revise" && run.reopenTasks &&
          !run.planRounds?.some((round) => JSON.stringify(round.findings) === JSON.stringify(run.nextFindings)))) {
        run.repairFindings ??= run.nextFindings;
      } else {
        run.planFindings ??= run.nextFindings;
      }
      delete run.nextFindings;
    }
    if (run.repairFindings === undefined && (previousRepair || run.startedApply)) {
      if (run.verified || run.phase === "sync" || run.phase === "archive") {
        run.repairFindings = [];
      } else {
        // Before this change Apply cleared both the handoff and its receipt.
        // Reconstruct the last consumed verdict. A submitted clean result can
        // also have been discarded, so require evidence of entry into closeout.
        const steps = legacyVerifySteps.all(run.id) as { phase: Phase; state: Attempt["state"];
          kind: WorkResult["kind"] | null; findings: string | null; digest: string }[];
        let outstanding = previousRepair?.findings ?? [];
        for (const [index, step] of steps.entries()) {
          if (step.phase === "sync" || step.phase === "archive") outstanding = [];
          if (step.phase !== "verify" || step.state !== "settled" || step.kind !== "findings" || !step.findings) continue;
          const nextPhase = steps[index + 1]?.phase ?? run.phase;
          if (nextPhase === "apply" || (step.digest === previousRepair?.digest && step.findings === JSON.stringify(previousRepair.findings))) {
            outstanding = JSON.parse(step.findings) as Finding[];
          }
        }
        run.repairFindings = outstanding;
      }
    }
    return run;
  }
  const get = (id: string) => decodeRun(byId.get(id) as Row);
  const ownsClaim = (key: string) => decodeRun(claimed.get(key) as Row);
  const parentKey = (id: string) => JSON.stringify(["parent", id]);
  const claimKeys = ({ parentId, workspace, hostId }: RunTarget) => [
    parentKey(parentId),
    JSON.stringify(["checkout", hostId, workspace.checkout]),
    JSON.stringify(["change", hostId, workspace.changeDir]),
  ];
  const worker = db.prepare("SELECT run_id AS runId, role FROM workers WHERE thread_id = ?");
  function workerFor(threadId: string) {
    return worker.get(threadId) as { runId: string; role: Role } | undefined;
  }
  function assertParent(parentId: string) {
    if (workerFor(parentId)) throw new Error("A loop worker cannot control a parent run.");
  }
  function parentRun(parentId: string, runId?: string) {
    const run = runId ? get(runId) : decodeRun(defaultParentRun.get(parentKey(parentId), parentId) as Row);
    if (runId && (!run || run.parentId !== parentId)) throw new Error("This run does not belong to the invoking parent thread.");
    return run;
  }
  function equalRequest(a: StartRequest, b: StartRequest) {
    return !!a.fromExistingPlan === !!b.fromExistingPlan && a.change === b.change && a.brief === b.brief && a.store === b.store && a.checkout === b.checkout;
  }
  function existing(parentId: string, request: StartRequest) {
    const run = ownsClaim(parentKey(parentId));
    if (run && !equalRequest(run.request, request)) throw new Error(`Parent already owns run ${run.id} for ${run.request.change}.`);
    return run;
  }
  function acquire(run: Run) {
    for (const key of claimKeys(run)) {
      const conflict = ownsClaim(key);
      if (conflict && conflict.id !== run.id) throw new Error(`Run ${conflict.id} already claims this checkout or named change.`);
      if (!conflict) statements.addClaim.run(key, run.id);
    }
  }
  const start = db.transaction((target: RunTarget, request: StartRequest) => {
    assertParent(target.parentId);
    const previous = existing(target.parentId, request);
    if (previous) return previous;
    if (!!request.fromExistingPlan !== !!target.handoff) throw new Error("Existing-plan handoff requires validated host evidence.");
    const run: Run = {
      ...target, id: randomUUID(), request, phase: target.handoff ? "review" : "propose", state: "running", generation: 0,
      createdAt: new Date().toISOString(),
    };
    statements.start.run(run.id, run.parentId, JSON.stringify(run));
    acquire(run);
    return run;
  });
  function save(run: Run) {
    const hasPendingReports = run.reports?.some(({ state }) => state !== "delivered" && state !== "cancelled");
    if (statements.save.run(JSON.stringify(run), hasPendingReports ? 1 : 0, run.id).changes !== 1) {
      throw new Error(`Run ${run.id} no longer exists.`);
    }
  }
  function saveAttempt(attempt: Attempt) {
    statements.saveAttempt.run(attempt.id, attempt.runId, JSON.stringify(attempt));
  }
  const closeoutKey = (run: Run) => JSON.stringify(["closeout", run.hostId, run.workspace.planningRoot]);
  function peerCloseout(run: Run) {
    const owner = ownsClaim(closeoutKey(run));
    return owner?.id !== run.id ? owner : null;
  }
  function unsettledPeerSyncs(run: Run) {
    const { hostId, workspace: { planningRoot } } = run;
    const rows = statements.unsettledPeerSyncs.all(hostId, planningRoot, hostId, planningRoot, run.id) as
      { id: string; receipt: string; state: Run["state"]; generation: number; active: number }[];
    return rows.map(({ id, receipt, state, generation, active }) => {
      const write = JSON.parse(receipt) as SyncWrite;
      return { id, state, generation, active: !!active, write, baseline: write.baseline };
    });
  }
  return {
    getAttempt: (id: string | undefined) => id ? decode<Attempt>(statements.attempt.get(id) as Row) : null,
    saveAttempt,
    attempts: (runId: string) => (statements.attempts.all(runId) as { body: string }[])
      .map((row) => decode<Attempt>(row)!),
    db, get, save, parentRun, assertParent, existing, acquire, workerFor,
    releaseCloseout(run: Run) {
      statements.removeClaim.run(closeoutKey(run), run.id);
    },
    archiveClaimOwners(run: Run) {
      return JSON.stringify([...claimKeys(run), closeoutKey(run)].map((key) => ownsClaim(key)?.id ?? null));
    },
    claimCloseout: db.transaction((run: Run) => {
      if (unsettledPeerSyncs(run).length) throw new Error(peerSyncWait);
      const key = closeoutKey(run);
      const previous = ownsClaim(key);
      if (previous && previous.id !== run.id) throw new Error(`Run ${previous.id} holds the planning root's closeout claim.`);
      if (!previous) statements.addClaim.run(key, run.id);
    }).immediate,
    release: db.transaction((runId: string, receipt?: ScopeReceipt[]) => {
      if (statements.releaseClaims.run(runId).changes) {
        statements.recordClaimRelease.run(Date.now(), receipt ? JSON.stringify(receipt) : null, runId);
      }
    }).immediate,
    peerPlanningScopes(run: Run, since: number) {
      const peers = statements.peerClaims.all(run.hostId, run.workspace.planningRoot, run.id, since) as
        { id: string; changeDir: string; archivePath: string | null; releasedScope: string | null; active: number;
          archiveStarted: number | null; artifacts: string | null; destination: string | null; workspace: string; change: string }[];
      const active = new Set<string>();
      const released = new Map<string, ScopeReceipt>();
      const archives: { id: string; workspace: Workspace; change: string; since: number; artifacts: string; destination?: string; recordedPath?: string }[] = [];
      for (const peer of peers) {
        const paths = peer.archivePath ? [peer.changeDir, peer.archivePath] : [peer.changeDir];
        if (peer.active) {
          active.add(peer.changeDir);
          if (peer.archiveStarted && peer.artifacts) archives.push({ id: peer.id, workspace: JSON.parse(peer.workspace) as Workspace, change: peer.change,
            since: peer.archiveStarted, artifacts: peer.artifacts, destination: peer.destination ?? undefined, recordedPath: peer.archivePath ?? undefined });
        } else {
          for (const path of paths) released.delete(path);
          for (const receipt of JSON.parse(peer.releasedScope ?? "[]") as ScopeReceipt[]) released.set(receipt[0], receipt);
        }
      }
      return { active: [...active].sort(), released: [...released.values()], archives };
    },
    localWrites(run: Run, since: number): LocalWrite[] {
      if (!canObserveLocalWrites(run.workspace)) return [];
      const writes = statements.localWrites.all(run.hostId, run.workspace.planningRoot, since) as
        { writeOrder: number; before: string | null; after: string | null }[];
      return writes.map(({ writeOrder, before, after }) => ({ order: writeOrder, before: before ?? undefined, after: after ?? undefined }));
    },
    hasLocalWriteObserver(run: Run) {
      const { planningRoot } = run.workspace;
      const peers = statements.registeredPeers.all(run.hostId, planningRoot) as { checkout: string }[];
      return peers.some(({ checkout }) => canObserveLocalWrites({ planningRoot, checkout }));
    },
    recordMainSpecs(run: Run, synced: Evidence) {
      const verified = run.verified;
      if (!verified || verified.mainSpecs === synced.mainSpecs) return;
      const state = ({ mainSpecs, mainSpecsIndex }: Evidence): MainSpecsState => ({ mainSpecs, mainSpecsIndex });
      statements.recordMainSpecs.run(run.id, run.hostId, run.workspace.planningRoot,
        JSON.stringify({ before: state(verified), after: state(synced) }));
    },
    mainSpecsReceipt(run: Run) {
      const receipt = statements.lastMainSpecs.get(run.hostId, run.workspace.planningRoot) as { id: number } | undefined;
      return receipt?.id ?? 0;
    },
    latestMainSpecs(run: Run) {
      const receipt = statements.lastMainSpecs.get(run.hostId, run.workspace.planningRoot) as { id: number; body: string } | undefined;
      return receipt && { id: receipt.id, ...(JSON.parse(receipt.body) as { before: MainSpecsState; after: MainSpecsState }) };
    },
    unsettledPeerSyncs,
    syncWrite(runId: string): SyncWrite | null {
      const row = statements.syncWrite.get(runId) as { receipt: string | null } | undefined;
      return row?.receipt ? JSON.parse(row.receipt) as SyncWrite : null;
    },
    recordSyncWrite(runId: string, { mainSpecs, mainSpecsIndex }: MainSpecsState) {
      statements.setSyncWrite.run(JSON.stringify({ id: randomUUID(), baseline: { mainSpecs, mainSpecsIndex } }), runId);
    },
    clearSyncWrite(runId: string) {
      statements.setSyncWrite.run(null, runId);
    },
    restoreSync: db.transaction((runId: string, write: SyncWrite, stoppedGeneration?: number, proof?: SyncRestoreProof) => {
      const run = get(runId);
      if (!run || (stoppedGeneration !== undefined && (run.state !== "stopped" || run.generation !== stoppedGeneration ||
          ownsClaim(closeoutKey(run))?.id === run.id))) return false;
      if (proof?.ownerEvidence !== undefined) {
        if (stoppedGeneration === undefined || peerCloseout(run) || write.baseline.mainSpecsIndex !== undefined ||
            proof.observed.mainSpecs !== write.baseline.mainSpecs || proof.observed.mainSpecsIndex === undefined) return false;
      } else if (proof && !sameMainSpecs(write.baseline, proof.observed)) return false;
      if (!statements.restoredSync.run(runId, write.id).changes) return false;
      const { mainSpecs, mainSpecsIndex } = proof?.observed ?? write.baseline;
      const baseline = { mainSpecs, mainSpecsIndex };
      statements.recordMainSpecs.run(runId, run.hostId, run.workspace.planningRoot,
        JSON.stringify({ before: baseline, after: baseline,
          ...(proof?.ownerEvidence !== undefined ? { write, stoppedGeneration, ownerEvidence: proof.ownerEvidence } : {}) }));
      return true;
    }).immediate,
    peerMainSpecs(run: Run, before: number, after: number) {
      return (statements.peerMainSpecs.all(run.hostId, run.workspace.planningRoot, before, after, run.id) as { body: string }[])
        .map(({ body }) => JSON.parse(body) as { before: MainSpecsState; after: MainSpecsState });
    },
    peerCloseout,
    workIds: () => (statements.work.all() as IdRow[]).map(({ id }) => id),
    workerWorkId: (threadId: string) => (statements.workerWork.get(threadId) as IdRow | undefined)?.id,
    parentReportIds: (parentId: string) => (statements.parentReportIds.all(parentId) as IdRow[]).map(({ id }) => id),
    parentReports: (parentId: string) => (statements.parentReports.all(parentId) as { body: string }[])
      .flatMap((row) => decode<Report[]>(row) ?? []),
    start: start.immediate,
    bindWorker: (runId: string, role: Role, threadId: string) =>
      statements.bindWorker.run(threadId, runId, role),
    workers(runId: string): Partial<Record<Role, string>> {
      const rows = statements.workers.all(runId) as { role: Role; id: string }[];
      return Object.fromEntries(rows.map(({ role, id }) => [role, id]));
    },
  };
}

export type Runs = ReturnType<typeof openRuns>;
