import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import type { BbPluginApi, PluginAgentToolContext, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import type { z } from "zod";
import { ArchiveCommandConflict, observeArchiveCommand } from "./archive-events.ts";
import { archiveProgram, archiveSetupProgram } from "./archive-launch.ts";
import { assignment, assignmentInput, checking, parseWorkerDecision, receivedRepairs, workerInstructions, workerParameters } from "./assignment.ts";
import { hostContract, sameWorkspace, maxProcessProbe, type ArchiveGap, type AuthorScope, type Evidence, type SyncPlan } from "./host-contract.ts";
import { assertDelivery, digest, evidenceVersion, implementationScopeDigest } from "./host-evidence.ts";
import { appendReport, deliverReports, reconcileReport, recordReportQueue, redeliverReport, reportAdmission } from "./reports.ts";
import type { ArchiveDisposition, LoopCli } from "./cli.ts";
import { peerSyncWait, sameMainSpecs, sameMainSpecsIndex, type Attempt, type Decision, type MainSpecsState, type Phase, type Run, type Runs } from "./runs.ts";
import { syncFileProgram } from "./sync-write.ts";
import { assignmentMatches, belongsToAttempt, originalAssignment, turnEvidence, unprefix } from "./thread-evidence.ts";
import { phaseSkills, skillCatalog, type SkillSelection } from "./phase-skills.ts";
import { posixWorkerCommand, stagedWorkerCommand, usesStagedPayload } from "./worker-transport.ts";
import { storeImplementationPath } from "./workspace-paths.ts";

type QueueEntry = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["queuedMessages"]["list"]>>[number];
type NativeInteraction = Awaited<ReturnType<BbPluginApi["sdk"]["threads"]["interactions"]["get"]>>;
const assignmentMarker = /^(?:\/openspec-[a-z-]+ [a-z0-9-]+\n\n)?\[openspec-loop assignment ([0-9a-f-]+) generation (\d+)\]/;

const toolName = "openspec_loop_worker";
const proposalProvenance = "The active proposal's provenance is uncertain.";
const checkerDrift = "Workspace inputs changed during a read-only check. The verdict was discarded. Inspect the child and workspace.";
const checkerEvidenceChanged = "The read-only check used an older evidence format. Inspect the child and workspace before resuming with a fresh check.";
const writerEvidenceChanged = "The plan writer used an older evidence format. Inspect Git edits outside the assigned planning artifacts before continuing.";
const mainSpecIndexUnavailable = "The main-spec index could not be compared with the writer's saved evidence. Inspect staged main specs before continuing.";
const authorScopeUnavailable = "The planning-store baseline is unavailable. Inspect the store outside the assigned change before resuming.";
const authorScopeDrift = "Planning-store files or Git index entries changed outside the assigned change and other runs' claimed paths.";
const emptyArtifacts = digest("[]");

function invalidCleanVerdict(phase: Phase, result: Pick<z.infer<typeof workerParameters>, "kind" | "checks" | "findings">) {
  if (!checking(phase) || result.kind !== "clean") return;
  if (result.findings?.length) return "A clean verdict requires zero findings. Submit outstanding findings as a findings verdict.";
  if (phase === "verify" && !result.checks?.some((check) => check.trim())) return "Include at least one nonblank verification check.";
}

function reportedPid(description: string) {
  const pid = Number(/^pid:(\d+)(?:\s|$)/.exec(description)?.[1]);
  return Number.isSafeInteger(pid) && pid >= 2 && pid <= 2_147_483_647 ? pid : undefined;
}

function processReports(attempt: Attempt) {
  const reports = attempt.result?.liveProcesses ?? [];
  const grant = attempt.archiveGrant;
  const launch = grant?.claim ? [`Archive launch and OpenSpec child for grant ${grant.setup.grantId}`] : [];
  return [...launch, ...reports, ...(attempt.lateProcesses ?? []).filter((report) => !reports.includes(report))];
}

function foregroundSettled(attempt: Attempt, index: number) {
  const claim = attempt.archiveGrant?.claim;
  return index === 0 && !!claim && !claim.launchConflict && !claim.observation?.interrupted &&
    (claim.foregroundEndedAt !== undefined || claim.observation?.childSettled === true);
}

function nativeOutcome(interaction: NativeInteraction): Decision["nativeOutcome"] {
  if (interaction.status === "pending" || interaction.status === "resolving") return undefined;
  if (interaction.status !== "resolved") return "cancelled";
  if (!interaction.resolution || !("decision" in interaction.resolution)) return "resolved";
  return interaction.resolution.decision === "deny" ? "denied" : "approved";
}

function reviewClearsApply(run: Run, evidence: Evidence) {
  return run.reviewed?.version === evidenceVersion && evidence.version === evidenceVersion &&
    run.reviewed.meaning === evidence.meaning && sameMainSpecs(run.reviewed, evidence) &&
    (run.reviewedApplyStarted || compareCheckerEvidence(run, run.reviewed, evidence) === "unchanged");
}

function tracksAuthorScope({ phase }: Run) {
  return phase === "propose" || phase === "revise" || phase === "apply";
}

function capturesStoreScope(run: Run) {
  return tracksAuthorScope(run) || checking(run.phase);
}

function isCloseout(phase: Phase) {
  return phase === "sync" || phase === "archive";
}

function mainSpecsCursor(evidence: Evidence) {
  return evidence.mainSpecsReceipt ?? evidence.authorScope?.mainSpecsReceipt;
}

type CurrentStoreScope = AuthorScope & { indexPaths: AuthorScope["paths"] };

function hasStoreScope(scope: AuthorScope | undefined): scope is CurrentStoreScope {
  return scope?.indexPaths !== undefined;
}

function scopedPathsChanged(before: AuthorScope["paths"], after: Map<string, string>, ignored: Set<string>) {
  const previous = new Map(before);
  return [...new Set([...previous.keys(), ...after.keys()])]
    .some((path) => !ignored.has(path) && previous.get(path) !== after.get(path));
}

function localImplementationCovered(root: string, before: CurrentStoreScope, after: CurrentStoreScope) {
  if (!after.localWrites?.length) return false;
  const lastClosed = before.localWrites?.filter(({ after }) => after !== undefined).at(-1)?.order ?? 0;
  const wasActive = before.localWrites?.find(({ after }) => after === undefined)?.order;
  let expected = implementationScopeDigest(root, before);
  for (const write of after.localWrites) {
    if (write.order <= lastClosed) continue;
    if (write.order !== wasActive && write.before !== expected) return false;
    if (write.after === undefined) return true;
    expected = write.after;
  }
  return expected === implementationScopeDigest(root, after);
}

function authorScopeChanged(run: Run, before: CurrentStoreScope, after: CurrentStoreScope, assignedChange?: string) {
  const files = new Map(after.paths);
  const index = new Map(after.indexPaths);
  const ignoredFiles = new Set(after.excluded);
  const ignoredIndex = new Set(after.excluded);
  if (assignedChange) ignoredIndex.add(assignedChange);
  const root = run.workspace.planningRoot;
  if (localImplementationCovered(root, before, after)) {
    for (const [path] of [...before.paths, ...after.paths, ...before.indexPaths, ...after.indexPaths]) {
      if (storeImplementationPath(root, path)) {
        ignoredFiles.add(path);
        ignoredIndex.add(path);
      }
    }
  }
  for (const [path, artifact, staged] of after.released ?? []) {
    if (ignoredFiles.has(path)) continue;
    if ((files.get(path) ?? emptyArtifacts) !== artifact) return true;
    ignoredFiles.add(path);
    if (staged !== undefined) {
      if ((index.get(path) ?? emptyArtifacts) !== staged) return true;
      ignoredIndex.add(path);
    }
  }
  return before.excluded.some((path) => !ignoredFiles.has(path)) ||
    scopedPathsChanged(before.paths, files, ignoredFiles) ||
    scopedPathsChanged(before.indexPaths, index, ignoredIndex);
}

type CheckerEvidence = Pick<Evidence, "version" | "full" | "authorScope">;

function compareCheckerEvidence(run: Run, before: CheckerEvidence | undefined, after: CheckerEvidence | undefined) {
  if (before?.version !== evidenceVersion || after?.version !== before.version) return "incomparable";
  if (before.full !== after.full) return "changed";
  if (!hasStoreScope(before.authorScope) || !hasStoreScope(after.authorScope)) return "incomparable";
  return authorScopeChanged(run, before.authorScope, after.authorScope) ? "changed" : "unchanged";
}

function writerBoundary(run: Run, attempt: Attempt, after: Evidence, peerMainSpecs = false) {
  const { before, phase } = attempt;
  const planWriter = phase === "propose" || phase === "revise";
  const indexComparable = before.mainSpecsIndex !== undefined && after.mainSpecsIndex !== undefined;
  const mainSpecsChanged = (!peerMainSpecs && after.mainSpecs !== before.mainSpecs) || (indexComparable && !sameMainSpecsIndex(before, after));
  if (phase === "apply" && mainSpecsChanged) return "The implementation assignment changed the baseline main specs or their Git index entries.";
  if (phase === "archive" && mainSpecsChanged) return "The Archive assignment changed the main specs or their Git index entries.";
  if (planWriter && mainSpecsChanged) {
    return "The plan writer changed files outside the assigned planning artifacts.";
  }
  if (tracksAuthorScope(run)) {
    const stopped = attempt.stopEvidence?.authorScope ?? after.authorScope;
    if (!hasStoreScope(before.authorScope) || !hasStoreScope(after.authorScope) || !hasStoreScope(stopped)) return authorScopeUnavailable;
    if (authorScopeChanged(run, before.authorScope, stopped, run.workspace.changeDir) ||
        authorScopeChanged(run, before.authorScope, after.authorScope, run.workspace.changeDir)) return authorScopeDrift;
  }
  if (planWriter && before.version === after.version && before.implementation !== after.implementation) {
    return "The plan writer changed files outside the assigned planning artifacts.";
  }
  if (!indexComparable) return mainSpecIndexUnavailable;
  if (planWriter && before.version !== after.version) return writerEvidenceChanged;
}

function checksWriteBoundary(attempt: Attempt) {
  return (attempt.phase === "propose" || attempt.phase === "revise" || attempt.phase === "apply" || attempt.phase === "archive") &&
    (attempt.clearedRequest !== undefined || attempt.clearedSequence !== undefined || !!attempt.result);
}

export function coordinate(bb: BbPluginApi, runs: Runs) {
  const { threads } = bb.sdk;
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const pending = new Set<string>();
  const busy = new Map<string, Promise<void>>();
  const preparingPayloads = new Set<string>();
  const processReportsInFlight = new Map<string, number>();
  const wake = (id: string) => { pending.add(id); };
  const current = (id: string, attemptId: string, generation: number) => {
    const run = runs.get(id);
    return run?.attemptId === attemptId && run.generation === generation && run.state === "running" ? run : null;
  };
  const activeAttempt = (attempt: Attempt) => {
    const latest = runs.getAttempt(attempt.id);
    return latest && (latest.state === "claimed" || latest.state === "acknowledged") &&
      current(attempt.runId, attempt.id, attempt.generation) ? latest : null;
  };
  const rollbackCandidate = (peer: ReturnType<Runs["unsettledPeerSyncs"]>[number]) =>
    peer.state === "stopped" && !peer.active && peer.baseline.mainSpecsIndex !== undefined;
  const reconciling = (run: Run, attempt: Attempt) => {
    const latest = current(run.id, attempt.id, run.generation);
    const recorded = runs.getAttempt(attempt.id);
    return latest && recorded && !!recorded.result === !!attempt.result && (latest.recovering || latest.generation === attempt.generation) ? latest : null;
  };
  const uncertainProposal = (run: Run) => `${proposalProvenance} Inspect ${run.workspace.changeDir}. If it belongs to this run, confirm the exact directory with bb openspec-loop adopt-proposal ${run.id} <change-dir>.`;
  async function peerPlanningScope(run: Run, since: number, signal?: AbortSignal) {
    const scope = runs.peerPlanningScopes(run, since);
    const mainSpecsReceipt = runs.mainSpecsReceipt(run);
    const active = new Set(scope.active);
    const released = new Map(scope.released.map((receipt) => [receipt[0], receipt]));
    for (const { id, recordedPath, ...invocation } of scope.archives) {
      const peer = runs.get(id);
      const attempt = runs.getAttempt(peer?.archiveAttemptId ?? peer?.attemptId);
      const path = await (peer && (attempt?.archiveGrant || peer.archiveCommandReceipt || peer.archivePath) ?
        findRecordedArchive(peer, attempt, signal, false) : host.call("findArchive", { ...invocation, peer: true }, hostOptions(run, signal))).catch(() => undefined);
      if (path !== null || recordedPath) active.delete(invocation.workspace.changeDir);
      if (path && (!recordedPath || path === recordedPath)) {
        released.set(invocation.workspace.changeDir, [invocation.workspace.changeDir, emptyArtifacts]);
        released.set(path, [path, invocation.artifacts]);
      }
    }
    const localWrites = runs.localWrites(run, since);
    return { active: [...active], released: [...released.values()], mainSpecsReceipt, localWrites };
  }
  async function snapshot(run: Run, signal?: AbortSignal) {
    const input = { workspace: run.workspace };
    const options = { hostId: run.hostId, signal };
    const captureEvidence = async (authorScope?: string[]) => {
      const stopped = runs.unsettledPeerSyncs(run).filter(rollbackCandidate);
      const evidence = await host.call("snapshot", { ...input, authorScope }, options);
      for (const peer of stopped) {
        if (sameMainSpecs(peer.baseline, evidence)) runs.restoreSync(peer.id, peer.write, peer.generation, { observed: evidence });
      }
      return evidence;
    };
    if (!capturesStoreScope(run)) {
      const cursor = runs.mainSpecsReceipt(run);
      return { ...await captureEvidence(), mainSpecsReceipt: cursor };
    }

    const attempt = runs.getAttempt(run.attemptId);
    const reviewedSince = run.phase === "apply" ? run.reviewed?.authorScope?.since : undefined;
    const since = attempt?.before.authorScope?.since ?? attempt?.createdAt ?? reviewedSince ?? Date.now();
    const peers = () => peerPlanningScope(run, since, signal);
    const capture = async (scope: Awaited<ReturnType<typeof peers>>) => {
      const evidence = await captureEvidence(scope.active);
      if (!evidence.authorScope) return evidence;
      return { ...evidence, authorScope: { ...evidence.authorScope, released: scope.released, since,
        ...(scope.localWrites.length ? { localWrites: scope.localWrites } : {}),
        mainSpecsReceipt: scope.mainSpecsReceipt } };
    };
    // A peer can acquire or release its change while the host reads the store.
    signal?.throwIfAborted();
    let scope = await peers();
    for (let remaining = 3; remaining > 0; remaining--) {
      signal?.throwIfAborted();
      const captured = await capture(scope).then((evidence) => ({ evidence }), (error: unknown) => ({ error }));
      signal?.throwIfAborted();
      const latest = await peers();
      signal?.throwIfAborted();
      // A peer can replace a main spec mid-read and even settle before the host returns the error.
      if ("error" in captured && run.handoff &&
          (runs.unsettledPeerSyncs(run).length || runs.mainSpecsReceipt(run) > scope.mainSpecsReceipt)) {
        throw new Error(peerSyncWait);
      }
      if (JSON.stringify(latest) === JSON.stringify(scope)) {
        if ("error" in captured) throw captured.error;
        return captured.evidence;
      }
      scope = latest;
    }
    throw new Error("The planning snapshot is stale. The peer scope kept changing during capture.");
  }
  function waitingOnPeerSync(run: Run, evidence: Evidence, peers = runs.unsettledPeerSyncs(run)) {
    if (peers.length) return true;
    const latest = runs.latestMainSpecs(run);
    const cursor = mainSpecsCursor(evidence);
    return !!latest && cursor !== undefined && latest.id > cursor && !sameMainSpecs(latest.after, evidence);
  }
  async function checkPinnedWorkspace(run: Run, cwd: string, signal?: AbortSignal) {
    const selection = run.handoff
      ? { checkout: run.request.checkout, store: run.request.store, fromExistingPlan: true }
      : { checkout: run.workspace.checkout, store: run.workspace.store, allowExisting: true };
    const pinned = await host.call("preflight", { cwd, change: run.request.change, ...selection }, hostOptions(run, signal));
    if (!sameWorkspace(pinned, run.workspace)) throw new Error("The pinned OpenSpec checkout or planning root changed.");
  }

  async function handoffSnapshot(run: Run, cwd: string, signal?: AbortSignal) {
    if (await unresolvedPeerWrites(run, signal)) throw new Error(peerSyncWait);
    await checkPinnedWorkspace(run, cwd, signal);
    const evidence = await snapshot(run, signal);
    const identity = await proposal(run, signal);
    if (waitingOnPeerSync(run, evidence)) throw new Error(peerSyncWait);
    if (!run.handoff || identity !== run.handoff.identity || evidence.plan !== run.handoff.plan ||
        evidence.mainSpecs !== run.handoff.mainSpecs) {
      throw new Error("The existing plan, its directory, or its main-spec baseline differs from the accepted handoff.");
    }
    return evidence;
  }

  async function captureAssignmentEvidence(run: Run, attempt: Attempt, signal: AbortSignal) {
    let evidence: Evidence;
    if (run.handoff) {
      try {
        const environment = await bb.sdk.environments.get({ environmentId: run.environmentId, signal });
        if (environment.hostId !== run.hostId || !environment.path) throw new Error("The pinned handoff workspace is unavailable.");
        evidence = await handoffSnapshot(run, environment.path, signal);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (!signal.aborted && reason !== peerSyncWait && !runs.unsettledPeerSyncs(run).length &&
            current(run.id, attempt.id, attempt.generation)?.handoff) pause(run.id, run.generation, reason);
        throw error;
      }
    } else evidence = await snapshot(run, signal);
    if (waitingOnPeerSync(run, evidence)) throw new Error(peerSyncWait);
    if (attempt.before.full !== evidence.full) throw new Error("The assignment's workspace evidence is stale.");
    if (hasStoreScope(attempt.before.authorScope) &&
        (!hasStoreScope(evidence.authorScope) || authorScopeChanged(run, attempt.before.authorScope, evidence.authorScope))) {
      throw new Error("The assignment's planning-store evidence is stale. Files or Git index entries changed outside the assigned change.");
    }
    if (run.phase === "apply" && !reviewClearsApply(run, evidence)) {
      throw new Error("The plan review no longer clears the current Apply inputs.");
    }
    return evidence;
  }
  function assertPeerWritesSettled(run: Run) {
    if (runs.unsettledPeerSyncs(run).length) throw new Error(peerSyncWait);
  }
  async function unresolvedPeerWrites(run: Run, signal?: AbortSignal) {
    const peers = runs.unsettledPeerSyncs(run);
    if (!peers.some(rollbackCandidate)) return peers.length > 0;
    try {
      return waitingOnPeerSync(run, await snapshot(run, signal));
    } catch (error) {
      signal?.throwIfAborted();
      // The peer may be restoring or writing these files as the host reads them.
      bb.log.warn(String(error));
      return true;
    }
  }
  async function restoreOwnSync(run: Run, attempt?: Attempt) {
    if (!isCloseout(run.phase)) return;
    const write = runs.syncWrite(run.id);
    if (!write || write.baseline.mainSpecsIndex === undefined) return;
    const observed = await snapshot(run).catch((error) => {
      bb.log.warn(String(error));
      return undefined;
    });
    const latest = attempt ? reconciling(run, attempt) : runs.get(run.id);
    if (latest?.state === "running" && latest.generation === run.generation && latest.attemptId === attempt?.id &&
        observed && sameMainSpecs(write.baseline, observed)) runs.restoreSync(run.id, write, undefined, { observed });
    return observed;
  }
  function replacementPeerBaseline(run: Run, before: Evidence, evidence: Evidence) {
    if (!sameMainSpecsIndex(before, evidence) || sameMainSpecs(before, evidence)) return false;
    const from = mainSpecsCursor(before);
    const receipt = runs.latestMainSpecs(run);
    return from !== undefined && !!receipt && receipt.id > from && sameMainSpecs(receipt.after, evidence);
  }
  function releaseUnwrittenCloseout(run: Run) {
    if (isCloseout(run.phase) && !run.archiveStarted && !run.archivePath && !runs.syncWrite(run.id)) runs.releaseCloseout(run);
  }
  function waitForSharedBaseline(run: Run, attempt?: Attempt, blocker = peerSyncWait) {
    runs.db.transaction(() => {
      const latest = attempt ? reconciling(run, attempt) : runs.get(run.id);
      if (latest?.state !== "running" || latest.generation !== run.generation || latest.attemptId !== attempt?.id) return;
      if (blocker === peerSyncWait) releaseUnwrittenCloseout(latest);
      if (latest.blocker !== blocker) runs.save({ ...latest, blocker });
    }).immediate();
  }
  function claimAvailableCloseout(run: Run, attempt?: Attempt) {
    const latest = attempt ? reconciling(run, attempt) : runs.get(run.id);
    if (latest?.state !== "running" || latest.generation !== run.generation || latest.attemptId !== attempt?.id) return false;
    if (runs.unsettledPeerSyncs(latest).length) {
      waitForSharedBaseline(latest, attempt);
      return false;
    }
    const owner = runs.peerCloseout(latest);
    if (owner) {
      waitForSharedBaseline(latest, attempt, `Waiting for run ${owner.id} to finish closeout in the shared planning root.`);
      return false;
    }
    runs.claimCloseout(latest);
    return true;
  }
  async function sharedMainSpecs(run: Run, attempt: Attempt, after: Evidence) {
    const before = attempt.before;
    if (sameMainSpecs(before, after)) return "unchanged";
    if (!sameMainSpecsIndex(before, after)) return "unexplained";
    const from = mainSpecsCursor(before);
    const to = mainSpecsCursor(after);
    if (from === undefined || to === undefined || to < from) return "unexplained";
    let verified: MainSpecsState = before;
    for (const receipt of runs.peerMainSpecs(run, from, to)) {
      if (!sameMainSpecs(verified, receipt.before, after)) return "unexplained";
      verified = receipt.after;
    }
    if (sameMainSpecs(verified, after)) return "verified";
    const peer = runs.peerCloseout(run);
    const plan = peer?.syncPlan;
    if (peer?.phase === "sync" && runs.syncWrite(peer.id) && plan?.specRulesChecked &&
        plan.planDigest === peer.verified?.plan && plan.baselineDigest === verified.mainSpecs && sameMainSpecs(peer.verified, verified, after)) {
      const matches = await host.call("checkSync", { ...closeout(peer), inventory: plan.inventory, updates: plan.updates,
        validate: false, observed: { mainSpecs: after.mainSpecs, stages: runs.getAttempt(peer.attemptId)?.syncStages ?? [] },
      }, hostOptions(run)).then(() => true, () => false);
      if (runs.mainSpecsReceipt(run) !== to) return "recapture";
      const holder = runs.peerCloseout(run);
      if (matches && holder?.id === peer.id && holder.phase === "sync") return "pending";
    }
    return "unexplained";
  }
  const otherInputs = ({ version, implementation, plan, artifacts, meaning, index, changeIndex }: Evidence) =>
    digest(JSON.stringify([version, implementation, plan, artifacts, meaning, index, ...(changeIndex === undefined ? [] : [changeIndex])]));
  const proposal = (run: Run, signal?: AbortSignal) => host.call("proposal", run.workspace, { hostId: run.hostId, signal });
  const planStatus = (run: Run, complete: boolean, signal?: AbortSignal) => host.call("planStatus", {
    workspace: run.workspace, change: run.request.change, complete,
  }, { hostId: run.hostId, signal });
  const pause = runs.db.transaction((id: string, generation: number, blocker: string) => {
    const run = runs.get(id);
    if (run?.generation === generation && run.state === "running") {
      const attempt = runs.getAttempt(run.attemptId);
      if (attempt?.localWrite && attempt.localWrite.endedAt === undefined) {
        // A pause before quiescence cannot certify any later contents.
        runs.saveAttempt({ ...attempt, localWrite: { before: attempt.localWrite.before, endedAt: Date.now() } });
      }
      runs.save(appendReport({ ...run, state: "paused", blocker }, `${id}-${generation}-${run.attemptId ?? run.phase}-blocker`,
        `OpenSpec change ${run.request.change} paused. ${blocker}`));
      wake(id);
    }
  }).immediate;

  async function recoverChild(run: Run, attempt: Attempt) {
    const workers = runs.workers(run.id);
    if (workers[attempt.role]) return workers[attempt.role];
    let threadId: string | undefined;
    const limit = 200;
    for (let offset = 0; ; offset += limit) {
      const children = await threads.list({ parentThreadId: run.parentId, originPluginId: bb.pluginId, includeHidden: true, limit, offset });
      if (!children.length) break;
      const { threads: rows } = await threads.experimental_listPluginMetadata({ pluginId: bb.pluginId, threadIds: children.map(({ id }) => id) });
      for (const { threadId: candidate, metadata } of rows) {
        if (metadata.runId !== run.id || metadata.role !== attempt.role || metadata.launchAttempt !== attempt.id) continue;
        if (threadId && threadId !== candidate) throw new Error("More than one child matches the recorded launch attempt.");
        const worker = children.find(({ id }) => id === candidate);
        if (worker?.environmentId !== run.environmentId || worker.providerId !== run.providerId) {
          throw new Error("The recorded child is outside the pinned environment or provider.");
        }
        threadId = candidate;
      }
      if (children.length < limit) break;
    }
    if (!threadId) return undefined;
    const recoveredId = threadId;
    runs.db.transaction(() => {
      if (!runs.workers(run.id)[attempt.role]) runs.bindWorker(run.id, attempt.role, recoveredId);
    }).immediate();
    return runs.workers(run.id)[attempt.role];
  }

  async function resolveSkill(run: Run): Promise<SkillSelection | undefined> {
    const name = phaseSkills[run.phase];
    if (!name) return undefined;
    const catalog = await skillCatalog(bb, run.projectId, run.environmentId, run.providerId);
    const listed = catalog.find((skill) => skill.name === name);
    if (listed) return { name, origin: listed.origin, argumentHint: listed.argumentHint };
    const origin = await host.call("nativeSkillOrigin", {
      checkout: run.workspace.checkout, provider: run.providerId, name,
    }, hostOptions(run));
    if (origin) return { name, origin, argumentHint: null };
    throw new Error(`The ${run.phase} phase requires the unavailable ${name} skill for provider ${run.providerId}.`);
  }

  async function dispatch(run: Run, attempt: Attempt) {
    const parent = await threads.get({ threadId: run.parentId });
    if (parent.environmentId !== run.environmentId || parent.providerId !== run.providerId ||
        parent.deletedAt !== null || parent.archivedAt !== null) {
      throw new Error("The OpenSpec parent environment or provider changed.");
    }
    const environment = await bb.sdk.environments.get({ environmentId: run.environmentId });
    if (environment.hostId !== run.hostId || !environment.path || environment.status !== "ready" || environment.hostLifecycle !== "active") {
      throw new Error("The pinned OpenSpec workspace is unavailable.");
    }
    const id = runs.workers(run.id)[attempt.role];
    const defaults = await threads.defaultExecutionOptions({ threadId: run.parentId });
    if (await unresolvedPeerWrites(run)) {
      next(run, attempt, run.phase, { blocker: peerSyncWait });
      return;
    }
    if (runs.mainSpecsReceipt(run) > (mainSpecsCursor(attempt.before) ?? 0)) {
      const live = await snapshot(run);
      const waiting = waitingOnPeerSync(run, live);
      if (waiting || !sameMainSpecs(attempt.before, live)) {
        next(run, attempt, run.phase, { blocker: waiting ? peerSyncWait : undefined });
        return;
      }
    }
    if (run.handoff) {
      try {
        await handoffSnapshot(run, environment.path);
      } catch (error) {
        if ((error instanceof Error && error.message === peerSyncWait) || runs.unsettledPeerSyncs(run).length) {
          next(run, attempt, run.phase, { blocker: peerSyncWait });
          return;
        }
        throw error;
      }
    } else await checkPinnedWorkspace(run, environment.path);
    const claimed = runs.db.transaction(() => {
      if (!current(run.id, attempt.id, attempt.generation) || runs.getAttempt(attempt.id)?.state !== "intent") return false;
      assertPeerWritesSettled(run);
      if (isCloseout(run.phase)) runs.claimCloseout(run);
      runs.saveAttempt({ ...attempt, state: "claimed" });
      return true;
    }).immediate();
    if (!claimed) return;
    try {
      if (id) {
        const result = await threads.send({
          threadId: id,
          input: assignmentInput(attempt),
          mode: "queue-if-active",
          // BB prepends a sender banner without shifting command mention ranges.
          // Plugin provenance and the bound worker identify a structured follow-up.
          ...(attempt.skill ? {} : { senderThreadId: run.parentId }),
          originPluginId: bb.pluginId,
        });
        const latest = runs.getAttempt(attempt.id)!;
        runs.saveAttempt({ ...latest, state: "acknowledged",
          queuedId: latest.queuedId ?? (result.delivery === "queued" ? result.queuedMessage.id : undefined) });
      } else {
        const thread = await threads.spawn({
          parentThreadId: run.parentId,
          environment: { type: "reuse", environmentId: run.environmentId },
          projectId: run.projectId,
          providerId: run.providerId,
          ...(defaults?.model ? { model: defaults.model } : {}),
          ...(defaults?.permissionMode ? { permissionMode: defaults.permissionMode } : {}),
          title: `${attempt.role.charAt(0).toUpperCase()}${attempt.role.slice(1)} · ${run.request.change}`,
          parentNotifications: "off",
          origin: "plugin",
          originPluginId: bb.pluginId,
          pluginMetadata: { runId: run.id, role: attempt.role, launchAttempt: attempt.id },
          input: assignmentInput(attempt),
        });
        runs.db.transaction(() => {
          if (!runs.workers(run.id)[attempt.role]) runs.bindWorker(run.id, attempt.role, thread.id);
          runs.saveAttempt({ ...runs.getAttempt(attempt.id)!, state: "acknowledged" });
        }).immediate();
      }
    } catch (error) {
      const latest = runs.get(run.id);
      if (latest?.generation === run.generation && latest.state === "running") {
        const message = error instanceof Error ? error.message : String(error);
        runs.save({ ...latest, blocker: `The worker dispatch acknowledgement was lost. ${message}` });
      }
    }
    wake(run.id);
  }

  function next(run: Run, attempt: Attempt, phase: Phase, values: Partial<Run> = {}) {
    runs.db.transaction(() => {
      const state = reconciling(run, attempt);
      if (!state) return;
      runs.saveAttempt({ ...runs.getAttempt(attempt.id)!, state: "settled" });
      if (values.blocker === peerSyncWait) releaseUnwrittenCloseout(state);
      if (phase === "archive" && values.synced) {
        runs.claimCloseout(state);
        runs.recordMainSpecs(state, values.synced);
        runs.clearSyncWrite(run.id);
      }
      runs.save({ ...state, reportRetries: 0, blocker: undefined, checkerCorrection: undefined, ...values, phase, attemptId: undefined,
        recovering: false });
    }).immediate();
    wake(run.id);
  }

  function handleDrift(run: Run, attempt: Attempt) {
    const question = "The plan changed after Apply started. Does the revised plan retain the agreed scope and acceptance criteria?";
    const decision = { id: randomUUID(), attemptId: attempt.id, question, evidence: "The host plan digest changed beyond task checkbox progress.", consequence: "The plan author will reopen tracked work and the reviewer must clear the revised plan." };
    const details = `${question} ${decision.evidence} ${decision.consequence}\n\nUse bb openspec-loop answer ${run.id} ${attempt.id} ${decision.id} --answer <text>.`;
    next(run, attempt, "revise", {
      state: "paused", decision, reopenTasks: true, reviewed: undefined, verified: undefined,
      reports: appendReport(run, `${attempt.id}-plan-drift`, details).reports,
    });
  }

  const closeout = (run: Run) => ({ workspace: run.workspace, change: run.request.change });
  const archiveCalendar = (run: Run, signal?: AbortSignal, zone = run.syncPlan?.zone) =>
    host.call("destination", { ...closeout(run), zone }, hostOptions(run, signal));
  const hostOptions = (run: Run, signal?: AbortSignal) => ({ hostId: run.hostId, signal });
  const observeArchive = (run: Run, grant: Parameters<typeof observeArchiveCommand>[2]) =>
    observeArchiveCommand(threads, run, grant, usesStagedPayload(run.workspace)
      ? () => host.call("systemCommandProcessor", null, hostOptions(run)) : undefined);
  async function captureLocalImplementation(run: Run, signal?: AbortSignal) {
    return host.call("implementationScope", run.workspace, hostOptions(run, signal)).catch((error) => {
      signal?.throwIfAborted();
      bb.log.warn(String(error));
      return undefined;
    });
  }
  async function closeLocalWrite(run: Run, attempt: Attempt | null) {
    if (!attempt?.localWrite || attempt.localWrite.endedAt !== undefined) return;
    const generation = run.state === "stopping" ? run.generation - 1 : run.generation;
    const after = attempt.generation === generation && runs.hasLocalWriteObserver(run) ? await captureLocalImplementation(run) : undefined;
    return { ...attempt.localWrite, after, endedAt: Date.now() };
  }
  const legacySyncCommand = (run: Run, writeId: string) => `bb openspec-loop settle-sync ${run.id} ${writeId} --evidence <text>`;
  function assertDeliveryInputs(run: Run, evidence: Evidence) {
    const verified = assertDelivery(run.verified, evidence);
    if (!sameMainSpecsIndex(verified, evidence)) throw new Error("Verification evidence changed in the main-spec index.");
    return verified;
  }
  const olderEvidence = (evidence: Evidence | undefined) =>
    !!evidence && (evidence.version ?? 0) < evidenceVersion;
  const legacySyncPlan = (sync: SyncPlan, evidence: Evidence) => olderEvidence(evidence) ||
    (evidence.version === evidenceVersion && sync.updates.some(({ baseline, expected, baselineMode, creationMode }) =>
      baseline === null ? expected !== null && creationMode === undefined : baselineMode === undefined));
  const checkRecordedSync = (run: Run, sync: SyncPlan, validate: boolean, signal?: AbortSignal, pinnedValidation?: boolean) =>
    host.call("checkSync", { ...closeout(run), inventory: sync.inventory, updates: sync.updates, validate, pinnedValidation }, hostOptions(run, signal));
  async function syncCheck(run: Run, validate: boolean, signal?: AbortSignal, pinnedValidation?: boolean) {
    const sync = run.syncPlan;
    if (!sync || !run.verified || sync.baselineDigest !== run.verified.mainSpecs || sync.planDigest !== run.verified.plan) {
      throw new Error("The original Sync inputs are not bound to verification evidence.");
    }
    if (!sync.specRulesChecked) throw new Error("The saved Sync plan has no proof that the captured OpenSpec specs rules were checked.");
    return checkRecordedSync(run, sync, validate, signal, pinnedValidation);
  }
  function unwrittenSyncIndexChanged(run: Run, evidence: Evidence) {
    return run.phase === "sync" && run.verified?.version === evidenceVersion && evidence.version === evidenceVersion &&
      evidence.changeIndex !== run.verified.changeIndex && !run.synced && sameMainSpecs(run.verified, evidence) && !runs.syncWrite(run.id);
  }
  function reverifyUnwrittenSync(run: Run, evidence: Evidence) {
    if (run.attemptId || !unwrittenSyncIndexChanged(run, evidence)) return false;
    reroutePlan(run, evidence, "verify");
    return true;
  }
  async function syncReceipt(run: Run, before: Evidence) {
    if (reverifyUnwrittenSync(run, before)) return;
    assertDeliveryInputs(run, before);
    await syncCheck(run, true);
    const after = await snapshot(run);
    if (reverifyUnwrittenSync(run, after)) return;
    assertDeliveryInputs(run, after);
    if (!sameMainSpecs(before, after)) throw new Error("Main-spec evidence changed while recording Sync.");
    return after;
  }
  async function cleanWorkerPayloads(run: Run, attempt: Attempt | null) {
    const work = runs.getAttempt(attempt?.id);
    const ids = work?.workerPayloads;
    if (!work || !ids?.length) return true;
    if (preparingPayloads.has(work.id)) return false;
    runs.saveAttempt({ ...work, retiringPayloads: true });
    await host.call("cleanWorkerPayloads", { workspace: run.workspace, ids }, hostOptions(run));
    const latest = runs.getAttempt(work.id)!;
    const remaining = latest.workerPayloads?.filter(id => !ids.includes(id));
    runs.saveAttempt({ ...latest, workerPayloads: remaining?.length ? remaining : undefined });
    return !remaining?.length;
  }

  async function cleanSyncStages(run: Run, attempt: Attempt | null) {
    const stages = runs.getAttempt(attempt?.id)?.syncStages;
    if (!attempt || !stages?.length) return;
    if (!run.syncPlan) throw new Error("The recorded Sync staging files have no corresponding plan.");
    await host.call("cleanSyncStages", {
      workspace: run.workspace, stages, updates: run.syncPlan.updates,
    }, hostOptions(run));
    const latest = runs.getAttempt(attempt.id)!;
    const remaining = latest.syncStages?.filter(({ path, token }) => !stages.some((stage) => stage.path === path && stage.token === token));
    runs.saveAttempt({ ...latest, syncStages: remaining?.length ? remaining : undefined });
    if (remaining?.length) throw new Error("Additional Sync stages were recorded during cleanup. Reconcile them before continuing.");
  }
  async function archiveGate(run: Run, signal?: AbortSignal) {
    if (await unresolvedPeerWrites(run, signal)) throw new Error(peerSyncWait);
    await planStatus(run, true, signal);
    await syncCheck(run, true, signal);
    const evidence = await snapshot(run, signal);
    assertDeliveryInputs(run, evidence);
    if (!sameMainSpecs(run.synced, evidence)) throw new Error("The main-spec contents or Git index evidence changed after Sync.");
    return archiveCalendar(run, signal);
  }
  function recordArchiveGap(run: Run, attempt: Attempt, gap: ArchiveGap) {
    const id = digest(JSON.stringify([run.parentId, run.id, attempt.id, run.archiveStarted, gap.kind, gap.path, gap.checkpoint])).slice(0, 24);
    const current = runs.get(run.id);
    if (current?.generation === run.generation && current.attemptId === attempt.id && run.archiveStarted !== undefined) {
      const gaps = current.archiveGaps ?? [];
      if (!gaps.some((item) => item.id === id)) runs.save({ ...current, archiveGaps: [...gaps,
        { ...gap, id, attemptId: attempt.id, issuedAt: run.archiveStarted, revision: 0 }] });
    }
    return `${gap.detail} Reconciliation gap ${id}.`;
  }
  function legacyArchiveGrant(run: Run, attempt: Attempt | null) {
    const threadId = attempt && runs.workers(run.id)[attempt.role];
    if (!attempt || !threadId || !run.archiveStarted || attempt.createdAt > run.archiveStarted || attempt.archiveGrant ||
        !attempt.clearedRequest || attempt.clearedSequence === undefined || (run.archiveAttemptId && run.archiveAttemptId !== attempt.id)) return;
    return { threadId, requestId: attempt.clearedRequest, sequence: attempt.clearedSequence,
      issuedAt: run.archiveStarted, command: `openspec archive ${run.request.change} --skip-specs --json${run.workspace.store ? ` --store ${run.workspace.store}` : ""}` };
  }
  async function findRecordedArchive(run: Run, attempt: Attempt | null, signal?: AbortSignal, persist = true) {
    const invocation = { ...closeout(run), artifacts: run.verified!.artifacts };
    const options = hostOptions(run, signal);
    const grant = attempt?.archiveGrant;
    if (grant) {
      const claim = grant.claim;
      const observed = claim?.observation;
      if (claim && (!attempt.processesSettled || !claim.invalidated)) throw new Error("Archive is waiting for invocation settlement and permit invalidation.");
      if (claim?.launchConflict || observed?.conflictingResult) throw new Error("The retained Archive command conflicts with the recorded invocation or pinned root.");
      const end = observed?.childSettled ? observed.endedAt : observed?.interrupted ? undefined : claim?.foregroundEndedAt;
      const start = observed?.startedAt ?? claim?.at;
      const window = start !== undefined && end !== undefined ? { zone: grant.zone, start, end } : undefined;
      if (run.archivePath && observed?.path && observed.path !== run.archivePath) throw new Error("The retained Archive command conflicts with the recorded archive path.");
      const archivePath = await host.call("confirmArchive", { ...invocation, path: run.archivePath ?? observed?.path,
        source: observed?.path ? undefined : claim?.source, window }, options);
      if (archivePath && (observed?.refusal || observed?.nonLaunch)) {
        throw new Error("The archive on disk conflicts with the exact Archive command's recorded refusal.");
      }
      return archivePath;
    }
    const legacyGrant = legacyArchiveGrant(run, attempt);
    const threadId = legacyGrant?.threadId;
    const stored = run.archiveCommandReceipt;
    const retained = stored?.attemptId === attempt?.id && stored?.threadId === threadId && stored?.issuedAt === run.archiveStarted ? stored?.observation : undefined;
    const observation = legacyGrant ? await observeArchive(run, legacyGrant)
        .catch((error) => { if (error instanceof ArchiveCommandConflict) throw error; return undefined; }) : undefined;
    if (observation?.conflictingResult || (retained && observation && (observation.itemId !== retained.itemId ||
        observation.sequence !== retained.sequence || (observation.path !== undefined && observation.path !== retained.path) ||
        observation.nonLaunch || observation.refusal))) {
      throw new Error("The retained Archive command conflicts with the recorded invocation or pinned root.");
    }
    const proven = observation?.path ? observation : retained;
    if (proven?.path && attempt && threadId) {
      if (run.archivePath && run.archivePath !== proven.path) throw new Error("The retained Archive command conflicts with the recorded archive path.");
      const resolved = await host.call("confirmArchive", { ...invocation, path: proven.path }, options);
      const latest = runs.get(run.id);
      if (persist && resolved && !retained && latest?.generation === run.generation && latest.archiveStarted === run.archiveStarted && latest.attemptId === attempt.id) {
        runs.save({ ...latest, archiveCommandReceipt: { attemptId: attempt.id, issuedAt: run.archiveStarted!, threadId, observation: proven } });
      }
      return resolved;
    }
    const destination = run.syncPlan?.destination;
    const version = run.verified?.version;
    const saved = (version === 5 || version === 6 || version === evidenceVersion) && (!run.archivePath || run.archivePath === destination) ? destination :
      version === 3 && run.archivePath === destination ? run.archivePath : undefined;
    return host.call("confirmArchive", { ...invocation, path: saved }, options).catch((error) => {
      if (persist && attempt && !run.archivePath && /active change is absent and a unique matching archive/.test(String(error))) {
        throw new Error(recordArchiveGap(run, attempt, { kind: "legacy-command", path: run.workspace.changeDir, checkpoint: "Archive clearance",
          detail: "The active change is absent and the original Archive command and destination could not be confirmed.", source: "bb-event" }));
      }
      throw error;
    });
  }
  async function finishArchive(run: Run, attempt: Attempt) {
    if (!run.archiveStarted || !run.verified || (run.archiveAttemptId && run.archiveAttemptId !== attempt.id)) {
      throw new Error("The archive invocation was not recorded for this attempt.");
    }
    const question = attempt.result?.decision?.question;
    const pendingDecision = question && !attempt.decisionAnswer ? attempt.result : undefined;
    const archivePath = await findRecordedArchive(run, runs.getAttempt(attempt.id));
    if (run.archivePath && run.archivePath !== archivePath) {
      pause(run.id, run.generation, `The recorded archive at ${run.archivePath} could not be confirmed. Resolve the archive evidence before resuming.`);
      return true;
    }
    if (!archivePath) return false;
    const live = reconciling(run, attempt);
    if (!live) return true;
    const archived = { ...live, archivePath };
    runs.save(archived);
    if (pendingDecision) {
      pauseForResult(archived, attempt, pendingDecision);
      return true;
    }
    if (await unresolvedPeerWrites(run)) {
      waitForSharedBaseline(archived, attempt);
      return true;
    }
    if (!claimAvailableCloseout(run, attempt)) return true;
    const archivedSnapshot = (archiveEvidenceVersion?: 3 | 5 | 6) => host.call("snapshot", {
      workspace: run.workspace, archivePath, archiveEvidenceVersion,
    }, hostOptions(run));
    const version = run.verified.version;
    const legacyVersion = version === 3 || version === 5 || version === 6 ? version : undefined;
    const migrate = legacyVersion !== undefined;
    const v3 = version === 3;
    const legacyCheck = async (validate: boolean) => {
      if (!run.syncPlan || !run.verified || !run.synced) throw new Error("The original v3 Sync plan or post-Sync receipt is missing.");
      const ref = run.archiveGaps?.find((gap) => gap.kind === "verify-mode" && gap.attemptId === attempt.id &&
        gap.issuedAt === run.archiveStarted && gap.reference?.startsWith("git-blob:"))?.reference;
      const gap = await host.call("checkArchiveV3", { workspace: run.workspace, archivePath, brief: run.request.brief, plan: run.syncPlan,
        verified: run.verified, synced: run.synced, verifyTree: ref?.slice("git-blob:".length), validate }, hostOptions(run));
      if (gap) throw new Error(recordArchiveGap(run, attempt, gap));
    };
    let evidence: Evidence;
    let storeReceipt: NonNullable<AuthorScope["released"]> = [];
    try {
      const legacy = migrate ? await archivedSnapshot(legacyVersion) : undefined;
      evidence = await archivedSnapshot();
      if (legacy) {
        // Reproduce the old verification inputs and the complete post-Sync receipt.
        // The current format has a different local planning partition and index spelling.
        if (!run.synced || legacy.version !== version || evidence.version !== evidenceVersion || run.synced.version !== version ||
            otherInputs(run.verified) !== otherInputs(legacy) || (!v3 && !sameMainSpecsIndex(run.verified, legacy)) ||
            run.synced.full !== legacy.full || (v3 ? run.synced.mainSpecs !== legacy.mainSpecs : !sameMainSpecs(run.synced, legacy)) || runs.syncWrite(run.id) ||
            evidence.plan !== legacy.plan || (v3 ? legacy.mainSpecs !== evidence.mainSpecs : !sameMainSpecs(legacy, evidence))) {
          throw new Error(`The archived workspace does not match the saved verification and Sync evidence from version ${version}.`);
        }
      } else {
        assertDeliveryInputs(run, evidence);
      }
      if (v3) await legacyCheck(true);
      else await syncCheck(run, true, undefined, true);
      storeReceipt = await host.call("planningArtifacts", { workspace: run.workspace, archivePath }, hostOptions(run))
        .catch((error) => {
          if (migrate) throw error;
          bb.log.warn(String(error));
          return [];
        });
      if (legacy && run.verified.authorScope?.indexPaths) {
        // Historical author scope recorded the planning root's index, including in nested worktree layouts.
        const original = new Map(run.verified.authorScope.indexPaths);
        for (const path of [run.workspace.changeDir, archivePath]) {
          const staged = storeReceipt.find(([recorded]) => recorded === path)?.[2];
          if ((original.get(path) ?? emptyArtifacts) !== staged) {
            throw new Error("The planning-store index differs from the saved verification evidence.");
          }
        }
      }
      if (legacy && (storeReceipt.find(([path]) => path === archivePath)?.[1] !== legacy.artifacts ||
          storeReceipt.find(([path]) => path === run.workspace.changeDir)?.[1] !== emptyArtifacts ||
          (await archivedSnapshot(legacyVersion)).full !== legacy.full)) {
        throw new Error(`Delivery evidence changed while revalidating the archived workspace from version ${version}.`);
      }
      const confirmed = await archivedSnapshot();
      if (confirmed.changeIndex !== evidence.changeIndex || confirmed.archiveIndex !== evidence.archiveIndex) {
        throw new Error("The planning-store index changed during final delivery validation.");
      }
      if (confirmed.full !== evidence.full) throw new Error("Delivery evidence changed while checking the archive.");
      if (v3) {
        await legacyCheck(false);
        if ((await archivedSnapshot()).full !== confirmed.full) throw new Error("Current evidence changed during the final v3 delivery check.");
      } else if (!sameMainSpecs(run.synced, evidence)) throw new Error("Main-spec contents or Git index evidence changed after the archive move.");
      if (await findRecordedArchive(archived, runs.getAttempt(attempt.id)) !== archivePath) {
        throw new Error("The active change path reappeared or the recorded archive no longer matches verification.");
      }
      evidence = confirmed;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      pause(run.id, run.generation, `Archive confirmed at ${archivePath}. Delivery requires reconciliation. ${message}`);
      return true;
    }
    const releasedScopes: NonNullable<AuthorScope["released"]> = [run.workspace.changeDir, archivePath].map((path) => {
      const artifacts = path === archivePath ? evidence.artifacts : emptyArtifacts;
      const index = storeReceipt.find(([recorded]) => recorded === path)?.[2];
      return index === undefined ? [path, artifacts] : [path, artifacts, index];
    });
    runs.db.transaction(() => {
      const state = reconciling(run, attempt);
      if (!state || state.decision) return;
      runs.claimCloseout(state);
      const count = run.syncPlan?.updates.length ?? 0;
      const specs = run.syncPlan?.omitted ? "OpenSpec recognized the explicit spec omission." :
        `${count} main ${count === 1 ? "spec" : "specs"} checked against the recorded Sync result.`;
      const report = [
        `Archived OpenSpec change ${run.request.change} at ${archivePath}.`,
        ...(question && attempt.decisionAnswer ? [`Archive scope question\n${question}\n\nOwner's answer\n${attempt.decisionAnswer}`] : []),
        `Verification evidence:\n${(run.verificationChecks ?? []).map((check) => `- ${check}`).join("\n")}`,
        `Main specs: ${specs}`,
        ...evidence.gitStatus.map(({ root, status }) => status
          ? `Outstanding Git edits in ${root}\n\`\`\`text\n${status}\n\`\`\``
          : `Git checkout at ${root} is clean.`),
      ].join("\n\n");
      runs.saveAttempt({ ...runs.getAttempt(attempt.id)!, state: "settled" });
      runs.save(appendReport({ ...state, state: "completed", archivePath, archiveEvidence: migrate ? evidence : undefined,
        archiveGaps: state.archiveGaps?.map((gap) => ({ ...gap, resolved: true })),
        blocker: undefined, recovering: false }, `${run.id}-completion`, report));
      runs.clearSyncWrite(run.id);
      runs.release(run.id, releasedScopes);
    }).immediate();
    return true;
  }

  async function recoverProposal(run: Run, attempt: Attempt, threadId: string) {
    if (run.phase !== "propose" || run.recovering || run.proposeReceipt || attempt.clearedSequence === undefined) return;
    const identity = await proposal(run);
    if (!identity) return;
    const expected = `openspec new change ${run.request.change}${run.workspace.store ? ` --store ${run.workspace.store}` : ""}`;
    const events = await threads.events.list({ threadId, afterSeq: String(attempt.clearedSequence), order: "asc",
      limit: "100", types: ["item/completed", "turn/completed"] });
    const turnEnd = events.findIndex((row) => row.type === "turn/completed");
    const matches = events.slice(0, turnEnd < 0 ? events.length : turnEnd).some((row) => {
      if (row.type !== "item/completed" || row.data.item.type !== "commandExecution") return false;
      const item = row.data.item;
      const invoked = item.command.replace(/^\S+ -l?c (['"])(.*)\1$/, "$2").trim();
      return item.cwd === run.workspace.checkout && item.status === "completed" && item.exitCode === 0 && invoked === expected;
    });
    const latest = runs.get(run.id);
    if (matches && latest?.generation === run.generation && latest.attemptId === attempt.id &&
        !latest.proposeReceipt && await proposal(run) === identity) {
      const active = runs.get(run.id);
      if (active?.generation === run.generation && active.attemptId === attempt.id && !active.proposeReceipt) runs.save({ ...active, proposeReceipt: identity });
    }
  }

  async function settleReportedProcesses(run: Run, attempt: Attempt) {
    const ready = attempt.archiveGrant;
    if (ready?.claim && !ready.claim.observation?.childSettled && !ready.claim.launchConflict) {
      let conflict = false;
      const observation = await observeArchive(run, { ...ready, command: ready.claim.command,
        issuedAt: ready.claim.at, grantId: ready.setup.grantId }).catch((error) => {
        conflict = error instanceof ArchiveCommandConflict;
        return undefined;
      });
      const latest = runs.getAttempt(attempt.id);
      const current = runs.get(run.id);
      if (!latest || latest.processReportRevision !== attempt.processReportRevision || current?.generation !== run.generation ||
          processReportsInFlight.has(attempt.id)) return false;
      if (observation || conflict) {
        attempt = { ...latest, processesSettled: false,
          archiveGrant: { ...ready, claim: { ...ready.claim, observation, launchConflict: conflict ? true : undefined } } };
        runs.saveAttempt(attempt);
      }
    }
    const active = processReports(attempt);
    if (!active.length) return true;
    const pids = active.map(reportedPid);
    if (pids.some((pid, index) => pid === undefined && !foregroundSettled(attempt, index) && !attempt.processEvidence?.[index + 1])) {
      if (attempt.processesSettled) runs.saveAttempt({ ...attempt, processesSettled: false });
      return false;
    }
    if (attempt.processesSettled) return true;
    const known = [...new Set(pids.filter((pid) => pid !== undefined))];
    for (let offset = 0; offset < known.length; offset += maxProcessProbe) {
      if ((await host.call("liveProcesses", known.slice(offset, offset + maxProcessProbe), hostOptions(run))).length) return false;
    }
    const latest = runs.getAttempt(attempt.id);
    if (!latest || latest.processReportRevision !== attempt.processReportRevision ||
        JSON.stringify(processReports(latest)) !== JSON.stringify(active)) return false;
    const grant = latest.archiveGrant;
    const claim = grant?.claim;
    if (grant && claim && !claim.invalidated) {
      const invalidated = await host.call("retireArchive", { workspace: run.workspace, setup: grant.setup, binding: claim.binding }, hostOptions(run));
      const stable = runs.getAttempt(attempt.id);
      const state = runs.get(run.id);
      if (!stable || stable.processReportRevision !== latest.processReportRevision || state?.generation !== run.generation ||
          stable.archiveGrant?.setup.grantId !== grant.setup.grantId || processReportsInFlight.has(attempt.id)) return false;
      if (claim.observation?.nonLaunch && invalidated === "started" && !claim.foregroundEndedAt && !stable.processEvidence?.[1]) {
        runs.saveAttempt({ ...stable, archiveGrant: { ...grant, claim: { ...claim, observation: undefined, launchConflict: true } } });
        return false;
      }
      runs.saveAttempt({ ...stable, processesSettled: true, archiveGrant: { ...grant, claim: { ...claim, invalidated } } });
    } else {
      runs.saveAttempt({ ...latest, processesSettled: true });
    }
    return true;
  }

  function waitForReportedProcesses(run: Run, attempt: Attempt) {
    const latest = runs.get(run.id);
    const recorded = runs.getAttempt(attempt.id);
    if (!latest || !recorded || latest.generation !== run.generation || latest.attemptId !== attempt.id || latest.state !== run.state) return;
    const reports = processReports(recorded).flatMap((description, index) =>
      reportedPid(description) === undefined && !foregroundSettled(recorded, index) && !recorded.processEvidence?.[index + 1] ? [{ number: index + 1, description }] : []);
    const waiting = "The worker reported write-capable activity whose settlement has not been confirmed.";
    const blocker = reports.length ? `${waiting} After verifying that the activity in reports ${reports.map(({ number }) => number).join(", ")} has ended, record evidence with bb openspec-loop settle-process ${run.id} ${attempt.id} <report-number> --evidence <text>.` : waiting;
    const state = { ...latest, blocker };
    const details = reports.map(({ number, description }) => `${number}. ${JSON.stringify(description)}`);
    const reportId = `${attempt.id}-process-settlement`;
    // Later reports can arrive while Stop is draining the same attempt.
    const lastReport = [...(latest.reports ?? [])].reverse().find(({ id }) => id === reportId || id.startsWith(`${reportId}-`));
    const newlyReported = reports.some(({ number }) => !lastReport?.text.includes(`\n\n${number}. `));
    const id = lastReport ? `${reportId}-${reports.map(({ number }) => number).join("-")}` : reportId;
    runs.save(newlyReported ? appendReport(state, id, [blocker, ...details].join("\n\n")) : state);
  }

  function pauseForResult(run: Run, attempt: Attempt, result: NonNullable<Attempt["result"]>, warning?: string) {
    const state = reconciling(run, attempt);
    if (!state) return;
    const decision = result.decision && { id: randomUUID(), attemptId: attempt.id, ...result.decision, warning };
    const blocker = warning ?? decision?.question ?? attempt.rejectReason ?? result.checks[0] ?? "The worker reported a blocker.";
    const move = run.phase === "archive" && run.archivePath ? `Archive move confirmed at ${run.archivePath}.` : undefined;
    const disposition = move || decision?.planRevision ? " --disposition <proceed|reject>" : "";
    const details = decision
      ? `@thread:${runs.workers(run.id)[attempt.role]} needs a scope decision. ${decision.question}\n\nEvidence: ${decision.evidence}\n\nConsequences: ${decision.consequence}\n\nPass the owner's response to bb openspec-loop answer ${run.id} ${attempt.id} ${decision.id} --answer <text>${disposition}.`
      : blocker;
    const report = [move, decision ? warning : undefined, details].filter(Boolean).join("\n\n");
    runs.save(appendReport({ ...state, state: "paused", blocker, decision }, `${attempt.id}${move ? "-archive-confirmed" : ""}-blocked`, report));
  }

  async function consume(run: Run, attempt: Attempt) {
    let after = await restoreOwnSync(run, attempt);
    if (run.phase === "archive" && run.archiveStarted && await finishArchive(run, attempt)) return;
    const result = attempt.result;
    const success = result && result.kind !== "blocked";
    const checker = checking(run.phase);
    const pendingDecision = result?.decision && !attempt.decisionAnswer && !attempt.archiveRetryApproved ? result : undefined;
    if (run.handoff && attempt.rejectReason === peerSyncWait && !success) {
      // The reviewer never cleared begin. A fresh assignment rechecks the handoff after the peer settles.
      if (pendingDecision) pauseForResult(run, attempt, pendingDecision);
      else next(run, attempt, "review", { blocker: peerSyncWait });
      return;
    }
    if (isCloseout(run.phase)) {
      if (after ? waitingOnPeerSync(run, after) : await unresolvedPeerWrites(run)) {
        waitForSharedBaseline(run, attempt);
        if (pendingDecision) pauseForResult(run, attempt, pendingDecision, peerSyncWait);
        return;
      }
      if (!claimAvailableCloseout(run, attempt)) return;
      if (attempt.rejectReason === peerSyncWait && !pendingDecision && !success) {
        next(run, attempt, run.phase);
        return;
      }
    }
    if (run.phase === "archive" && run.archiveStarted && attempt.archiveRetryApproved && !attempt.archiveGrant) {
      await archiveGate(run);
      next(run, attempt, "archive", { archiveStarted: undefined, archiveAttemptId: undefined });
      return;
    }
    if (checker) {
      try {
        after = await snapshot(run);
      } catch (error) {
        if (!pendingDecision) throw error;
        const message = error instanceof Error ? error.message : String(error);
        pauseForResult(run, attempt, pendingDecision, `The read-only workspace could not be confirmed. ${message}`);
        return;
      }
      const recovering = run.recovering || !!attempt.stopEvidence;
      const settled = recovering ? attempt.stopEvidence : after;
      const duringTurn = compareCheckerEvidence(run, attempt.before, settled);
      if (duringTurn === "changed" || (!recovering && duringTurn === "incomparable")) {
        const warning = duringTurn === "changed" ? checkerDrift : checkerEvidenceChanged;
        if (pendingDecision) pauseForResult(run, attempt, pendingDecision, warning);
        else next(run, attempt, run.phase, { state: "paused", blocker: warning,
          reports: appendReport(run, `${attempt.id}-checker-drift`, warning).reports });
        return;
      }
      if (recovering && (duringTurn !== "unchanged" || compareCheckerEvidence(run, settled, after) !== "unchanged")) {
        if (pendingDecision) pauseForResult(run, attempt, pendingDecision);
        else next(run, attempt, run.phase);
        return;
      }
    }
    let writeBoundary: string | undefined;
    let peerMainSpecs: Awaited<ReturnType<typeof sharedMainSpecs>> = "unchanged";
    const planWriter = run.phase === "propose" || run.phase === "revise";
    let discardStaleBaseline = false;
    if (!isCloseout(run.phase) && !checker) {
      if (!attempt.clearedRequest && attempt.clearedSequence === undefined && await unresolvedPeerWrites(run)) {
        waitForSharedBaseline(run, attempt);
        return;
      }
      if (runs.unsettledPeerSyncs(run).length || runs.mainSpecsReceipt(run) > (mainSpecsCursor(attempt.before) ?? 0)) {
        after ??= await snapshot(run);
        const peers = runs.unsettledPeerSyncs(run);
        const waiting = waitingOnPeerSync(run, after, peers);
        if (waiting &&
            (!attempt.clearedRequest || !peers.some(({ baseline }) => sameMainSpecs(baseline, attempt.before, after)))) {
          waitForSharedBaseline(run, attempt);
          return;
        }
        discardStaleBaseline = !waiting && (replacementPeerBaseline(run, attempt.before, after) ||
          (!attempt.clearedRequest && attempt.rejectReason === peerSyncWait && sameMainSpecs(attempt.before, after)));
      }
    }
    if (checksWriteBoundary(attempt)) {
      after ??= await snapshot(run);
      peerMainSpecs = await sharedMainSpecs(run, attempt, after);
      if (peerMainSpecs === "recapture") return;
      discardStaleBaseline &&= !attempt.clearedRequest || peerMainSpecs !== "verified";
      writeBoundary = writerBoundary(run, attempt, after,
        peerMainSpecs === "verified" || peerMainSpecs === "pending" || discardStaleBaseline);
      if (!writeBoundary && peerMainSpecs === "pending") {
        const current = reconciling(run, attempt);
        if (current) runs.save({ ...current, blocker: "Waiting for the peer's Sync to verify the shared main specs." });
        return;
      }
    }
    if (pendingDecision) {
      pauseForResult(run, attempt, pendingDecision, writeBoundary);
      return;
    }
    const grant = attempt.archiveGrant;
    if (run.phase === "archive" && grant) {
      const claim = grant.claim;
      const observation = claim?.observation;
      const safe = !claim || (attempt.processesSettled && !!claim.invalidated && !claim.launchConflict &&
        (observation?.nonLaunch ? claim.invalidated === "retired" : !!observation?.refusal));
      if (safe && (run.recovering || attempt.archiveRetryApproved)) {
        if (claim) await host.call("checkArchiveActive", { ...closeout(run), source: claim.source, artifacts: grant.artifacts }, hostOptions(run));
        await archiveGate(run);
        const live = reconciling(run, attempt);
        if (!live) return;
        if (!claim) runs.saveAttempt({ ...attempt, archiveGrant: { ...grant, revoked: true } });
        next(live, attempt, "archive", { archiveStarted: undefined, archiveAttemptId: undefined, archiveCommandReceipt: undefined });
        return;
      }
      if (!claim && !grant.revoked) runs.saveAttempt({ ...attempt, archiveGrant: { ...grant, revoked: true } });
      const outcome = observation?.nonLaunch ? `BB ${observation.nonLaunch} the Archive shell submission.` :
        observation?.refusal ? `The Archive command refused before moving the change (${observation.refusal}).` :
        safe ? "The Archive launch grant was revoked before it was claimed." : "The Archive outcome remains unproven.";
      pause(run.id, run.generation, safe ? `${outcome} Restore the original approved evidence and Resume to recheck Archive.` : outcome);
      return;
    }
    const requiresReview = planWriter && run.recovering && success &&
      (writeBoundary === writerEvidenceChanged || writeBoundary === mainSpecIndexUnavailable);
    if (writeBoundary && !requiresReview) {
      if (writeBoundary === authorScopeUnavailable || (writeBoundary === authorScopeDrift && attempt.stopEvidence?.authorScope)) {
        next(run, attempt, run.phase, { state: "paused", blocker: writeBoundary,
          reports: appendReport(run, `${attempt.id}-author-scope`, writeBoundary).reports });
      } else {
        pause(run.id, run.generation, writeBoundary);
      }
      return;
    }
    if (discardStaleBaseline) {
      // A verified current store can replace a stale starting snapshot, but cannot validate that turn's outcome.
      next(run, attempt, run.phase);
      return;
    }
    if (run.phase === "propose" && await proposal(run) !== (run.proposeReceipt ?? null)) {
      pause(run.id, run.generation, uncertainProposal(run));
      return;
    }
    if (!checker && success && attempt.stopEvidence) {
      after ??= await snapshot(run);
      const verifiedPeerOnly = peerMainSpecs === "verified" && attempt.stopEvidence.peerMainSpecs &&
        otherInputs(after) === attempt.stopEvidence.otherInputs;
      if (after.version === attempt.stopEvidence.version && after.full !== attempt.stopEvidence.full && !verifiedPeerOnly) {
        pause(run.id, run.generation, "The saved worker outcome could not be confirmed against the workspace at Stop. Its result was preserved for reconciliation.");
        return;
      }
    }
    if (run.recovering && !success && !checker) {
      const archiveStarted = run.phase === "archive" && olderEvidence(run.verified) ? run.archiveStarted : undefined;
      if (run.phase === "archive" && run.archiveStarted && archiveStarted === undefined) await archiveGate(run);
      next(run, attempt, run.phase, { archiveStarted, archiveAttemptId: archiveStarted === undefined ? undefined : run.archiveAttemptId });
      return;
    }
    const deniedBegin = attempt.rejectReason && !attempt.clearedRequest && attempt.clearedSequence === undefined;
    if (run.phase === "sync" && ((!result && deniedBegin) || (result?.kind === "blocked" && !result.decision))) {
      after ??= await snapshot(run);
      if (unwrittenSyncIndexChanged(run, after)) {
        // Either begin or the first file grant can encounter drift. Recheck the baseline on admission.
        next(run, attempt, "sync");
        return;
      }
    }
    if (attempt.rejectReason && (!result || (result.kind === "blocked" && !result.decision && /stale|lineage/.test(attempt.rejectReason)))) {
      if (!/stale|lineage/.test(attempt.rejectReason) && !run.recovering) {
        pause(run.id, run.generation, attempt.rejectReason);
        return;
      }
      const fresh = after ?? await snapshot(run);
      if (run.startedApply && run.reviewed && fresh.meaning !== run.reviewed.meaning) handleDrift(run, attempt);
      else if (run.phase === "apply" && fresh.full !== attempt.before.full) next(run, attempt, "review", { reviewed: undefined });
      else next(run, attempt, run.phase);
      return;
    }
    if (!result) {
      if (run.recovering || (!run.reportRetries && (checker || run.phase === "propose"))) {
        next(run, attempt, run.phase, { reportRetries: run.recovering ? 0 : 1 });
        return;
      }
      pause(run.id, run.generation, "The worker turn ended without a current structured result. Resume to reconcile and reassign it.");
      return;
    }
    if (result.kind === "blocked" && run.recovering) {
      next(run, attempt, run.phase);
      return;
    }
    after ??= await snapshot(run);
    if (result.kind === "blocked") {
      pauseForResult(run, attempt, result);
      return;
    }
    switch (run.phase) {
      case "propose":
      case "revise": {
        const tracking = await planStatus(run, false);
        const reopened = run.reopenTasks ? result.reopenedTasks : undefined;
        if (reopened && reopened.lines.some((line) => !tracking.tasks.some((task) => task.line === line && !task.done))) {
          throw new Error("The affected tasks must be reopened before the revised plan can return to Review.");
        }
        if (run.reopenTasks && !reopened && tracking.remaining !== tracking.total) {
          throw new Error("Reopen all tracked tasks before the revised plan can return to Review.");
        }
        next(run, attempt, "review", {
          planFindings: undefined, reopenedTasks: reopened,
          ...(writeBoundary ? { state: "paused", blocker: writeBoundary,
            reports: appendReport(run, `${attempt.id}-writer-evidence-changed`, writeBoundary).reports } : {}),
        });
        return;
      }
      case "review":
      case "verify": {
        const review = run.phase === "review";
        if (!review && run.reviewed?.meaning !== after.meaning) {
          handleDrift(run, attempt);
          return;
        }
        if (!review && !receivedRepairs(attempt, run.repairFindings)) {
          next(run, attempt, "verify");
          return;
        }
        const correction = invalidCleanVerdict(run.phase, result);
        if (correction) {
          next(run, attempt, run.phase, { checkerCorrection: correction });
          return;
        }
        if (result.kind === "findings") {
          const history = (review ? run.planRounds : run.implementationRounds) ?? [];
          const fingerprint = (value: typeof result.findings) => JSON.stringify(value.map(({ location, expected }) =>
            [location.toLowerCase().trim(), expected.toLowerCase().trim()]).sort());
          const stalled = history.some((round) => round.digest === after.full && fingerprint(round.findings) === fingerprint(result.findings));
          const rounds = [...history, { digest: after.full, findings: result.findings }];
          const fields = review ? { planRounds: rounds, planFindings: result.findings } :
            { implementationRounds: rounds, repairFindings: result.findings, followupEvidence: after };
          const limit = stalled || rounds.length >= 8;
          next(run, attempt, review ? "revise" : "apply", {
            ...fields, ...(limit ? { state: "paused" } : {}),
          });
          if (limit) {
            const state = runs.get(run.id);
            if (state?.state === "paused") {
              const blocker = stalled ? "The same findings recurred on unchanged inputs." : "The eight-round checker budget was exhausted.";
              runs.save(appendReport({ ...state, blocker }, `${attempt.id}-round-limit`,
                `${blocker} Review @thread:${runs.workers(run.id)[attempt.role]} and the current findings in status for run ${run.id}.`));
            }
          }
          return;
        }
        const unstarted = review && !!run.request.fromExistingPlan && !run.startedApply;
        const tracking = unstarted ? undefined : await planStatus(run, !review);
        let approvedTasks = tracking?.tasks.map(({ line, description }) => ({ line, description }));
        let matched = true;
        let blocker: string | undefined;
        if (review && !tracking?.omitted) {
          try {
            const checked = await host.call("checkReviewSync", {
              ...closeout(run), ...(unstarted && { unstarted }), reviewed: { plan: after.plan, mainSpecs: after.mainSpecs },
            }, hostOptions(run));
            if (Array.isArray(checked)) approvedTasks = checked;
            else matched = checked && !unstarted;
          } catch (error) {
            blocker = (error instanceof Error ? error.message : String(error)) || "Could not check the reviewed Sync projection.";
          }
        }
        const confirmed = await snapshot(run);
        if (!matched || compareCheckerEvidence(run, after, confirmed) !== "unchanged") {
          next(run, attempt, run.phase);
          return;
        }
        if (blocker) {
          next(run, attempt, "review", { state: "paused", blocker, reviewed: undefined,
            reports: appendReport(run, `${attempt.id}-review-sync`, blocker).reports });
          return;
        }
        if (review) next(run, attempt, "apply", {
          reviewed: after, reviewedApplyStarted: false, approvedTasks,
          planFindings: undefined, followupEvidence: undefined, reopenTasks: false, reopenedTasks: undefined,
        });
        else next(run, attempt, "sync", { verified: after, verificationChecks: result.checks, repairFindings: [], followupEvidence: undefined });
        return;
      }
      case "sync": {
        if (run.syncPlan && run.verified && legacySyncPlan(run.syncPlan, run.verified)) {
          next(run, attempt, "sync");
          return;
        }
        const synced = await syncReceipt(run, after);
        if (synced) next(run, attempt, "archive", { synced });
        return;
      }
      case "archive":
        throw new Error("The Archive assignment ended without a confirmed move.");
      case "apply":
        if (run.reviewed?.meaning !== after.meaning) {
          handleDrift(run, attempt);
          return;
        }
        if (peerMainSpecs === "verified") {
          next(run, attempt, "review", { reviewed: undefined, reviewedApplyStarted: false, verified: undefined, followupEvidence: undefined });
          return;
        }
        if (!receivedRepairs(attempt, run.repairFindings) || (run.repairFindings?.length && !result.checks.some((check) => check.trim()))) {
          // Reissue a settled legacy repair that lacked either its findings or its checks.
          next(run, attempt, "apply", { followupEvidence: undefined });
          return;
        }
        await planStatus(run, true);
        next(run, attempt, "verify", { followupEvidence: undefined });
        return;
    }
  }

  function reroutePlan(run: Run, evidence: Evidence, phase: "review" | "verify", restored?: NonNullable<ReturnType<Runs["syncWrite"]>>) {
    runs.db.transaction(() => {
      let latest = runs.get(run.id);
      if (!latest || latest.state !== "running" || latest.generation !== run.generation || latest.attemptId) return;
      if (restored) runs.restoreSync(run.id, restored, undefined, { observed: evidence });
      if (latest.phase === "sync" || latest.phase === "archive") {
        runs.releaseCloseout(latest);
        latest = { ...latest, syncPlan: undefined, pendingSync: undefined, synced: undefined, verificationChecks: undefined, recovering: false };
      }
      if (latest.startedApply && latest.reviewed && latest.reviewed.meaning !== evidence.meaning) {
        const provisional = assignment(latest, evidence);
        runs.saveAttempt(provisional);
        runs.save({ ...latest, attemptId: provisional.id });
        handleDrift(latest, provisional);
        return;
      }
      runs.save({
        ...latest, phase, blocker: undefined, reviewed: phase === "review" ? undefined : latest.reviewed, verified: undefined,
      });
    }).immediate();
    wake(run.id);
  }

  async function refreshUnwrittenSync(run: Run, before: Evidence, sync: SyncPlan, verified: Evidence) {
    const reason = "The saved Sync plan uses older evidence. Its original unwritten baseline could not be confirmed, so the plan was preserved for reconciliation.";
    const archiving = run.phase === "archive";
    const syncWrite = runs.syncWrite(run.id);
    // Earlier recovery could clear archiveStarted. Prior writer clearance
    // leaves the invocation ambiguous even if that timestamp was lost.
    if (run.archiveStarted || run.archivePath || (archiving && runs.attempts(run.id).some((attempt) =>
      attempt.phase === "archive" && (attempt.clearedRequest !== undefined || attempt.clearedSequence !== undefined)))) {
      throw new Error("The saved closeout uses older evidence and an Archive attempt may have started. The recorded state was preserved for reconciliation.");
    }
    const writes = sync.updates.filter(({ baseline, expected }) => baseline !== expected);
    const receipt = run.synced;
    const uncertainSync = archiving
      ? writes.length > 0 || (run.pendingSync?.length ?? 0) > 0 ||
        (receipt !== undefined && (receipt.mainSpecs !== verified.mainSpecs || receipt.plan !== verified.plan))
      : receipt !== undefined;
    if (uncertainSync ||
        sync.baselineDigest !== verified.mainSpecs || before.mainSpecs !== verified.mainSpecs ||
        (verified.mainSpecsIndex !== undefined && !sameMainSpecsIndex(verified, before)) ||
        sync.planDigest !== verified.plan || before.plan !== verified.plan) throw new Error(reason);
    let pending: string[];
    try {
      pending = await host.call("checkSyncBaseline", {
        workspace: run.workspace, inventory: sync.inventory, updates: sync.updates, baselineDigest: verified.mainSpecs,
      }, hostOptions(run));
    } catch (error) {
      throw new Error(`${reason} ${error instanceof Error ? error.message : String(error)}`);
    }
    if (writes.length !== pending.length || writes.some(({ path }) => !pending.includes(path))) throw new Error(reason);
    const confirmed = await snapshot(run);
    if (confirmed.full !== before.full) throw new Error(reason);
    if (syncWrite && !sameMainSpecs(syncWrite.baseline, confirmed)) {
      if (syncWrite.baseline.mainSpecs === confirmed.mainSpecs && syncWrite.baseline.mainSpecsIndex === undefined) {
        throw new Error(`The legacy Sync receipt has no main-spec index evidence. Stop the run and, after verifying the index, use ${legacySyncCommand(run, syncWrite.id)}.`);
      }
      throw new Error(reason);
    }
    reroutePlan(run, confirmed, "verify", syncWrite ?? undefined);
  }

  async function reconcile(id: string) {
    let run = runs.get(id);
    if (!run) return;
    if (run.state === "stopping") {
      await reconcileStop(run);
      return;
    }
    if (run.state !== "running") return;
    let attempt = runs.getAttempt(run.attemptId);
    if (!attempt || attempt.state === "intent") {
      // These attempts have no dispatched work. Reconcile this run even if its peer is waiting too.
      await restoreOwnSync(run, attempt ?? undefined);
    }
    if (!attempt) {
      // Observe a stopped peer's complete rollback before admitting new work.
      if (await unresolvedPeerWrites(run)) {
        waitForSharedBaseline(run);
        return;
      }
      if (isCloseout(run.phase)) {
        const generation = run.generation;
        if (!claimAvailableCloseout(run)) return;
        if (run.syncPlan && run.verified && legacySyncPlan(run.syncPlan, run.verified)) {
          const before = await snapshot(run);
          if (before.version !== evidenceVersion) throw new Error("The host has not provided current verification evidence.");
          await refreshUnwrittenSync(run, before, run.syncPlan, run.verified);
          return;
        }
        if (run.phase === "sync") {
          const before = await snapshot(run);
          const peerReplacedBaseline = run.verified && replacementPeerBaseline(run, run.verified, before);
          if (reverifyUnwrittenSync(run, before)) return;
          if ((!run.syncPlan && before.full !== run.verified?.full) ||
              (peerReplacedBaseline && !runs.syncWrite(run.id))) {
            reroutePlan(run, before, "verify");
            return;
          }
          const verified = assertDeliveryInputs(run, before);
          let sync = run.syncPlan ?? null;
          // A plan saved by an earlier build can be recreated while the full
          // verified workspace still matches, before any partial Sync effects.
          if (sync && (!sync.baselineDigest || !sync.planDigest || !sync.specRulesChecked) && before.full === verified.full) sync = null;
          if (!sync) {
            try {
              sync = await host.call("prepareSync", {
                ...closeout(run), verified: { plan: verified.plan, mainSpecs: verified.mainSpecs },
              }, hostOptions(run));
            } catch (error) {
              const fresh = await snapshot(run);
              if (fresh.full === before.full) throw error;
              reroutePlan(run, fresh, "verify");
              return;
            }
            const fresh = await snapshot(run);
            if (!sync || sync.baselineDigest !== verified.mainSpecs || sync.planDigest !== verified.plan || fresh.full !== before.full) {
              reroutePlan(run, fresh, "verify");
              return;
            }
          }
          const calendar = await archiveCalendar(run, undefined, sync.zone);
          const latest = runs.get(id);
          if (!latest || latest.state !== "running" || latest.generation !== generation) return;
          run = { ...latest, syncPlan: { ...sync, ...calendar } };
          runs.save(run);
          const pendingSync = await syncCheck(run, false);
          if (!pendingSync.length) {
            const synced = await syncReceipt(run, await snapshot(run));
            if (!synced) return;
            runs.db.transaction(() => {
              const current = runs.get(id);
              if (!current || current.phase !== "sync" || current.state !== "running" || current.generation !== generation) return;
              runs.claimCloseout(current);
              runs.recordMainSpecs(current, synced);
              runs.clearSyncWrite(current.id);
              runs.save({ ...current, phase: "archive", synced, pendingSync });
            }).immediate();
            wake(id);
            return;
          }
          const current = runs.get(id);
          if (!current || current.state !== "running" || current.generation !== generation) return;
          run = { ...current, pendingSync };
          runs.save(run);
        } else {
          if (run.archiveStarted || run.archivePath) throw new Error("The recorded Archive invocation has no retained attempt. Reconcile it before dispatching Archive.");
          const calendar = await archiveGate(run);
          const current = runs.get(id);
          if (!current || current.state !== "running" || current.generation !== generation) return;
          run = { ...current, syncPlan: { ...current.syncPlan!, ...calendar } };
          runs.save(run);
        }
      }
      if (run.phase === "propose") {
        const identity = await proposal(run);
        if (identity !== (run.proposeReceipt ?? null)) throw new Error(uncertainProposal(run));
      }
      const before = await snapshot(run);
      if (waitingOnPeerSync(run, before)) {
        waitForSharedBaseline(run);
        return;
      }
      if (reverifyUnwrittenSync(run, before)) return;
      if (run.phase === "apply" && run.followupEvidence && run.followupEvidence.full !== before.full && reviewClearsApply(run, before)) {
        const latest = runs.get(id);
        if (latest?.state === "running" && latest.generation === run.generation) {
          runs.save({ ...latest, phase: "verify", followupEvidence: undefined });
          wake(id);
        }
        return;
      }
      if (run.phase === "verify" && run.reviewed?.meaning !== before.meaning) {
        reroutePlan(run, before, "review");
        return;
      }
      if (run.phase === "apply" && !reviewClearsApply(run, before)) {
        reroutePlan(run, before, "review");
        return;
      }
      attempt = assignment(run, before, await resolveSkill(run));
      const latest = runs.get(id);
      if (latest?.state !== "running" || latest.generation !== run.generation || latest.attemptId) return;
      runs.db.transaction(() => {
        assertPeerWritesSettled(latest);
        runs.saveAttempt(attempt!);
        const waiting = latest.blocker === peerSyncWait || latest.blocker?.endsWith("to finish closeout in the shared planning root.");
        runs.save({ ...latest, blocker: waiting ? undefined : latest.blocker, attemptId: attempt!.id });
      }).immediate();
    }
    if (attempt.state === "intent") {
      if (isCloseout(run.phase) && !runs.unsettledPeerSyncs(run).length && !claimAvailableCloseout(run, attempt)) return;
      await dispatch(run, attempt);
      return;
    }
    const threadId = await recoverChild(run, attempt);
    if (!threadId) throw new Error("The worker spawn is unacknowledged and an existing child could not be proven.");
    const [thread, queue, evidence, interactions] = await Promise.all([
      threads.get({ threadId }), threads.queuedMessages.list({ threadId }), turnEvidence(threads, threadId),
      threads.interactions.list({ threadId }),
    ]);
    const recorded = acknowledgeObservedDispatch(attempt.id, evidence, queue);
    if (recorded.dispatchCancelled && !recorded.requestId && !recorded.clearedRequest && !recorded.result) {
      throw new Error("BB cancelled the queued OpenSpec Loop assignment. Stop and resume the run to request a new assignment.");
    }
    const liveInteraction = interactions.find((entry) => entry.status === "pending" || entry.status === "resolving");
    if (liveInteraction && evidence.liveId && belongsToAttempt(evidence.requests, evidence.liveId, recorded, bb.pluginId)) {
      const history = await threads.events.list({
        threadId, order: "desc", limit: "30", types: ["system/interaction/lifecycle"],
      });
      const event = history.find((row) => row.type === "system/interaction/lifecycle" &&
        row.data.interaction.id === liveInteraction.id && row.data.interaction.status === "pending");
      const state = current(run.id, attempt.id, attempt.generation);
      if (state && state.decision?.interactionId !== liveInteraction.id) {
        const kind = liveInteraction.payload.kind;
        const question = kind === "approval" ? "BB is waiting for a native approval." : "BB is waiting for a native question.";
        const link = `@thread:${threadId}${event ? `#msg=${event.seq}` : ""}`;
        const decision = { id: randomUUID(), attemptId: attempt.id, interactionId: liveInteraction.id, threadId, question,
          evidence: `Open the original interaction ${liveInteraction.id} in ${link}.`,
          consequence: "BB delivers the resolution to the waiting worker turn.",
        };
        runs.save(appendReport({ ...state, decision }, `${attempt.id}-native-${liveInteraction.id}`,
          `Run ${run.id}, attempt ${attempt.id}. ${question} ${decision.evidence} ${decision.consequence}`));
      }
      return;
    }
    if (liveInteraction && recorded.workerPayloads?.length) return;
    if (run.decision?.interactionId && run.decision.threadId === threadId) {
      const interaction = await threads.interactions.get({ threadId, interactionId: run.decision.interactionId });
      const state = current(run.id, attempt.id, attempt.generation);
      if (state?.decision?.interactionId === run.decision.interactionId) {
        const outcome = nativeOutcome(interaction);
        if (!outcome) return;
        if (outcome === "cancelled" || outcome === "denied") {
          const decision = state.decision!;
          runs.save({ ...state, decision: { ...decision, nativeOutcome: outcome } });
          if (!recorded.archiveGrant?.claim) {
            pause(run.id, run.generation, "The native BB interaction was denied or cancelled.");
            return;
          }
        } else {
          runs.save({ ...state, decision: undefined });
        }
      }
    }
    if (thread.runtime.displayStatus !== "idle" && thread.runtime.displayStatus !== "error") return;
    const queued = queue.filter((row) => owned(row, recorded, evidence));
    const heldForSync = queued.some(({ waitingOn }) => waitingOn?.kind === "plugin" && waitingOn.reason.includes(peerSyncWait));
    if (queued.length && !heldForSync && !runs.unsettledPeerSyncs(run).length) return;
    const timeline = await threads.timeline({ threadId, segmentLimit: "1" });
    if (timeline.activeBackgroundCommands.length) {
      const state = runs.get(id);
      if (state?.generation === run.generation && state.state === "running") {
        runs.save({ ...state, blocker: "Waiting for the worker's write-capable background commands to settle." });
      }
      return;
    }
    const settled = runs.getAttempt(recorded.id)!;
    if (preparingPayloads.has(settled.id) || processReportsInFlight.has(settled.id)) return;
    if (queued.length) {
      if (!await settleReportedProcesses(run, settled)) {
        waitForReportedProcesses(run, settled);
        return;
      }
      const after = await restoreOwnSync(run, settled);
      if (after ? waitingOnPeerSync(run, after) : await unresolvedPeerWrites(run)) {
        waitForSharedBaseline(run, settled);
        return;
      }
      const latest = reconciling(run, settled);
      if (latest && heldForSync) {
        if (isCloseout(latest.phase) && !claimAvailableCloseout(latest, settled)) return;
        if (latest.blocker === peerSyncWait || latest.blocker?.endsWith("to finish closeout in the shared planning root.")) {
          runs.save({ ...latest, blocker: undefined });
        }
        // BB's paced pass may skip a row this time, so its persisted wait drives another recheck.
        await bb.experimental_hooks.recheck("message.dispatch").catch((error) => bb.log.warn(String(error)));
      }
      return;
    }
    if (!settled.requestId && !settled.result && !settled.rejectReason) {
      throw new Error("The worker dispatch is unacknowledged and a completed delivery could not be proven.");
    }
    if (!await settleReportedProcesses(run, settled)) {
      waitForReportedProcesses(run, settled);
      return;
    }
    if (!await cleanWorkerPayloads(run, settled)) return;
    await cleanSyncStages(run, settled);
    await recoverProposal(run, settled, threadId);
    const localWrite = await closeLocalWrite(run, settled);
    const state = reconciling(run, settled);
    if (!state) return;
    const recordedWork = runs.getAttempt(settled.id)!;
    if (localWrite && recordedWork.localWrite?.endedAt === undefined) {
      if (recordedWork.clearedRequest !== settled.clearedRequest || recordedWork.processReportRevision !== settled.processReportRevision ||
          processReportsInFlight.has(settled.id)) return;
      runs.saveAttempt({ ...recordedWork, localWrite });
    }
    await consume(state, runs.getAttempt(settled.id)!);
  }

  async function execute(params: z.infer<typeof workerParameters>, ctx: PluginAgentToolContext): Promise<PluginAgentToolResult> {
    const reply = (text: string, isError = false): PluginAgentToolResult => ({ content: [{ type: "text", text }], isError });
    let reporting: Attempt | undefined;
    let preparing: Attempt | undefined;
    try {
      const run = runs.get(params.run);
      const attempt = runs.getAttempt(params.attempt);
      if (!run || !attempt || attempt.runId !== run.id || attempt.state === "intent" || attempt.state === "settled") {
        throw new Error("This assignment is no longer current.");
      }
      const archiveSettlement = params.action === "archive_settled";
      const reportsProcesses = archiveSettlement || (params.action === "settlement" || params.action === "result") && !!params.liveProcesses?.length;
      const stoppingAssignment = () => {
        const state = runs.get(run.id);
        return state?.state === "stopping" && state.attemptId === attempt.id;
      };
      if (!current(run.id, attempt.id, attempt.generation) && !(reportsProcesses && stoppingAssignment())) {
        throw new Error("This assignment is no longer current.");
      }
      if (reportsProcesses && runs.workers(run.id)[attempt.role] === ctx.threadId && ctx.projectId === run.projectId) {
        reporting = attempt;
        processReportsInFlight.set(attempt.id, (processReportsInFlight.get(attempt.id) ?? 0) + 1);
      }
      if (await recoverChild(run, attempt) !== ctx.threadId || ctx.projectId !== run.projectId) {
        throw new Error("This thread is not the assigned worker.");
      }
      const read = await turnEvidence(threads, ctx.threadId);
      const requestId = read.liveId;
      const recorded = acknowledgeObservedDispatch(attempt.id, read, []);
      const assignedTurn = requestId !== undefined && belongsToAttempt(read.requests, requestId, recorded, bb.pluginId);
      if (archiveSettlement) {
        const latest = runs.getAttempt(attempt.id);
        const grant = latest?.archiveGrant;
        if (!reporting || !latest || latest.state === "settled" || !grant?.claim || grant.threadId !== ctx.threadId ||
            (requestId !== grant.requestId && !(stoppingAssignment() && !requestId && latest.clearedRequest === grant.requestId)) ||
            latest.clearedSequence !== grant.sequence || (!stoppingAssignment() && !activeAttempt(attempt))) {
          throw new Error("Archive foreground settlement requires the cleared turn or its outgoing Stop settlement.");
        }
        const lateProcesses = [...new Set([...(latest.lateProcesses ?? []), ...(params.liveProcesses ?? [])])];
        runs.saveAttempt({ ...latest, lateProcesses, processesSettled: false, processReportRevision: (latest.processReportRevision ?? 0) + 1,
          archiveGrant: { ...grant, claim: { ...grant.claim, foregroundEndedAt: grant.claim.foregroundEndedAt ?? Date.now() } } });
        wake(run.id);
        return reply("Recorded the Archive foreground wait.");
      }
      if (reportsProcesses && stoppingAssignment()) {
        const latest = runs.getAttempt(attempt.id);
        if (!reporting || !latest || latest.state === "settled" || (!assignedTurn && (requestId || !latest.clearedRequest))) {
          throw new Error("Settlement reports require the assigned worker and the outgoing assignment's lineage.");
        }
        const lateProcesses = [...new Set([...(latest.lateProcesses ?? []), ...params.liveProcesses])];
        runs.saveAttempt({ ...latest, lateProcesses, processesSettled: false,
          processReportRevision: (latest.processReportRevision ?? 0) + 1 });
        return reply("Process information recorded for Stop. The phase result and all workspace writes remain fenced.");
      }
      if (params.action === "settlement") throw new Error("Settlement reports require an assignment being stopped.");
      const active = activeAttempt(attempt);
      ctx.signal.throwIfAborted();
      if (!active) throw new Error("This assignment is no longer current.");
      if (!requestId || !assignedTurn) {
        if (params.action === "begin" && requestId && !active.result) {
          runs.saveAttempt({ ...active, rejectReason: "Unrecognized active turn lineage; no clearance was granted." });
          wake(run.id);
        }
        throw new Error("The current turn has no authorized assignment lineage.");
      }
      if (params.action === "begin") {
        try {
          if (active.result) throw new Error("The assignment already has a result.");
          if (active.localWrite?.endedAt !== undefined) throw new Error("This Apply attempt has settled. A fresh assignment is required.");
          if (capturesStoreScope(run) && !hasStoreScope(attempt.before.authorScope)) {
            throw new Error("The assignment's planning-store evidence is stale. A fresh assignment is required.");
          }
          if (active.clearedRequest === requestId) {
            if (runs.unsettledPeerSyncs(run).length || runs.mainSpecsReceipt(run) > (mainSpecsCursor(attempt.before) ?? 0)) {
              const observed = await snapshot(run, ctx.signal);
              if (waitingOnPeerSync(run, observed)) throw new Error(peerSyncWait);
              ctx.signal.throwIfAborted();
              const latest = activeAttempt(attempt);
              if (!latest || latest.result || latest.clearedRequest !== requestId) throw new Error("This turn became stale.");
              if (replacementPeerBaseline(run, attempt.before, observed)) throw new Error("The assignment's shared main-spec baseline is stale.");
            }
            assertPeerWritesSettled(run);
            if (isCloseout(run.phase)) runs.claimCloseout(run);
            return reply("This turn already has clearance for its assigned phase.");
          }
          const worker = await threads.get({ threadId: ctx.threadId, signal: ctx.signal });
          if (worker.environmentId !== run.environmentId || worker.providerId !== run.providerId ||
              worker.parentThreadId !== run.parentId || worker.runtime.displayStatus !== "active") {
            throw new Error("The worker or its pinned environment changed.");
          }
          if (!checking(run.phase)) {
            const environment = await bb.sdk.environments.get({ environmentId: run.environmentId, signal: ctx.signal });
            if (environment.hostId !== run.hostId || !environment.path) throw new Error("The pinned workspace is unavailable.");
            await checkPinnedWorkspace(run, environment.path, ctx.signal);
            if (run.phase === "propose" && await proposal(run, ctx.signal) !== (run.proposeReceipt ?? null)) {
              throw new Error(uncertainProposal(run));
            }
            const timeline = await threads.timeline({ threadId: ctx.threadId, segmentLimit: "1", signal: ctx.signal });
            if (timeline.activeBackgroundCommands.length) throw new Error("A write-capable command from an earlier turn is still active.");
            const execution = read.requests.find((request) => request.requestId === requestId)?.execution;
            await host.call("writable", {
              workspace: run.workspace, roots: params.roots ?? [],
              unrestricted: params.unrestricted === true && execution?.permissionMode === "full",
            }, { hostId: run.hostId, signal: ctx.signal });
          }
          const openingLocalWrite = run.phase === "apply" && run.workspace.checkout === run.workspace.planningRoot && !active.localWrite;
          const captureReceipt = openingLocalWrite && runs.hasLocalWriteObserver(run);
          const before = captureReceipt ? await captureLocalImplementation(run, ctx.signal) : undefined;
          let currentEvidence = await captureAssignmentEvidence(run, attempt, ctx.signal);
          if (captureReceipt) {
            // Interleave the two checks so a receipt scan cannot supersede the reviewed snapshot.
            if (before !== await captureLocalImplementation(run, ctx.signal)) {
              throw new Error("The local Apply receipt evidence is stale. Implementation files or Git index entries changed during clearance.");
            }
            currentEvidence = await captureAssignmentEvidence(run, attempt, ctx.signal);
          }
          const calendar = run.phase === "sync" ? await archiveCalendar(run, ctx.signal) : undefined;
          if (calendar) {
            assertDeliveryInputs(run, currentEvidence);
            await syncCheck(run, false, ctx.signal);
          }
          const localWrite = openingLocalWrite ? { before } : undefined;
          const live = await turnEvidence(threads, ctx.threadId);
          if (waitingOnPeerSync(run, currentEvidence)) throw new Error(peerSyncWait);
          ctx.signal.throwIfAborted();
          const latest = activeAttempt(attempt);
          if (live.liveId !== requestId || !latest || latest.result || latest.localWrite?.endedAt !== undefined) throw new Error("This turn became stale.");
          runs.db.transaction(() => {
            assertPeerWritesSettled(run);
            if (isCloseout(run.phase)) runs.claimCloseout(run);
            runs.saveAttempt({
              ...latest, clearedRequest: requestId, clearedSequence: live.acceptedSequence, rejectReason: undefined,
              localWrite: latest.localWrite ?? localWrite,
            });
            if (run.handoff) runs.save({ ...runs.get(run.id)!, handoff: undefined });
            if (calendar) {
              const current = runs.get(run.id)!;
              if (!current.syncPlan || (current.syncPlan.zone && current.syncPlan.zone !== calendar.zone)) throw new Error("The Sync calendar changed during clearance.");
              runs.save({ ...current, syncPlan: { ...current.syncPlan, ...calendar } });
            }
            if (run.phase === "apply") runs.save({ ...runs.get(run.id)!, startedApply: true, reviewedApplyStarted: true });
          }).immediate();
          return reply("This turn may carry out the recorded assignment.");
        } catch (error) {
          const latest = activeAttempt(attempt);
          const active = current(run.id, attempt.id, attempt.generation);
          if (latest && active && !latest.result) {
            const reason = error instanceof Error ? error.message : String(error);
            runs.saveAttempt({ ...latest, rejectReason: reason });
            runs.save({ ...active, blocker: reason });
            wake(run.id);
          }
          throw error;
        }
      }
      const reportingBlocker = params.action === "result" && params.kind === "blocked";
      if (active.clearedRequest !== requestId && !reportingBlocker) throw new Error("This turn does not have assignment clearance.");
      const workerCommand = async (program: string, archiveGrant?: string) => {
        if (!usesStagedPayload(run.workspace)) return posixWorkerCommand(program);
        const work = activeAttempt(attempt);
        if (!work || work.result || work.retiringPayloads || work.clearedRequest !== requestId || preparingPayloads.has(work.id)) {
          throw new Error("This worker grant is stale or another grant is being prepared.");
        }
        preparing = work;
        preparingPayloads.add(work.id);
        const id = randomUUID();
        // Journal ownership before the host can write, including on a lost RPC reply.
        runs.saveAttempt({ ...work, workerPayloads: [...(work.workerPayloads ?? []), id] });
        const path = await host.call("stageWorkerPayload", { workspace: run.workspace, id, program }, hostOptions(run));
        ctx.signal.throwIfAborted();
        if (!activeAttempt(work)?.workerPayloads?.includes(id)) throw new Error("The staged worker grant is stale.");
        return stagedWorkerCommand(path, program, archiveGrant);
      };

      if (params.action === "sync_file") {
        if (run.phase !== "sync" || !params.path || !run.pendingSync?.includes(params.path)) throw new Error("This main spec is outside the current Sync assignment.");
        const sync = run.syncPlan;
        const update = sync?.updates.find(({ path }) => path === params.path);
        if (!sync || !update) throw new Error("The main-spec baseline is unavailable.");
        const evidence = await snapshot(run, ctx.signal);
        if (waitingOnPeerSync(run, evidence)) throw new Error(peerSyncWait);
        if (replacementPeerBaseline(run, attempt.before, evidence)) throw new Error("The assignment's shared main-spec baseline is stale.");
        const verified = assertDeliveryInputs(run, evidence);
        const calendar = await archiveCalendar(run, ctx.signal);
        const pending = await syncCheck(run, false, ctx.signal);
        if (waitingOnPeerSync(run, evidence)) throw new Error(peerSyncWait);
        let token = activeAttempt(attempt)?.syncStages?.find(({ path }) => path === update.path)?.token;
        const newToken = update.expected !== null && !token ? randomUUID() : undefined;
        token ??= newToken;
        const command = pending.includes(update.path) ? await workerCommand(
          syncFileProgram(run.workspace, run.request.change, update.path, verified, { ...sync, ...calendar }, token),
        ) : undefined;
        const live = await turnEvidence(threads, ctx.threadId);
        const latest = activeAttempt(attempt);
        ctx.signal.throwIfAborted();
        if (live.liveId !== requestId || latest?.clearedRequest !== requestId || latest.result) {
          throw new Error("This Sync assignment is no longer current.");
        }
        if (waitingOnPeerSync(run, evidence)) throw new Error(peerSyncWait);
        if (!command) return reply(`Already synchronized: ${update.path}`);
        if (newToken && latest.syncStages?.some(stage => stage.path === update.path)) throw new Error("Concurrent Sync grant. Retry sync_file.");
        runs.db.transaction(() => {
          runs.claimCloseout(run);
          const write = runs.syncWrite(run.id);
          if (write && !sameMainSpecs(write.baseline, verified)) throw new Error("Previous Sync writes need reconciliation against their recorded baseline.");
          if (newToken) runs.saveAttempt({ ...latest, syncStages: [...(latest.syncStages ?? []), { path: update.path, token: newToken }] });
          runs.recordSyncWrite(run.id, { mainSpecs: verified.mainSpecs, mainSpecsIndex: verified.mainSpecsIndex });
        }).immediate();
        return reply(command);
      }
      if (params.action === "archive_ready") {
        if (run.phase !== "archive" || run.archiveStarted) throw new Error("Archive is out of phase or already authorized for this attempt.");
        const calendar = await archiveGate(run, ctx.signal);
        const setup = await host.call("archiveSetup", { workspace: run.workspace, grantId: randomUUID() }, hostOptions(run, ctx.signal));
        const command = await workerCommand(archiveSetupProgram(run.workspace, run.request.change, calendar.zone, setup));
        const live = await turnEvidence(threads, ctx.threadId);
        ctx.signal.throwIfAborted();
        const latest = current(run.id, attempt.id, attempt.generation);
        const work = activeAttempt(attempt);
        if (!latest || live.liveId !== requestId || live.acceptedSequence === undefined || live.acceptedSequence !== work?.clearedSequence ||
            work.clearedRequest !== requestId || work.result) throw new Error("This turn became stale.");
        if (latest.archiveStarted) throw new Error("Archive is already authorized for this attempt.");
        runs.db.transaction(() => {
          runs.claimCloseout(latest);
          runs.saveAttempt({ ...work, archiveGrant: { setup, ...calendar, threadId: ctx.threadId, requestId,
            sequence: live.acceptedSequence!, artifacts: latest.verified!.artifacts } });
          runs.save({ ...latest, archiveStarted: Date.now(), archiveAttemptId: attempt.id, syncPlan: { ...latest.syncPlan!, ...calendar } });
        }).immediate();
        return reply(`Archive clearance granted. Checked destination: ${calendar.destination}\n\n${command}`);
      }
      if (params.action === "archive_claim") {
        const grant = active.archiveGrant;
        if (!grant || grant.claim || grant.revoked || grant.threadId !== ctx.threadId || grant.requestId !== requestId ||
            run.archiveAttemptId !== attempt.id || grant.sequence !== read.acceptedSequence) {
          throw new Error("This Archive grant cannot be claimed by the current turn.");
        }
        if (await unresolvedPeerWrites(run, ctx.signal)) throw new Error(peerSyncWait);
        const evidence = await snapshot(run, ctx.signal);
        const verified = assertDeliveryInputs(run, evidence);
        if (grant.artifacts !== evidence.artifacts || !sameMainSpecs(run.synced, evidence) || (await syncCheck(run, false, ctx.signal)).length) {
          throw new Error("The original Archive inputs or post-Sync evidence changed.");
        }
        await archiveCalendar(run, ctx.signal, grant.zone);
        const binding = await host.call("archiveBinding", { workspace: run.workspace, setup: grant.setup }, hostOptions(run, ctx.signal));
        const source = await host.call("archiveSource", closeout(run), hostOptions(run, ctx.signal));
        const foreground = await workerCommand(archiveProgram(run.workspace, run.request.change, grant.zone, grant.setup, {
          binding, verified: { version: verified.version, implementation: verified.implementation, plan: verified.plan,
            index: verified.index, changeIndex: verified.changeIndex, mainSpecsIndex: verified.mainSpecsIndex }, mainSpecs: evidence.mainSpecs, plan: run.syncPlan!, sourceIdentity: source.identity,
        }), grant.setup.grantId);
        const live = await turnEvidence(threads, ctx.threadId);
        ctx.signal.throwIfAborted();
        runs.db.transaction(() => {
          const latest = current(run.id, attempt.id, attempt.generation);
          const work = activeAttempt(attempt);
          const candidate = work?.archiveGrant;
          if (!latest || !work || !candidate || candidate.revoked || candidate.claim || candidate.setup.grantId !== grant.setup.grantId ||
              work.result || work.clearedRequest !== requestId || live.liveId !== requestId || live.acceptedSequence !== grant.sequence) {
            throw new Error("This turn or Archive grant became stale.");
          }
          runs.claimCloseout(latest);
          runs.saveAttempt({ ...work, processesSettled: false, archiveGrant: { ...candidate, claim: { binding, source, command: foreground, at: Date.now() } } });
        }).immediate();
        return reply(foreground);
      }
      if (params.action === "proposal_created") {
        if (run.phase !== "propose" || run.proposeReceipt) throw new Error("Proposal creation is already recorded or out of phase.");
        const receipt = await proposal(run, ctx.signal);
        const live = await turnEvidence(threads, ctx.threadId);
        ctx.signal.throwIfAborted();
        const latest = current(run.id, attempt.id, attempt.generation);
        const work = activeAttempt(attempt);
        if (!receipt || !latest || latest.proposeReceipt || live.liveId !== requestId || work?.clearedRequest !== requestId || work.result) {
          throw new Error("The new proposal could not be confirmed.");
        }
        runs.save({ ...latest, proposeReceipt: receipt });
        return reply("Recorded the proposal directory identity.");
      }
      if (!params.kind) throw new Error("Submit the assignment's outcome in kind.");
      ctx.signal.throwIfAborted();
      const latest = activeAttempt(attempt);
      if (!latest || latest.result) throw new Error("The result is duplicate or stale.");
      if (params.kind !== "blocked" && (checking(run.phase) ? params.kind === "done" : params.kind !== "done")) {
        throw new Error("This outcome is invalid for the assigned phase.");
      }
      if (params.kind === "findings" && !params.findings.length) throw new Error("Include the actionable findings.");
      const correction = invalidCleanVerdict(run.phase, params);
      if (correction) throw new Error(correction);
      if (run.phase === "apply" && run.repairFindings?.length && params.kind === "done" && !params.checks.some((check) => check.trim())) {
        throw new Error("Include the regression checks performed for the outstanding verification findings.");
      }
      const decision = parseWorkerDecision(params.decision);
      if (decision?.planRevision && (run.phase !== "apply" || params.kind !== "blocked")) {
        throw new Error("Report a proposed plan revision in a blocked Apply decision.");
      }
      if (decision && run.phase === "apply" && run.repairFindings?.length && attempt.skill && decision.planRevision === undefined) {
        throw new Error("Set decision.planRevision to indicate whether the repair requires revising the approved plan.");
      }
      runs.saveAttempt({ ...latest, result: {
        kind: params.kind, checks: params.checks, findings: params.findings,
        liveProcesses: params.liveProcesses, decision, reopenedTasks: params.reopenedTasks,
      } });
      wake(run.id);
      return reply("Result recorded. Return without starting any further work.");
    } catch (error) {
      return reply(error instanceof Error ? error.message : String(error), true);
    } finally {
      if (preparing) preparingPayloads.delete(preparing.id);
      if (reporting) {
        const remaining = processReportsInFlight.get(reporting.id)! - 1;
        if (remaining) processReportsInFlight.set(reporting.id, remaining);
        else processReportsInFlight.delete(reporting.id);
        wake(reporting.runId);
      }
    }
  }

  bb.agents.registerTool({ name: toolName, description: "Begin or report the current OpenSpec Loop assignment, or report processes from an assignment being stopped.", parameters: workerParameters, execute });
  bb.agents.configure((context) => ({
    tools: context.pluginMetadata.runId && context.origin.pluginId === bb.pluginId ? [toolName] : [],
    instructions: context.pluginMetadata.runId && context.origin.pluginId === bb.pluginId
      ? workerInstructions
      : undefined,
    skills: ["openspec-loop"],
  }));
  bb.experimental_hooks.on("message.dispatch", (context) => {
    const { thread, input, originPluginId, senderThreadId, queuedMessages } = context;
    const worker = runs.workerFor(thread.id);
    const workerRun = worker && runs.get(worker.runId);
    const inputs = queuedMessages.length ? queuedMessages.map((row) => ({
      id: row.id, retry: row.payload.kind === "retry", plugin: row.originPluginId,
      text: row.content.flatMap((part) => part.type === "text" ? [unprefix(part.text, row.senderThreadId)] : [])
        .find((text) => assignmentMarker.test(text)) ?? "",
      single: row.content.length === 1, content: row.content, sender: row.senderThreadId,
    })) : [{ id: undefined, retry: false, plugin: originPluginId, text: unprefix(input.text, senderThreadId), single: true,
      content: input.blocks, sender: senderThreadId }];
    const fence = () => queuedMessages.length > 1
      ? { action: "wait", reason: "Separate the OpenSpec Loop assignment or retry from the other queued messages." } as const
      : { action: "reject", message: "This OpenSpec Loop assignment or retry is fenced." } as const;
    const waitForSync = { action: "wait", reason: peerSyncWait } as const;
    for (const [index, entry] of inputs.entries()) {
      if (entry.retry) {
        if (workerRun && (workerRun.state !== "running" || index !== 0)) return fence();
        if (workerRun && runs.unsettledPeerSyncs(workerRun).length) return waitForSync;
        continue;
      }
      const match = assignmentMarker.exec(entry.text);
      if (!match || entry.plugin !== bb.pluginId) continue;
      const attempt = runs.getAttempt(match[1]);
      const run = attempt && current(attempt.runId, attempt.id, attempt.generation);
      const valid = entry.single && attempt && run && (attempt.state === "claimed" || attempt.state === "acknowledged") &&
        (!entry.id || !attempt.queuedId || entry.id === attempt.queuedId) && !attempt.dispatchCancelled &&
        entry.text === attempt.input && (!attempt.skill || assignmentMatches(entry.content, attempt, entry.sender)) &&
        (worker ? worker.runId === run.id && worker.role === attempt.role :
          thread.originPluginId === bb.pluginId && thread.parentThreadId === run.parentId &&
          thread.environmentId === run.environmentId && thread.providerId === run.providerId);
      if (!valid || index !== 0) return fence();
      if (runs.unsettledPeerSyncs(run).length) return waitForSync;
    }
    return reportAdmission(bb, runs, context) ?? { action: "proceed" };
  });

  function owned(
    row: QueueEntry, attempt: Attempt, evidence: Awaited<ReturnType<typeof turnEvidence>>,
  ) {
    return row.id === attempt.queuedId || (row.payload.kind === "retry"
      ? belongsToAttempt(evidence.requests, row.payload.retryOfTurnRequestId, attempt, bb.pluginId)
      : row.originPluginId === bb.pluginId && assignmentMatches(row.content, attempt, row.senderThreadId));
  }

  const acknowledgeObservedDispatch = runs.db.transaction((attemptId: string, evidence: Awaited<ReturnType<typeof turnEvidence>>, queue: QueueEntry[]) => {
    const latest = runs.getAttempt(attemptId)!;
    if (latest.state !== "claimed" && latest.state !== "acknowledged") return latest;
    const original = [...evidence.requests].reverse().find((request) => originalAssignment(request, latest, bb.pluginId));
    const queued = queue.find((row) => owned(row, latest, evidence));
    if ((!original || latest.requestId) && (!queued || latest.state !== "claimed")) return latest;
    const recorded: Attempt = { ...latest, state: "acknowledged",
      requestId: latest.requestId ?? original?.requestId, queuedId: latest.queuedId ?? queued?.id };
    runs.saveAttempt(recorded);
    return recorded;
  }).immediate;

  function onQueue(entry: QueueEntry, event: "queued" | "dispatched" | "cancelled") {
    for (const runId of recordReportQueue(runs, bb.pluginId, entry, event)) wake(runId);
    const worker = runs.workerFor(entry.threadId);
    if (!worker || entry.originPluginId !== bb.pluginId || entry.payload.kind !== "inline") return;
    const run = runs.get(worker.runId);
    const attempt = runs.getAttempt(run?.attemptId);
    if (!attempt || attempt.role !== worker.role || attempt.state === "intent" || attempt.state === "settled" ||
        (attempt.queuedId && attempt.queuedId !== entry.id) || !assignmentMatches(entry.content, attempt, entry.senderThreadId)) return;
    runs.saveAttempt({ ...attempt, state: "acknowledged", queuedId: entry.id,
      dispatchCancelled: event === "cancelled" || attempt.dispatchCancelled });
    wake(attempt.runId);
  }
  bb.events.on("message.queued", ({ entry }) => onQueue(entry, "queued"));
  bb.events.on("message.dispatched", ({ entry }) => onQueue(entry, "dispatched"));
  bb.events.on("message.cancelled", ({ entry }) => onQueue(entry, "cancelled"));

  function canSettleDispatch(attempt: Attempt) {
    return attempt.state === "claimed" && !attempt.requestId && !attempt.queuedId && !attempt.clearedRequest &&
      !attempt.clearedSequence && !attempt.result && !attempt.lateProcesses?.length && !attempt.syncStages?.length;
  }

  async function reconcileStop(run: Run) {
    let attempt = runs.getAttempt(run.attemptId);
    const attempts = runs.attempts(run.id);
    if (attempt?.state === "claimed" && !await recoverChild(run, attempt) &&
        !(attempt.dispatchSettlement && canSettleDispatch(attempt))) {
      throw new Error(`Stop is waiting for a claimed spawn to be accounted for. After verifying the dispatch has ended in BB, use bb openspec-loop settle-dispatch ${run.id} ${attempt.id} --evidence <text>.`);
    }
    for (const [role, threadId] of Object.entries(runs.workers(run.id))) {
      const roleAttempts = attempts.filter((work) => work.role === role);
      const evidence = await turnEvidence(threads, threadId);
      const rows = await threads.queuedMessages.list({ threadId });
      if (attempt?.role === role) attempt = acknowledgeObservedDispatch(attempt.id, evidence, rows);
      for (const row of rows) if (roleAttempts.some((work) => owned(row, work, evidence))) {
        await threads.queuedMessages.delete({ threadId, queuedMessageId: row.id });
      }
      const thread = await threads.get({ threadId });
      if ((thread.runtime.displayStatus !== "idle" && thread.runtime.displayStatus !== "error") ||
          (attempt?.role === role && (!!attempt.dispatchSettlement || !!attempt.queuedId && !attempt.requestId))) {
        await threads.stop({ threadId });
      }
      const [settled, queue, timeline, interactions] = await Promise.all([
        threads.get({ threadId }), threads.queuedMessages.list({ threadId }), threads.timeline({ threadId, segmentLimit: "1" }),
        threads.interactions.list({ threadId }),
      ]);
      if ((settled.runtime.displayStatus !== "idle" && settled.runtime.displayStatus !== "error") ||
          queue.some((row) => roleAttempts.some((work) => owned(row, work, evidence))) || timeline.activeBackgroundCommands.length ||
          interactions.some((entry) => entry.status === "pending" || entry.status === "resolving")) {
        throw new Error("Stop is waiting for queued work, BB interactions, or write-capable commands to settle.");
      }
      if (attempt?.state === "claimed" && attempt.role === role) {
        if (!(attempt.dispatchSettlement && canSettleDispatch(attempt))) {
          throw new Error(`Stop is waiting for an unacknowledged dispatch to be accounted for. After verifying the dispatch has ended in BB, use bb openspec-loop settle-dispatch ${run.id} ${attempt.id} --evidence <text>.`);
        }
        const afterStop = await turnEvidence(threads, threadId);
        const recorded = runs.getAttempt(attempt.id)!;
        if (!canSettleDispatch(recorded) ||
            afterStop.requests.some((request) => originalAssignment(request, recorded, bb.pluginId))) {
          // Reconcile any dispatch observed while BB was settling the thread.
          wake(run.id);
          return;
        }
      }
    }
    attempt = runs.getAttempt(run.attemptId);
    if (attempt && (preparingPayloads.has(attempt.id) || processReportsInFlight.has(attempt.id))) return;
    if (attempt && !await settleReportedProcesses(run, attempt)) {
      waitForReportedProcesses(run, attempt);
      return;
    }
    if (!await cleanWorkerPayloads(run, attempt)) return;
    await cleanSyncStages(run, attempt);
    const localWrite = await closeLocalWrite(run, attempt);
    const syncWrite = runs.syncWrite(run.id);
    const syncBaseline = syncWrite ? await snapshot(run).catch((error) => {
      bb.log.warn(String(error));
      return undefined;
    }) : undefined;
    let stopEvidence = attempt?.stopEvidence;
    let stopBoundary: string | undefined;
    if (attempt && !run.recovering) {
      const threadId = runs.workers(run.id)[attempt.role];
      if (threadId) {
        // The claim still protects the directory identity at this point.
        await recoverProposal(run, attempt, threadId).catch((error) => bb.log.warn(String(error)));
      }
      if (!stopEvidence && (checking(run.phase) || checksWriteBoundary(attempt) || (attempt.result && attempt.result.kind !== "blocked"))) {
        const after = await snapshot(run).catch((error) => {
          bb.log.warn(String(error));
          return undefined;
        });
        if (after) {
          stopEvidence = { full: after.full, version: after.version, ...(after.authorScope ? { authorScope: after.authorScope } : {}) };
          if (checksWriteBoundary(attempt)) {
            const shared = await sharedMainSpecs(run, attempt, after);
            if (shared === "recapture") return;
            const covered = shared === "verified" || shared === "pending";
            stopBoundary = writerBoundary(run, attempt, after, covered);
            if (after.authorScope && shared !== "unexplained") {
              stopEvidence = { ...stopEvidence, otherInputs: otherInputs(after), peerMainSpecs: true };
            }
          }
        }
      }
    }
    let peerReceipt: NonNullable<AuthorScope["released"]> | undefined;
    let archivePath: string | undefined;
    try {
      if (run.archiveStarted && run.verified) {
        archivePath = await findRecordedArchive(run, runs.getAttempt(attempt?.id)) ?? undefined;
      }
      if (run.archivePath && archivePath !== run.archivePath) throw new Error("The stopped Archive move could not be confirmed.");
      const artifacts = await host.call("planningArtifacts", { workspace: run.workspace, archivePath }, hostOptions(run));
      if (!archivePath || (artifacts.find(([path]) => path === archivePath)?.[1] === run.verified?.artifacts &&
          artifacts.find(([path]) => path === run.workspace.changeDir)?.[1] === emptyArtifacts)) peerReceipt = artifacts;
    } catch (error) {
      bb.log.warn(String(error));
    }
    const savedDecision = runs.get(run.id)?.decision;
    let decision = savedDecision;
    if (savedDecision?.interactionId && !savedDecision.nativeOutcome) {
      if (!savedDecision.threadId) throw new Error("The saved BB interaction has no recorded worker thread.");
      const interaction = await threads.interactions.get({ threadId: savedDecision.threadId, interactionId: savedDecision.interactionId });
      const outcome = nativeOutcome(interaction);
      if (!outcome) throw new Error("Stop is waiting for the recorded BB interaction to settle.");
      decision = { ...savedDecision, nativeOutcome: outcome };
    }
    runs.db.transaction(() => {
      const state = runs.get(run.id);
      if (state?.state !== "stopping" || state.generation !== run.generation || state.decision?.id !== savedDecision?.id) return;
      const recorded = runs.getAttempt(state.attemptId);
      if (recorded && (processReportsInFlight.has(recorded.id) || (processReports(recorded).length && !recorded.processesSettled))) return;
      if (recorded && (stopEvidence || localWrite || recorded.dispatchSettlement || recorded.dispatchCancelled)) {
        const undelivered = recorded.dispatchSettlement && canSettleDispatch(recorded) ||
          recorded.dispatchCancelled && !recorded.requestId && !recorded.clearedRequest && !recorded.result;
        runs.saveAttempt({ ...recorded, stopEvidence, localWrite: localWrite ?? recorded.localWrite, state: undelivered ? "settled" : recorded.state });
      }
      const stopped = { ...state, state: "stopped" as const, archivePath: peerReceipt ? archivePath ?? state.archivePath : state.archivePath,
        blocker: stopBoundary, decision };
      if (syncWrite && syncBaseline && sameMainSpecs(syncWrite.baseline, syncBaseline)) {
        runs.restoreSync(run.id, syncWrite, undefined, { observed: syncBaseline });
      }
      runs.save(stopBoundary && recorded ? appendReport(stopped, `${recorded.id}-stopped-writer-boundary`, stopBoundary) : stopped);
      runs.release(run.id, peerReceipt);
    }).immediate();
  }

  const controls: Omit<LoopCli, "start" | "status"> = {
    settleDispatch: runs.db.transaction((parent: string, id: string, attemptId: string, evidence: string) => {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      const attempt = runs.getAttempt(attemptId);
      if (run.state !== "stopping" || run.attemptId !== attemptId || !attempt || !canSettleDispatch(attempt) || attempt.dispatchSettlement) {
        throw new Error("This dispatch is not awaiting settlement.");
      }
      runs.saveAttempt({ ...attempt, dispatchSettlement: evidence });
      wake(id);
      return { id, attemptId, state: "stopping" };
    }).immediate,
    async settleSync(parent, id, writeId, ownerEvidence) {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      const write = runs.syncWrite(id);
      if (write?.id !== writeId || write.baseline.mainSpecsIndex !== undefined || typeof write.baseline.mainSpecs !== "string") {
        throw new Error("This Sync write claim is stale or does not have a saved file baseline with a missing index.");
      }
      if (!ownerEvidence.trim() || ownerEvidence.length > 8000) throw new Error("Describe how the owner verified the original main-spec index.");
      if (run.state !== "stopped" || runs.peerCloseout(run)) throw new Error("Stop the run and settle all closeout work before recording Sync recovery evidence.");
      const work = runs.attempts(id).filter((attempt) => attempt.state !== "settled");
      if (work.some((attempt) => attempt.state === "claimed" || attempt.syncStages?.length || attempt.workerPayloads?.length ||
          processReportsInFlight.has(attempt.id) || (processReports(attempt).length && !attempt.processesSettled))) {
        throw new Error("The prior Sync work has not settled.");
      }
      const capture = async () => {
        const { version, mainSpecs, mainSpecsIndex } = await host.call("snapshot", { workspace: run.workspace }, hostOptions(run));
        if (version !== evidenceVersion || mainSpecsIndex === undefined || mainSpecs !== write.baseline.mainSpecs) {
          throw new Error("The live main-spec files do not match the saved Sync baseline, or current index evidence is unavailable.");
        }
        return { mainSpecs, mainSpecsIndex };
      };
      const observed = await capture();
      await Promise.all(Object.values(runs.workers(id)).map(async (threadId) => {
        const [thread, timeline, queue, interactions] = await Promise.all([
          threads.get({ threadId }), threads.timeline({ threadId, segmentLimit: "1" }), threads.queuedMessages.list({ threadId }),
          threads.interactions.list({ threadId }),
        ]);
        if ((thread.runtime.displayStatus !== "idle" && thread.runtime.displayStatus !== "error") || timeline.activeBackgroundCommands.length ||
            queue.length || interactions.some(({ status }) => status === "pending" || status === "resolving")) {
          throw new Error("The worker still has active or queued BB activity. Settle it before confirming Sync recovery.");
        }
      }));
      const confirmed = await capture();
      if (!sameMainSpecs(observed, confirmed) || !runs.restoreSync(id, write, run.generation, { ownerEvidence, observed })) {
        throw new Error("The Sync write claim, stopped run, or main-spec index changed while recording recovery evidence.");
      }
      wake(id);
      return { id, writeId, state: run.state, mainSpecsIndex: observed.mainSpecsIndex };
    },
    async redeliverReport(parent, id, reportId, evidence) {
      const result = await redeliverReport(bb, runs, parent, id, reportId, evidence);
      wake(id);
      return result;
    },
    reconcileReport: (parent, id, reportId, requestId) => reconcileReport(bb, runs, parent, id, reportId, requestId),
    async reconcileArchive(parent, id, gapId, source) {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      const gap = run.archiveGaps?.find(({ id }) => id === gapId);
      if (!gap) throw new Error("This Archive reconciliation gap is unknown.");
      if (gap.reference === source) return { id, gapId, state: run.state, source };
      if ((run.state !== "paused" && run.state !== "stopped") || run.phase !== "archive" || run.attemptId !== gap.attemptId ||
          run.archiveStarted !== gap.issuedAt || gap.resolved || gap.reference || !gap.source || !run.verified) {
        throw new Error("This Archive gap is stale or has no supported evidence submission.");
      }
      const attempt = runs.getAttempt(gap.attemptId);
      if (!attempt) throw new Error("The original Archive attempt is missing.");
      const claims = runs.archiveClaimOwners(run);
      let receipt = run.archiveCommandReceipt;
      if (gap.source === "bb-event") {
        const grant = legacyArchiveGrant(run, attempt);
        const [, threadId, sequenceText] = /^bb-event:([^:]+):([1-9]\d*)$/.exec(source) ?? [];
        const sequence = Number(sequenceText);
        if (!grant || threadId !== grant.threadId || !Number.isSafeInteger(sequence)) throw new Error("Supply a BB event from the cleared Archive worker turn.");
        const [exact] = await threads.events.list({ threadId, afterSeq: String(sequence - 1), order: "asc", limit: "1", types: ["item/completed"] });
        if (exact?.seq !== sequence || exact.type !== "item/completed") throw new Error("The referenced BB Archive command event is unavailable.");
        const observation = await observeArchive(run, grant);
        if (!observation?.path || observation.conflictingResult || observation.sequence !== sequence ||
            (run.archivePath && run.archivePath !== observation.path) || (receipt && receipt.observation.path !== observation.path)) {
          throw new Error("The referenced BB event does not prove this exact Archive move.");
        }
        const path = await host.call("confirmArchive", { ...closeout(run), artifacts: run.verified.artifacts, path: observation.path }, hostOptions(run));
        if (path !== observation.path) throw new Error("The archive named by the BB event could not be confirmed.");
        receipt = { attemptId: attempt.id, issuedAt: grant.issuedAt, threadId, observation };
      } else {
        const [, blob] = /^git-blob:([0-9a-f]{40}|[0-9a-f]{64})$/.exec(source) ?? [];
        if (!blob || run.verified.version !== 3) throw new Error("Supply a local Git blob containing the original v3 Verify-tree inventory.");
        await host.call("verifyArchiveTree", { workspace: run.workspace, blob, digest: run.verified.mainSpecs }, hostOptions(run));
      }
      return runs.db.transaction(() => {
        const current = runs.parentRun(parent, id)!;
        const activeGap = current.archiveGaps?.find(({ id }) => id === gapId);
        const activeAttempt = runs.getAttempt(current.attemptId);
        if (current.generation !== run.generation || current.state !== run.state || current.attemptId !== attempt.id ||
            current.archiveStarted !== gap.issuedAt || current.archivePath !== run.archivePath ||
            JSON.stringify(current.decision) !== JSON.stringify(run.decision) || activeGap?.revision !== gap.revision ||
            activeGap.resolved || runs.archiveClaimOwners(current) !== claims || activeAttempt?.clearedRequest !== attempt.clearedRequest ||
            activeAttempt?.clearedSequence !== attempt.clearedSequence || JSON.stringify(current.archiveCommandReceipt) !== JSON.stringify(run.archiveCommandReceipt)) {
          throw new Error("The Archive gap changed while checking this reference. Inspect the current run status.");
        }
        runs.save({ ...current, archiveCommandReceipt: receipt, archiveGaps: current.archiveGaps!.map((item) => item.id === gapId ?
          { ...item, reference: source, revision: item.revision + 1 } : item) });
        return { id, gapId, state: current.state, source };
      }).immediate();
    },
    stop: runs.db.transaction((parent: string, id: string) => {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      if (run.state === "completed" || run.state === "stopped" || run.state === "stopping") return { id, state: run.state };
      const attempt = runs.getAttempt(run.attemptId);
      if (attempt?.archiveGrant && !attempt.archiveGrant.claim) {
        runs.saveAttempt({ ...attempt, archiveGrant: { ...attempt.archiveGrant, revoked: true } });
      }
      runs.save({ ...run, state: "stopping", generation: run.generation + 1 });
      wake(id);
      return { id, state: "stopping" };
    }).immediate,
    resume: runs.db.transaction((parent: string, id: string) => {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      if (run.state === "running" || run.state === "completed") return { id, state: run.state };
      if (run.state === "stopping") throw new Error("The prior run is still stopping.");
      if (run.decision && !run.decision.nativeOutcome) throw new Error("Resolve the pending decision before resuming.");
      const attempt = runs.getAttempt(run.attemptId);
      const retained = attempt && attempt.state !== "settled" && attempt.state !== "intent";
      runs.acquire(run);
      if (retained && run.phase === "archive" && (run.archivePath || run.archiveStarted) && !runs.syncWrite(id)) runs.claimCloseout(run);
      const nativeDecision = run.decision?.nativeOutcome && `The original BB interaction was ${run.decision.nativeOutcome}. Follow the effective BB permission policy and report any remaining blocker.`;
      const state = { ...run, state: "running" as const, blocker: undefined, generation: run.generation + 1,
        decision: undefined, nativeDecisionNotice: nativeDecision || run.nativeDecisionNotice,
        planRounds: [], implementationRounds: [], attemptId: retained ? attempt.id : undefined, recovering: !!retained };
      runs.save(state);
      wake(id);
      return { id, state: "running" };
    }).immediate,
    answer: runs.db.transaction((parent: string, id: string, attemptId: string, decisionId: string, answer: string, disposition?: ArchiveDisposition) => {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      const decision = run.decision;
      if (!decision || decision.interactionId || decision.answer || decision.attemptId !== attemptId || decision.id !== decisionId ||
          (run.state !== "paused" && run.state !== "stopped")) throw new Error("This scope decision is stale or is resolved directly by BB.");
      const attempt = run.attemptId === attemptId ? runs.getAttempt(attemptId) : null;
      const movedArchive = run.phase === "archive" && !!run.archivePath;
      const retryArchive = run.phase === "archive" && !movedArchive && !!run.archiveStarted;
      if (retryArchive && (!attempt || attempt.phase !== "archive" || (run.archiveAttemptId && run.archiveAttemptId !== attempt.id))) {
        throw new Error("The recorded Archive invocation could not be reconciled with this decision.");
      }
      if (movedArchive) {
        if (!attempt?.result?.decision || attempt.phase !== "archive" || attempt.decisionAnswer) {
          throw new Error("The recorded archive scope decision could not be found.");
        }
        if (disposition !== "proceed" && disposition !== "reject") {
          throw new Error("A confirmed archive requires --disposition proceed or --disposition reject. Delivery remains paused.");
        }
        if (disposition === "reject") {
          const pending = { ...decision, id: randomUUID(), rejectedAnswer: answer };
          const blocker = `The owner rejected delivery after the Archive move. The archive remains at ${run.archivePath} and delivery is paused.`;
          const report = `${blocker}\n\nArchive scope question\n${decision.question}\n\nOwner's answer\n${answer}\n\nIf the owner later authorizes delivery, run bb openspec-loop answer ${id} ${attemptId} ${pending.id} --answer <text> --disposition proceed.`;
          runs.save(appendReport({ ...run, blocker, decision: pending }, `${decisionId}-archive-rejected`, report));
          wake(id);
          return { id, state: run.state, decisionId: pending.id, disposition };
        }
      } else if (run.phase === "apply" && decision.planRevision) {
        if (!disposition) throw new Error("For a proposed plan revision, pass --disposition proceed or --disposition reject with the owner's answer.");
      } else if (disposition !== undefined) {
        throw new Error("Use --disposition for a scope decision after a confirmed archive move.");
      }
      const state = decision.warning ? run.state : "running";
      if (state === "running") {
        runs.acquire(run);
        if (movedArchive || retryArchive) runs.claimCloseout(run);
      }
      if (attempt) {
        runs.saveAttempt(movedArchive ? { ...attempt, decisionAnswer: answer } :
          retryArchive ? { ...attempt, archiveRetryApproved: true } : { ...attempt, state: "settled" });
      }
      const retain = movedArchive || retryArchive;
      const revise = run.phase === "apply" && decision.planRevision && disposition === "proceed";
      runs.save({ ...run, state, generation: run.generation + 1, blocker: decision.warning,
        ...(revise ? { phase: "revise", reopenTasks: true, reviewed: undefined, reviewedApplyStarted: false,
          verified: undefined, followupEvidence: undefined } : {}),
        resolvedDecisions: [...(run.resolvedDecisions ?? []), { id: decision.id, attemptId, question: decision.question, answer,
          ...(decision.planRevision ? { planRevision: disposition, evidence: decision.evidence, consequence: decision.consequence } : {}) }],
        decision: undefined, attemptId: retain ? attemptId : undefined, recovering: retain });
      wake(id);
      return { id, state, decisionId };
    }).immediate,
    async adoptProposal(parent, id, changeDir) {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      if (run.state !== "paused" || run.phase !== "propose" || run.decision || !run.blocker?.startsWith(proposalProvenance)) {
        throw new Error("This run is not waiting for proposal identity confirmation.");
      }
      if (changeDir !== run.workspace.changeDir) throw new Error(`Confirm the exact proposal directory at ${run.workspace.changeDir}.`);
      const identity = await proposal(run);
      if (!identity) throw new Error("The proposal directory is missing.");
      return runs.db.transaction(() => {
        const state = runs.get(id);
        if (state?.state !== "paused" || state.generation !== run.generation || state.blocker !== run.blocker || state.decision) {
          throw new Error("This proposal confirmation is stale.");
        }
        const attempt = runs.getAttempt(state.attemptId);
        if (attempt) runs.saveAttempt({ ...attempt, state: "settled" });
        runs.save({ ...state, proposeReceipt: identity, attemptId: undefined, recovering: false,
          blocker: "Proposal identity confirmed. Resume to continue with the confirmed directory." });
        return { id, state: "paused", changeDir };
      }).immediate();
    },
    settleProcess: runs.db.transaction((parent: string, id: string, attemptId: string, reportNumber: number, evidence: string) => {
      runs.assertParent(parent);
      const run = runs.parentRun(parent, id)!;
      const attempt = runs.getAttempt(run.attemptId);
      const description = attempt ? processReports(attempt)[reportNumber - 1] : undefined;
      if ((run.state !== "running" && run.state !== "paused" && run.state !== "stopping") || attempt?.id !== attemptId ||
          attempt.processesSettled || description === undefined || reportedPid(description) !== undefined || !evidence.trim()) {
        throw new Error("This process report is stale or can be checked by PID.");
      }
      if (attempt.processEvidence?.[reportNumber] && attempt.processEvidence[reportNumber] !== evidence) {
        throw new Error("Settlement evidence has already been recorded for this process report.");
      }
      runs.saveAttempt({ ...attempt, processEvidence: { ...attempt.processEvidence, [reportNumber]: evidence } });
      wake(id);
      return { id, attemptId, reportNumber, state: run.state };
    }).immediate,
  };

  const onThread = (threadId: string) => {
    const workId = runs.workerWorkId(threadId);
    if (workId) wake(workId);
    for (const id of runs.parentReportIds(threadId)) wake(id);
  };
  bb.events.on("thread.idle", ({ thread }) => onThread(thread.id));
  bb.events.on("thread.failed", ({ thread }) => onThread(thread.id));
  bb.events.on("experimental_thread.events", ({ thread }) => onThread(thread.id));
  bb.events.on("interaction.pending", ({ thread }) => onThread(thread.id));

  bb.background.service("reconcile", {
    async start(signal) {
      while (!signal.aborted) {
        for (const id of runs.workIds()) wake(id);
        for (const id of pending) {
          if (busy.has(id)) continue;
          pending.delete(id);
          const generation = runs.get(id)?.generation;
          const job = (async () => {
            try {
              await reconcile(id);
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              if (!signal.aborted && generation !== undefined) {
                const latest = runs.get(id);
                if (latest?.state === "stopping" && latest.generation === generation) runs.save({ ...latest, blocker: message });
                else if (latest?.handoff && latest.generation === generation && message === peerSyncWait) {
                  waitForSharedBaseline(latest, runs.getAttempt(latest.attemptId) ?? undefined);
                } else pause(id, generation, message);
              }
            }
            const state = runs.get(id);
            if (!signal.aborted && state) await deliverReports(bb, runs, state);
          })().catch((error) => bb.log.warn(String(error))).finally(() => { busy.delete(id); });
          busy.set(id, job);
        }
        try { await setTimeout(1500, undefined, { signal }); } catch (error) {
          if (!signal.aborted) throw error;
        }
      }
      await Promise.allSettled(busy.values());
    },
  });
  return { wake, controls };
}
