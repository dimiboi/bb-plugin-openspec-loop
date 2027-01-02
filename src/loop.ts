import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { attemptChain, deliveryDisposition, governing, decisionState, ownerAnswers, pendingRevision } from "./execution-projection.ts";
import { experimental_BbHttpError, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { hostContract, maxProcessProbe, sameAssessment, sameWorkspace, workspace, type Evidence } from "./host-contract.ts";
import {
  openHandoffs,
  type Record as Handoff,
  type DecisionSource,
  type DecisionResume,
  type Rechecks,
  type Interrupted,
  type VerifyCheckpoint,
  type Request,
  type Writer,
  type AutomaticStep,
  type EvidenceRecord,
  type Acceptance,
  type OwnerDecision,
  type Submission,
  type Preparation,
  ClaimConflict,
  EvidenceConflict,
  isAbandoned,
  matchesPhaseDispatch,
  reserveAttempt,
} from "./handoffs.ts";
import { phaseSkills, type Selections, type SkillPhase } from "./phase-skills.ts";
import { checkDeletedWorkerTerminals, checkDispatches, deniedBeforeExecution, recheckDeclines, Settling, settlingCause, workerEvents } from "./worker-settlement.ts";
import { decisionWorkerEvidence, dispatchEvidence, permissionFromEvents, recordDenial, type NativePermission, type PermissionWindow } from "./execution-evidence.ts";
import { preferences, type PhasePreferences } from "./phase-preferences.ts";
import { phaseByEntry, phases, type Phase } from "./phases.ts";
import { closeoutRows } from "./closeout.ts";
import { resolveWorkerPreferences } from "./worker-preferences.ts";
import { completedWithoutDispatch, confirmsOriginal, currentExecution, executionView, mergeDispatch, sameLiveDispatch,
  workerMetadata, type LiveDispatch, type PhaseExecution } from "./execution-record.ts";
import { savedDenial } from "./execution-projection.ts";
import { loopPreviewDirective, ownerExecutionsTag } from "./ui-contract.ts";
import { decisionControls, decisionInteraction } from "./decision-interaction.ts";
import { currentOpening, decisionResponses, openDecision, matchDecisionResume, decisionProof, evidenceDigest, pendingDecision, decisionDigest } from "./decisions.ts";
import { phaseExecution } from "./phase-execution.ts";
import { acceptanceKey, awaitingOwner, checkVerdict, continuation, currentAcceptance, decisionBlockingAttempt, mayAdvance, mayClear, mayDispatch, soleDispatch, successor, verdict,
  type Forms } from "./transition-policy.ts";

export { checkVerdict, destination, transition, verdict } from "./transition-policy.ts";

// The forms in which the coordinator reports each refusing fact of the advance list.
const settle = { stopped: "settle", cancelled: "settle", "not-settled": "settle", decision: "settle" } as const;
export const advanceForms = {
  // A plain report of the row `progress` looked up.
  lookup: { otherwise: "report" },
  // The parent reconciles intent at `progress`, while a delegated transition reports it.
  progress: {
    parent: { intent: "reconcile", ...settle, otherwise: "report" },
    delegated: { ...settle, otherwise: "report" },
  },
  resume: { intent: "status", quarantined: "quarantined", otherwise: "report" },
} satisfies { lookup: Forms<string>; progress: { [path in "parent" | "delegated"]: Forms<string> }; resume: Forms<string> };
// The forms in which the coordinator reports each refusing fact of the dispatch list.
const delegation = { "not-requested": "delegation", revoked: "delegation", "predecessor-no-grant": "delegation",
  "predecessor-held": "delegation", "predecessor-deleted": "delegation", "predecessor-cancelled": "delegation",
  "predecessor-not-completed": "delegation" } as const;
export const dispatchForms = {
  // `completeUnbound` returns nothing, so that `resume` reports the fresh row.
  unbound: { otherwise: "skip" },
  launch: { otherwise: "report" },
  "delegated-launch": { "predecessor-missing": "predecessor", "predecessor-unaccepted": "predecessor", ...delegation,
    otherwise: "delegated" },
} satisfies { [stage in "unbound" | "launch" | "delegated-launch"]: Forms<string> };
// The forms in which `live` reports each refusing fact of the clear list. `quarantined`, `unbound` and `phase` are
// reported before the worker's bound call is recorded, and every other form after it.
export const liveForms = {
  quarantined: "quarantined", missing: "unbound", "other-attempt": "unbound", closed: "unbound", stopped: "unbound",
  outcome: "unbound", unbound: "unbound", "other-phase": "phase",
  detached: "detached", "bound-elsewhere": "detached", finished: "detached", cancelled: "detached",
  ...delegation, otherwise: "detached", delegatedOtherwise: "delegated",
} satisfies Forms<string>;

const prose = verdict.shape.reason;
const decision = z.strictObject({
  kind: z.enum(["routine", "scope", "permission"]),
  question: prose,
  evidence: prose,
  consequence: prose,
  planRevision: z.boolean(),
}).refine(value => !value.planRevision || value.kind !== "permission", "A native permission cannot request plan revision.");
const processEntry = z.strictObject({
  pid: z.number().int().min(2),
  label: z.string().optional(),
});
export const phaseInput = z.strictObject({
  action: z.enum(["begin", "opened", "result", "archive-info", "authorize"]),
  handoff: z.string(),
  attempt: z.string(),
  phase: z.enum(phases),
  result: verdict.optional(),
  processes: z.array(processEntry).optional(),
  decision: decision.optional(),
  pid: z.number().int().min(2).optional(),
}).refine(value => value.action === "result" || !(value.result || value.decision || value.processes),
  "Submit phase evidence only with result.")
  .refine(value => !(value.decision || value.processes) || value.result?.destination === "escalate",
    "Submit decisions and pending processes only with an escalate result.");
type Input = z.infer<typeof phaseInput>;
type ProcessEntry = z.infer<typeof processEntry>;
type BackgroundActivity = { label: string; count: number; matches: (taskType: string) => boolean };
const isBackgroundAgentTaskType = (type: string) => type === "local_agent" || type === "local_subagent";
// Worker inventory and lifecycle evidence are qualified against this BB release.
const minimumBbVersion = [0, 52, 0];
// A release version at or above the minimum. Prereleases and unreadable versions do not qualify.
export function supportedBbVersion(version: string | undefined) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version?.trim() ?? "")?.slice(1).map(Number);
  if (!parts) return false;
  const diff = parts.map((part, index) => part - minimumBbVersion[index]).find(value => value !== 0) ?? 0;
  return diff >= 0;
}
const settlingWindow = 10 * 60_000;
type VerdictLike = {
  destination?: unknown; findings?: unknown; checks?: unknown; reason?: unknown;
};
function asVerdict(value: unknown): VerdictLike | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as VerdictLike : undefined;
}
// The entry checkpoint binds until Loop grants the first clearance of this bound attempt, however many failed calls came before.
function initialVerifyGrant(r: Handoff, call: string) {
  const first = r.writerEvidence.grants.find(w => w.run === r.boundRunId && w.attempt === r.args.attempt);
  return !first || first.call === call;
}
function archiveNextAction(r: Handoff) {
  if (r.intent) return { kind: "end-call" as const,
    instruction: "An Archive intent is recorded. End the turn. The owning parent checks status after settlement." };
  return {
    kind: "run-helper" as const,
    instruction: "Run the installed openspec-loop skill's archive.mjs once in the foreground with handoff and attempt as its two arguments.",
    handoff: r.id,
    attempt: r.args.attempt,
  };
}
function outstandingRechecks(r: Handoff): Rechecks {
  const open = structuredClone(r.args.rechecks ?? {});
  const execution = currentExecution(r);
  const accepted = execution && currentAcceptance(r, execution.id);
  if (!accepted) return open;
  const stage = accepted.phase;
  const result = asVerdict(accepted.result);
  if (stage === "Review" || stage === "Verify") {
    if (result?.destination === "next" && !accepted.blocker) delete open[stage];
    if ((result?.destination === "iterate" && permitsCheckerFinding(accepted.blocker)) ||
        (result?.destination === "escalate" && Array.isArray(result.findings) && result.findings.length)) {
      const prior = open[stage];
      open[stage] = { verdict: accepted, repairs: prior?.repairs ?? [],
        ...(prior && { previous: [...prior.previous ?? [], prior.verdict] }) };
    }
  } else if ((stage === "Apply" || stage === "Revise") && result?.destination === "next" && !accepted.blocker) {
    open[stage === "Apply" ? "Verify" : "Review"]?.repairs.push(accepted);
  }
  return open;
}

function permitsCheckerFinding(blocker: Acceptance["blocker"]) {
  return !blocker || blocker.kind === "native-review" || blocker.kind === "checker-progress";
}

function clearBeginRefusal(r: Handoff) {
  if (!r.beginRefusal) return;
  const e = currentExecution(r)!;
  e.beginRefusal = r.beginRefusal;
  delete r.beginRefusal;
}

function decisionAcceptances(source: DecisionSource) {
  return [source.fromRequest, source.fromBlocker, source.fromReview, source.firstBlock, source.retryBlock];
}

function sameImplementationAndSpecs(before: Evidence | undefined, current: Evidence) {
  return before?.implementation === current.implementation && before.mainSpecs === current.mainSpecs;
}

function verifyRetryInputs(r: Handoff, current: Evidence, fingerprint: string | undefined) {
  const previousAnswers = r.args.answers ?? [];
  if (awaitingOwner(r.decision) || !isDeepStrictEqual(ownerAnswers(r), previousAnswers))
    throw new Error("Owner decisions changed. Use ordinary resume to deliver them.");
  if (!fingerprint || r.applied?.full !== fingerprint || current.full !== fingerprint)
    throw new Error("Checkout differs from the accepted Apply checkpoint. Use ordinary resume for independent Review.");
  if (!r.reviewed || current.meaning !== r.reviewed.meaning || current.mainSpecs !== r.reviewed.mainSpecs)
    throw new Error("Verify-only resume requires an independently reviewed plan on the current main specs.");
}

// BB leaves a worker in `error/error` after a failed turn or a proven restart interruption. Neither proves settlement.
function settledWorker(status: string, display: string | undefined, archivedAt: number | null | undefined,
  completion?: PhaseExecution["completion"]) {
  const errored = completion?.kind === "failed" || (completion?.kind === "interrupted" && !!completion.restart);
  return (status === "idle" && display === "idle") || (errored && status === "error" && display === "error");
}

const activeWorker = (status: string, display: string | undefined) =>
  status === "running" || status === "active" || display === "running" || display === "active";

type SettledAttempt = { attempt: PhaseExecution; permissionWindow?: PermissionWindow };

function verifyRetryCheckpoint(r: Handoff, chain: SettledAttempt[]): VerifyCheckpoint {
  const latest = r.latest;
  if (latest?.phase !== "Apply")
    throw new Error("Verify-only resume requires an accepted Apply checkpoint and no later accepted outcome.");
  const appliedIndex = chain.findIndex(({ attempt }) => attempt.attempt === latest.attempt);
  const applied = chain[appliedIndex]?.attempt;
  const accepted = applied && currentAcceptance(r, applied.id);
  const result = accepted && verdict.safeParse(accepted.result).data;
  if (!accepted || accepted.stop || accepted.blocker || accepted.fingerprint !== r.applied?.full || result?.destination !== "next" ||
      applied.completion?.kind !== "completed")
    throw new Error("Verify-only resume requires the current accepted Apply checkpoint and completed execution.");
  checkVerdict("Apply", result);
  if (appliedIndex === 0)
    throw new Error("Verify-only resume requires a failed live Verify execution after the accepted Apply.");
  let historyDigest = evidenceDigest(accepted);
  for (const { attempt, permissionWindow } of chain.slice(0, appliedIndex).reverse()) {
    if (!isDeepStrictEqual(attempt.answers, ownerAnswers(r)))
      throw new Error("Owner decisions changed. Use ordinary resume to deliver them.");
    if (attempt.phase !== "Verify" || attempt.completion?.kind !== "failed" || !attempt.attachment ||
        permissionWindow?.startedAt === undefined)
      throw new Error("Verify-only resume requires a failed live Verify execution.");
    historyDigest = evidenceDigest([historyDigest, attempt.id, attempt.call, attempt.completion]);
  }
  return { fingerprint: accepted.fingerprint, historyDigest };
}

class ScopeDrift extends Error {}

const acceptanceWindow = 24;
const autoRounds = 8;
export function loop(bb: BbPluginApi, choices = preferences(bb.storage.kv, bb.sdk)) {
  // A failed refresh must never fail the write that caused it.
  const records = openHandoffs(bb.storage.database(), owner => {
    const tags = ["loop-closeout:" + owner, ownerExecutionsTag(owner)];
    try { void Promise.resolve(bb.rpc.experimental_invalidate(tags)).catch(() => {}); } catch { /* ignored */ }
  });
  const execution = phaseExecution(bb, records, {
    launchGate,
    async delegate(runId, early) { await progress(runId, { early }); },
    inventory: async (r, e, worker) => { await directInventory(r, e, worker); },
    cleanup: checkCleanup,
  });
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const options = (r: Handoff) => ({ hostId: r.hostId });
  async function selections(
    projectId: string,
    environmentId: string,
    hostId: string,
    checkout: string,
    phaseModels: PhasePreferences,
    applicable: readonly string[],
    previous?: Handoff,
  ) {
    const workspace = { projectId, environmentId };
    let catalog: ReturnType<typeof bb.sdk.skills.list> | undefined;
    const selected: Selections = { ...previous?.skills };
    for (const phase of Object.keys(phaseSkills) as SkillPhase[]) {
      const { provider } = phaseModels[phase];
      const previousProvider = previous?.args.phaseModels[phase].provider;
      if (previousProvider === provider && selected[phase]) continue;
      delete selected[phase];
      if (!applicable.includes(phase)) continue;
      const name = phaseSkills[phase];
      const native = await host.call("nativeSkill", { checkout, provider, name }, { hostId });
      if (native) {
        selected[phase] = native;
        continue;
      }
      const { skills } = await (catalog ??= bb.sdk.skills.list(workspace));
      const candidates = skills.filter(
        (s) => s.name === name && (!s.providers.length || s.providers.includes(provider)),
      );
      const skill = candidates[0];
      if (!skill || candidates.length !== 1)
        throw new Error(phase + " (" + provider + ") requires one resolvable installed skill named " + name);
      const { content } = await bb.sdk.skills.getContent({
        ...workspace,
        skillId: skill.id,
        path: "SKILL.md",
      });
      selected[phase] = {
        name,
        path: skill.filePath,
        skillId: skill.id,
        digest: createHash("sha256").update(content).digest("hex"),
      };
    }
    return selected;
  }
  async function detectedVersion() {
    try {
      const version = (await bb.sdk.system.version())?.currentVersion;
      if (typeof version === "string" && version.trim()) return version;
    } catch {
      return undefined;
    }
  }
  function versionMismatch(detected: string | undefined) {
    const observation = detected === undefined
      ? "Detected BB server version unavailable"
      : "Detected BB server version " + JSON.stringify(detected);
    return observation + "; minimum supported BB version " + minimumBbVersion.join(".") + ".";
  }
  function heldClaims(r: Handoff) {
    const hold = records.archiveHold(r.hostId, r.workspace.planningRoot);
    return " Handoff " + r.id + " retains the checkout claim at " + r.workspace.checkout +
      (hold?.handoff === r.id ? " and archive hold " + hold.intent + " at planning root " + r.workspace.planningRoot : "") + ".";
  }
  async function qualifySubmission(r?: Handoff) {
    const detected = await detectedVersion();
    if (!supportedBbVersion(detected))
      throw new Error("Loop submission refused. " + versionMismatch(detected) +
        (r ? heldClaims(r) : " This request acquired no reservation."));
  }
  // The external half of a delegated launch. Each caller first evaluates the policy's delegated row checks.
  async function checkDelegation(r: Handoff, previous: PhaseExecution, phase: Phase) {
    const gate = await launchGate(r);
    if (gate) throw new Error(gate);
    if (await resumeIdentity(r) !== r.admitted.identity)
      throw new Error("The delegated workspace is missing or changed.");
    await checkPlanningRoot(r);
    const skill = r.skills[phase as SkillPhase];
    if (skill) await checkedSkill(r, phase as SkillPhase, skill, options(r));
    const inherited = await bb.sdk.threads.defaultExecutionOptions({ threadId: r.owner });
    if (!inherited || !previous.permissionMode || previous.permissionMode !== inherited.permissionMode)
      throw new Error("Parent permission mode changed after the previous launch.");
  }

  async function checkDelegatedLaunch(r: Handoff, e: PhaseExecution) {
    const refusal = mayDispatch(r, "delegated-launch", dispatchForms["delegated-launch"], { attempt: e });
    if (refusal?.form === "predecessor") throw new Error("Missing delegated predecessor for " + e.id);
    const previous = r.executions!.find(p => p.id === e.predecessor)!;
    if (refusal?.form === "delegation") throw new EvidenceConflict("No current delegation from " + previous.id);
    if (refusal) throw new Error("Missing current delegation for " + previous.id);
    const accepted = currentAcceptance(r, previous.id)!;
    await checkDelegation(r, previous, e.phase);
    const [prior] = await releaseProof(r, previous.id, "delegated");
    if (!prior.permissionWindow || prior.permissionWindow.id !== accepted.call ||
        await nativePermission(prior.permissionWindow, accepted.child))
      throw new Error("Delegated predecessor permission is not clear.");
    if ((await continuationInputs(r)).full !== accepted.fingerprint)
      throw new Error("Delegated inputs changed before dispatch.");
  }

  async function launch(r: Handoff, expired = false, beforeDispatch?: () => Promise<void>,
    early?: (id: string) => void) {
    const saved = records.get(r.id);
    if (mayDispatch(saved, "launch", dispatchForms.launch, { expired, now: Date.now() })) return report(saved);
    const attempt = currentExecution(r);
    if (!attempt) throw new Error("Missing reserved Loop attempt for " + r.id);
    const decisionLaunch = r.submission?.reason === "resume" && r.submission.resumeForm === "decision";
    const qualify = decisionLaunch ? async () => {
      await qualifySubmission(r);
      await host.call("openspec", {}, options(r));
      await checkPlanningRoot(r);
      if (await resumeIdentity(r) !== r.admitted.identity || !attempt.predecessor)
        throw new Error("Missing or changed decision workspace or predecessor.");
      const chain = await releaseProof(r, attempt.predecessor);
      const current = await continuationInputs(r);
      checkBoundDecisions(r, current);
      await checkDecisionPermissions(r, chain);
    } : beforeDispatch;
    if (attempt.trigger === "delegated") {
      try {
        await execution.launch(r, attempt, expired, async () => {
          await qualify?.();
          await checkDelegatedLaunch(r, attempt);
        }, early);
      } catch (error) {
        records.submission(r, v => {
          if (v.submission?.state === "reserved") currentExecution(v)!.diagnostic = String(error);
        });
        throw error;
      } finally {
        await execution.notifyHold(attempt.id);
      }
    } else await execution.launch(r, attempt, expired, qualify);
    return report(records.get(r.id), undefined, false, attempt.id);
  }
  // Fresh check that the delivery still belongs where it was admitted. Returns the refusal cause, or undefined to proceed.
  async function launchGate(r: Handoff) {
    try {
      const parent = await bb.sdk.threads.get({ threadId: r.owner });
      if (parent.deletedAt != null || parent.archivedAt) return "The owning parent thread is " + (parent.deletedAt != null ? "deleted" : "archived") + ". Nothing is dispatched.";
      if (parent.originPluginId === bb.pluginId || parent.originPluginId === "workflows") return "A worker cannot act as the owning parent.";
      if (parent.id !== r.owner || parent.environmentId !== r.environmentId || parent.projectId !== r.projectId)
        return "The owning parent is no longer in the pinned project and environment. Nothing is dispatched.";
      const env = await bb.sdk.environments.get({ environmentId: r.environmentId });
      if (env.id !== r.environmentId || !env.path || env.status !== "ready") return "The pinned environment is not ready. Nothing is dispatched.";
      if (env.projectId !== r.projectId) return "The pinned environment belongs to another project. Nothing is dispatched.";
      if (env.hostId !== r.hostId) return "The pinned environment now runs on another host. Nothing is dispatched.";
      if (env.hostLifecycle !== "active") return "The pinned environment's host is not active. Nothing is dispatched.";
    } catch (error) {
      return "The owning parent or pinned environment cannot be checked: " + String(error instanceof Error ? error.message : error) + ". Nothing is dispatched.";
    }
  }
  async function completeUnbound(r: Handoff, verifyOnly: boolean, id: string, scoped?: DecisionResume) {
    if (mayDispatch(r, "unbound", dispatchForms.unbound, { expired: true, now: Date.now() })) return;
    const e = currentExecution(r)!;
    const j = r.submission!;
    const form = j.reason === "resume" ? j.resumeForm : "ordinary";
    matchDecisionResume(r, id, scoped);
    if (form !== (scoped ? "decision" : verifyOnly ? "verify-only" : "ordinary"))
      throw new Error("Use the same resume form as the reserved Loop attempt.");
    await qualifySubmission(r);
    await host.call("openspec", {}, options(r));
    const fail = (why: string) => new Error("Cannot complete the reserved submission for handoff " + r.id + ": " + why + heldClaims(r));
    if (scoped) return launch(r, true);
    return launch(r, true, async () => {
      const identity = await resumeIdentity(r);
      if (identity !== r.admitted.identity) throw fail("the pinned change directory is missing or changed.");
      const chain = e.predecessor ? await releaseProof(r, e.predecessor) : [];
      if (r.args.verifyCheckpoint) {
        const checkpoint = await strictVerifyCheckpoint(r, chain, identity, outstandingRechecks(r));
        if (!isDeepStrictEqual(checkpoint, r.args.verifyCheckpoint))
          throw fail("BB predecessor evidence differs from the reserved Verify checkpoint.");
        return;
      }
      const current = await continuationInputs(r);
      if (j.reason === "start" && (current.plan !== r.admitted.plan || current.mainSpecs !== r.admitted.mainSpecs))
        throw fail("the admitted plan or canonical specs changed.");
      if (j.reason === "advance" && current.full !== r.latest?.fingerprint)
        throw fail("inputs changed after the accepted phase.");
      if (j.reason === "resume") {
        if (j.resumeFingerprint === undefined) throw fail("the reserved resume input fingerprint is unavailable.");
        if (current.full !== j.resumeFingerprint) throw fail("inputs changed since the resume was reserved.");
      }
    });
  }
  async function identifyStart(owner: string, request: Partial<Request>) {
    const parent = await bb.sdk.threads.get({ threadId: owner });
    if (
      parent.originPluginId === "workflows" ||
      parent.originPluginId === bb.pluginId ||
      !parent.environmentId ||
      parent.archivedAt ||
      parent.deletedAt
    )
      throw new Error("Start from the owning parent environment.");
    const env = await bb.sdk.environments.get({ environmentId: parent.environmentId });
    if (
      !env.path ||
      env.status !== "ready" ||
      env.projectId !== parent.projectId ||
      env.hostLifecycle !== "active"
    )
      throw new Error("Parent environment is unavailable.");
    const input = {
      cwd: env.path, change: request.change, checkout: request.checkout, store: request.store,
    };
    const opts = { hostId: env.hostId };
    const identity = await host.call("intake", { ...input, identify: true }, opts);
    return { parent, env, input, opts, identity };
  }
  function preparationReport(p: Preparation) {
    return { ...p, preparation: true as const, change: p.request.change,
      released: !!p.released, checkoutReleased: !!p.released };
  }
  function preparationStatus(owner: string, id?: string) {
    // Without an ID an owner that also holds an open handoff gets the record list from status.
    if (!id && records.held(owner).handoffs.length) return null;
    const p = id ? records.preparation(id) : records.activePreparation(owner);
    if (!p || p.promoted) return null;
    if (p.owner !== owner) throw new Error("Only the owning parent may inspect this preparation.");
    return preparationReport(p);
  }
  async function prepare(owner: string, request: Request, brief: string, existingPlan = false) {
    return withStaleRelease(owner, released => prepareOnce(owner, request, brief, existingPlan, released));
  }
  async function prepareOnce(owner: string, request: Request, brief: string, existingPlan: boolean, released: AutomaticStep[]) {
    if (!brief.trim()) throw new Error("Preparation requires the agreed brief.");
    const promoted = records.preparations().find(p => p.owner === owner && p.promoted &&
      p.brief === brief && isDeepStrictEqual(p.request, JSON.parse(JSON.stringify(request))) &&
      records.open().some(r => r.id === p.id));
    if (promoted) return status(owner, promoted.id);
    const pending = records.activePreparation(owner);
    if (pending && pending.brief !== brief)
      throw new Error("The owning parent's preparation pins a different brief.");
    const { parent, env, input, opts, identity } = await identifyStart(owner, request);
    records.existing(owner, request, "error" in identity
      ? { ...opts, keys: identity.keys } : { ...opts, workspace: identity.workspace });
    if ("error" in identity) throw new Error(identity.error);
    if (pending && (pending.hostId !== env.hostId || pending.projectId !== parent.projectId ||
        pending.environmentId !== env.id || !sameWorkspace(pending.workspace, identity.workspace)))
      throw new Error("The preparation's pinned parent workspace changed.");
    const generation = records.rootGeneration({ hostId: env.hostId, workspace: identity.workspace });
    let planning;
    try {
      await host.call("openspec", {}, opts);
      planning = await host.call("planning", { ...input, existingPlan: existingPlan || !!pending }, opts);
    } catch (error) {
      records.existing(owner, request, { ...opts, workspace: identity.workspace });
      throw error;
    }
    if ("error" in planning) {
      records.existing(owner, request, { ...opts, keys: planning.keys });
      throw new Error(planning.error);
    }
    if (!sameWorkspace(identity.workspace, planning.workspace))
      throw new Error("The selected OpenSpec workspace changed during preparation.");
    return preparationReport(records.prepare({
      owner, projectId: parent.projectId, environmentId: env.id, hostId: env.hostId,
      workspace: planning.workspace, request, brief, planIdentity: planning.identity,
    }, generation, pending, released));
  }
  async function start(owner: string, named: Partial<Request>) {
    return withStaleRelease(owner, released => startOnce(owner, named, released));
  }
  async function startOnce(owner: string, named: Partial<Request>, released: AutomaticStep[]) {
    // A bare start has no change to replay until the host resolves the only active one.
    if (named.change) {
      const existing = records.existing(owner, named as Request);
      if (existing) return report(existing);
    }
    const pending = records.activePreparation(owner);
    const identified = await identifyStart(owner, named).catch(error => {
      const winning = named.change ? records.existing(owner, named as Request, {}) : undefined;
      if (winning) return { winning };
      throw error;
    });
    if ("winning" in identified) return report(identified.winning);
    const { parent, env, input, opts, identity } = identified;
    if ("error" in identity && !named.change) throw new Error(identity.error);
    const request: Request = { ...named, change: named.change ?? (identity as { change: string }).change };
    input.change = request.change;
    if (!named.change) {
      const early = records.existing(owner, request);
      if (early) return report(early);
    }
    const replay = records.existing(owner, request, "error" in identity
      ? { ...opts, keys: identity.keys }
      : { ...opts, workspace: identity.workspace });
    if (replay) return report(replay);
    if ("error" in identity) throw new Error(identity.error);
    let skills: Selections;
    let phaseModels: PhasePreferences;
    try {
      await qualifySubmission();
      await host.call("openspec", {}, opts);
      const applicable = phases;
      phaseModels = await resolveWorkerPreferences(bb.sdk,
        owner, parent.projectId, env.id, applicable, await choices.resolvedPreferences(parent.projectId), "start");
      skills = await selections(parent.projectId, env.id, env.hostId, identity.workspace.checkout, phaseModels, applicable);
    } catch (error) {
      const winning = records.existing(owner, request, { ...opts, workspace: identity.workspace });
      if (winning) return report(winning);
      throw error;
    }
    const target = await host.call("intake", { ...input, identify: false }, opts);
    if ("error" in target) {
      const winning = records.existing(owner, request, { ...opts, keys: target.keys });
      if (winning) return report(winning);
      throw new Error(target.error);
    }
    if (!target.handoff)
      throw new Error("Missing admission evidence for " + target.workspace.changeDir);
    const created = records.create(
      {
        owner,
        projectId: parent.projectId,
        environmentId: env.id,
        hostId: env.hostId,
        workspace: target.workspace,
        admitted: target.handoff,
        skills,
      },
      request,
      phaseModels,
      pending,
      released,
    );
    if (!created.submit) return report(created.record);
    return { ...await launch(created.record), previewDirective: loopPreviewDirective(created.record.id) };
  }
  // threads.get answers a deleted thread with HTTP 404 "Thread not found" (code thread_not_found) and the SDK
  // thread carries deletedAt. Any other lookup error leaves the owner's state unknown, which is never stale.
  async function ownerState(owner: string): Promise<"live" | "archived" | "deleted" | "unknown"> {
    try {
      const thread = await bb.sdk.threads.get({ threadId: owner });
      if (thread.id !== owner) return "unknown";
      return thread.deletedAt != null ? "deleted" : thread.archivedAt ? "archived" : "live";
    } catch (error) {
      return error instanceof experimental_BbHttpError && error.status === 404 && error.code === "thread_not_found"
        ? "deleted" : "unknown";
    }
  }
  // Releases the blocker of a refused claim when it is stale and provably settled. Returns the recorded step,
  // "gone" when the blocker vanished and a retry can succeed, or undefined when the conflict stands.
  async function releaseStale(c: ClaimConflict, caller: string): Promise<AutomaticStep | "gone" | undefined> {
    if (c.kind === "preparation") {
      const p = records.preparation(c.id);
      if (!p || p.released || p.promoted) return "gone";
      if (await ownerState(p.owner) !== "deleted") return;
      await detachedScan(p.hostId, p.workspace, p.reservedAt);
      const reason = "owning parent thread " + p.owner + " was deleted";
      if (!records.staleReleasePreparation(p, caller, reason)) return;
      return { kind: "stale-release", reason, released: p.id, at: Date.now() };
    }
    const b = records.find(c.id);
    if (!b || b.closed) return "gone";
    if (b.intent || records.archiveHold(b.hostId, b.workspace.planningRoot)?.handoff === b.id) return;
    // A quarantined handoff has unresolved dispatch or worker identity evidence.
    if (b.quarantine || await ownerState(b.owner) !== "deleted") return;
    const reason = "owning parent thread " + b.owner + " was deleted";
    try {
      await releaseProof(b, undefined, "deleted-owner");
    } catch (error) {
      throw new Error(c.message + " The handoff cannot be proven settled: " + error, { cause: error });
    }
    if (await ownerState(b.owner) !== "deleted") return;
    if (!records.staleRelease(b, caller, reason)) return;
    return { kind: "stale-release", reason, released: b.id, at: Date.now() };
  }
  // A refused claim is released first when its holder is stale. The loop ends at the first blocker it cannot release.
  async function withStaleRelease<T>(caller: string, attempt: (released: AutomaticStep[]) => Promise<T>): Promise<T> {
    const released: AutomaticStep[] = [];
    for (let tries = 0; ; tries++) {
      try {
        return await attempt(released);
      } catch (error) {
        if (!(error instanceof ClaimConflict) || tries >= 16) throw error;
        const step = await releaseStale(error, caller);
        if (!step) {
          const owner = error.kind === "handoff" ? records.get(error.id).owner : records.preparation(error.id)?.owner;
          const ownerNow = owner ? await ownerState(owner) : undefined;
          const blocked = error.kind === "handoff" ? records.get(error.id) : undefined;
          if (blocked && !blocked.closed && ownerNow === "deleted" &&
              (blocked.intent || records.archiveHold(blocked.hostId, blocked.workspace.planningRoot)?.handoff === blocked.id))
            throw new ClaimConflict("Handoff " + blocked.id + " holds a protected archive hold at " + blocked.workspace.planningRoot +
              ". Its owning parent thread was deleted, the hold stays, and no other parent inherits resolution authority.",
              error.kind, error.id);
          const hint = ownerNow === "archived"
            ? error.kind === "handoff"
              ? " The owning parent is archived. Unarchive it and close or resume the handoff there."
              : " The owning parent is archived. Unarchive it and release the preparation there."
            : "";
          const blocker = error.kind === "handoff" ? records.get(error.id) : undefined;
          const note = blocker?.quarantine && !blocker.closed ? " The recorded execution is quarantined." : "";
          throw hint || note ? new ClaimConflict(error.message + hint + note, error.kind, error.id) : error;
        }
        if (step !== "gone") released.push(step);
      }
    }
  }
  // Several open records: list them from stored rows only. Nothing is rechecked, chosen or submitted.
  function openRecords(owner: string) {
    const held = records.held(owner);
    if (held.handoffs.length + held.preparations.length < 2) return undefined;
    return { records: [
      ...held.handoffs.map(h => {
        const attempt = currentExecution(h);
        if (!attempt) throw new Error("Missing retained Loop attempt for " + h.id);
        const { runId, phase, state } = executionView(h, attempt);
        return { handoff: h.id, change: h.request.change, runId, phase,
          state: h.quarantine ? "quarantined" : state, quarantine: h.quarantine, preparation: false };
      }),
      ...held.preparations.map(p => ({ handoff: p.id, change: p.request.change, state: "preparing",
        phase: undefined, quarantine: undefined, preparation: true })),
    ] };
  }
  async function status(owner: string, id?: string, inspect = true) {
    // ponytail: the list is cast to the single-report type so typed callers keep working. It only reaches JSON output.
    const list = id === undefined ? openRecords(owner) : undefined;
    if (list) return list as never;
    const r = id ? records.owner(owner, id) : records.latest(owner);
    if (!r) return null;
    const attempt = r.executions?.find(e => e.id === id) ?? currentExecution(r);
    if (!attempt) throw new Error("Missing retained Loop attempt for " + r.id);
    if (inspect || r.intent) await execution.inspect(attempt.id);
    const fresh = records.get(r.id);
    if (!fresh.closed && fresh.intent && currentExecution(fresh)?.id === attempt.id) return reconcileIntent(fresh);
    return report(fresh, undefined, inspect, attempt.id);
  }
  // One archive settlement per handoff at a time in this process. The parent's advance, status and resolve all settle through here, so none of them races another over the same intent.
  const settlements = new Map<string, Promise<unknown>>();
  function exclusiveSettlement<T>(id: string, settle: (waited: boolean) => Promise<T>): Promise<T> {
    const prior = settlements.get(id);
    // The earlier caller reports its own result or error. A later caller only waits for it to end.
    const run = prior ? prior.then(() => settle(true), () => settle(true)) : settle(false);
    settlements.set(id, run);
    const done = () => { if (settlements.get(id) === run) settlements.delete(id); };
    run.then(done, done);
    return run;
  }
  function reconcileIntent(r: Handoff) {
    return exclusiveSettlement(r.id, async waited => {
      if (waited) {
        // A row another caller closed or settled while this one waited is reported as it is.
        const fresh = records.get(r.id);
        if (fresh.closed || !isDeepStrictEqual(fresh.outcome, r.outcome) || !isDeepStrictEqual(fresh.inspection, r.inspection))
          return report(fresh);
        r = fresh;
      }
      const ownerSettlement = async () => {
        await releaseProof(r);
        if (await ownerState(r.owner) !== "live") throw new Error("The owning parent is unavailable. The holds stay.");
      };
      try {
        await ownerSettlement();
      } catch (error) {
        return report(r, error);
      }
      try {
        if (!r.outcome) {
          const observed = await host.call("observe", { intent: r.intent! }, options(r)).then(
            observation => ({ observation }), error => ({ error }),
          );
          if ("error" in observed) return report(r, observed.error);
          if (await ownerState(r.owner) !== "live") return report(r, "The owning parent is unavailable. The holds stay.");
          r = records.finish(r, observed.observation);
          if (!r.outcome) return report(r);
          try { await ownerSettlement(); } catch (error) { return report(r, error); }
        }
        return report(records.release(r));
      } catch (error) {
        if (error instanceof EvidenceConflict) return report(r, error);
        throw error;
      }
    });
  }
  async function nativePermission(call: PermissionWindow, worker: string) {
    return permissionFromEvents(call, worker, await workerEvents(bb.sdk, worker));
  }
  function rememberDenial(attempt: PhaseExecution, permission?: NativePermission) {
    if (permission?.denied && !attempt.latePermission)
      records.updateExecution(attempt.id, (_row, current) => recordDenial(current,
        { original: attempt.dispatch, completion: attempt.completion, permission }));
  }

  function reportAdvancePermission(r: Handoff, attempt: PhaseExecution, permission: NativePermission) {
    rememberDenial(attempt, permission);
    return report(records.get(r.id), undefined, false, attempt.id, permission);
  }

  function reportSettledDenial(r: Handoff, settled: SettledAttempt) {
    const permission = settled.permissionWindow?.permission;
    if (permission?.denied) return reportAdvancePermission(r, settled.attempt, permission);
  }

  async function report(r: Handoff, failure?: unknown, inspectSettlement = false, runId?: string, permission?: NativePermission) {
    const attempt = r.executions?.find(e => e.id === runId) ?? currentExecution(r);
    if (!attempt) throw new Error("Missing retained Loop attempt for " + r.id);
    const view = executionView(r, attempt);
    const cancellation = view.cancellation && { ...view.cancellation,
      retry: await execution.retryEvidence(r, attempt) ? "bb openspec-loop stop " + attempt.id + " --json" : undefined };
    const direct = { ...view, cancellation };
    let settlement = failure === undefined ? undefined : String(failure);
    let recovery: { kind: "verify-only"; command: string; apply: Handoff["latest"]; checkpoint: VerifyCheckpoint } |
      { kind: "blocked"; blocker: string } | undefined;
    if (inspectSettlement && direct.current && !r.closed && attempt.completion && !r.intent) {
      try {
        const chain = await releaseProof(r);
        permission = chain[0].permissionWindow?.permission;
        if (failedVerify(r, attempt)) {
          const checkpoint = await strictVerifyCheckpoint(r, chain, await resumeIdentity(r), outstandingRechecks(r), true);
          records.current(r);
          recovery = { kind: "verify-only", command: "bb openspec-loop resume " + r.id + " --verify-only --json",
            apply: r.latest, checkpoint };
        }
      } catch (error) {
        failure = error;
        settlement = String(error);
        // Settlement can discover a conflicting interruption and revoke the grant during this very read.
        if (r.request.continuePhases && !r.delegationRevoked) {
          const latest = records.get(r.id);
          if (latest.delegationRevoked) direct.continuation = continuation(latest);
        }
        if (failedVerify(r, attempt)) recovery = { kind: "blocked", blocker: settlement };
      }
    }
    const waiting = settlingCause(failure);
    const settling = waiting && attempt.completion && Date.now() - attempt.completion.at <= settlingWindow
      ? { run: attempt.id, ...waiting.detail, since: attempt.completion.at } : undefined;
    const disposition = deliveryDisposition(r);
    const previousCheck = new Map<string, string>();
    const acceptedRounds = (r.acceptances ?? []).filter(entry => !entry.superseded).map(accepted => {
      const { phase, attempt, child, call, fingerprint, blocker, acceptanceId } = accepted;
      const result = verdict.safeParse(accepted.result);
      const checker = phase === "Review" || phase === "Verify";
      const previous = checker ? previousCheck.get(phase) : undefined;
      if (checker) previousCheck.set(phase, fingerprint);
      return { phase, attempt, worker: child, call, ...(acceptanceId && { acceptanceId }),
        destination: result.data?.destination, findingLocations: result.data?.findings.map(item => item.location) ?? [],
        sameWorkspace: previous === undefined ? null : previous === fingerprint, ...(blocker && { stopReason: blocker }) };
    });
    const beginRefusal = direct.current && r.beginRefusal ? direct.beginRefusal : undefined;
    const blocker = direct.acceptance?.blocker;
    const stopReason = savedDenial(r, attempt) ?? permission ?? (blocker?.kind === "permission" ? blocker
      : beginRefusal ? { kind: "clearance" as const, evidence: beginRefusal.error }
      : direct.completion?.kind === "failed" ? { kind: "failed-call" as const, evidence: direct.completion.error }
      : blocker ?? (asVerdict(direct.acceptance?.result)?.destination === "escalate"
        ? { kind: "escalated" as const, result: direct.acceptance?.result } : undefined));
    const hold = !r.closed && direct.current ? r.interrupted?.hold : undefined;
    const interruptedBaseline = hold && inspectSettlement ? {
      decisionId: hold.id,
      candidateFingerprint: (await host.call("snapshot", r.workspace, options(r))).full,
      adoptedFingerprint: r.decisionSources?.[hold.id]?.adoption?.fingerprint,
    } : undefined;
    if (interruptedBaseline) records.current(r);
    if (inspectSettlement) rememberDenial(attempt, permission);
    return {
      disposition, checkoutReleased: r.closed === true, settlement: r.closed || settling ? undefined : settlement,
      ...(settling && !r.closed && { settling }), automaticSteps: r.automatic ?? [],
      inspectionReason: r.outcome ? undefined : r.inspection?.differences[0],
      handoff: r.id, change: r.request.change, attempt: direct.attempt,
      submissionDiagnostic: direct.diagnostic, ...(beginRefusal && { beginRefusal }),
      ...(r.quarantine && !r.closed && { quarantine: r.quarantine }), ...(recovery && { recovery }),
      execution: direct, runId: direct.runId,
      state: r.staleRelease ? "stale-released" : r.ownerClosure ? "owner-closed" : r.closed ? (r.outcome ? "archived" : "resolved") : direct.state,
      phase: direct.phase,
      failedDispatch: direct.completion?.kind === "rejected" || undefined,
      phaseModels: r.args.phaseModels, acceptedRounds,
      stopReason,
      ...(r.ownerClosure && { ownerClosure: r.ownerClosure }), ...(r.staleRelease && { staleRelease: r.staleRelease }),
      decisions: await Promise.all((r.decisions ?? []).map(async record => {
        const { binding, ...d } = record;
        const last = currentOpening(record);
        const interaction = inspectSettlement && last && !record.answer && !last.response
          ? await decisionInteraction(bb, r.owner, last.opening) : undefined;
        return { ...d, state: decisionState(record), ...(interaction && { interaction }) };
      })),
      governingDecisions: governing(r).map(d => d.id), ownerStopped: !!r.ownerStopped, progress: r.progress,
      latest: r.latest, decision: hold ?? r.decision, ...(interruptedBaseline && { interruptedBaseline }),
      outcome: r.outcome, inspection: r.inspection,
      active: r.workspace.changeDir, archive: r.intent?.destination, lastAction: r.intent?.lastAction,
      processes: [...reportedProcesses(r).map(entry => "pid:" + entry.pid + (entry.label ? " " + entry.label : "")),
        ...(r.nativePid && !r.closed ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : [])],
    };
  }
  async function listWorkers(r: Handoff) {
    const pageSize = 200;
    const detected = await detectedVersion();
    // Supported SDK routes apply the requested limit without a cap.
    if (!supportedBbVersion(detected))
      throw new Error("Worker inventory coverage unavailable: effective thread list limit is unknown. " +
        versionMismatch(detected) + heldClaims(r));
    const page = (limit: number, offset: number) => bb.sdk.threads.list({
      projectId: r.projectId, originPluginId: bb.pluginId, includeHidden: true, limit, offset,
    }).catch(error => {
      throw new Error("Worker inventory coverage unavailable: thread list at offset " + offset + ", limit " + limit + ": " + error);
    });
    const first = await page(pageSize, 0);
    const ids = new Set(first.map(worker => worker.id));
    if (first.length > pageSize || ids.size !== first.length)
      throw new Error("Worker inventory coverage unavailable: conflicting thread list at offset 0");
    let last = first.length;
    for (let offset = pageSize; last === pageSize; offset += pageSize) {
      const batch = await page(pageSize, offset);
      if (batch.length > pageSize)
        throw new Error("Worker inventory coverage unavailable: oversized thread page at offset " + offset);
      for (const { id } of batch) {
        if (ids.has(id)) throw new Error("Worker inventory coverage unavailable: duplicate thread " + id + " at offset " + offset);
        ids.add(id);
      }
      last = batch.length;
    }
    // A page cap would also end the listing on a short page. The next page must be empty.
    if (last > 0) {
      const rest = await page(pageSize, ids.size);
      if (rest.length) throw new Error("Worker inventory coverage unavailable: more threads follow offset " + ids.size);
    }
    if (ids.size >= pageSize) {
      const witness = await page(ids.size + 1, 0);
      if (witness.length !== ids.size || new Set(witness.map(worker => worker.id)).size !== ids.size ||
          witness.some(worker => !ids.has(worker.id)))
        throw new Error("Worker inventory coverage unavailable: membership witness differs from paged discovery");
      return witness;
    }
    return first;
  }
  async function directInventory(r: Handoff, e: PhaseExecution, attaching?: string) {
    const listed = await listWorkers(r);
    const attempts = r.executions ?? [];
    const identities = new Map<string, PhaseExecution>();
    const metadataKeys = new Set(attempts.flatMap(attempt => [attempt.id, attempt.call, attempt.attempt]));
    for (const attempt of attempts) {
      const workerId = attempt.id === e.id && attaching ? attaching : attempt.attachment?.workerId;
      if (!workerId) continue;
      if (identities.has(workerId)) throw new Error("Conflicting Loop attachments for worker " + workerId);
      identities.set(workerId, attempt);
    }
    const missing = new Map(identities);
    for (let offset = 0; offset < listed.length; offset += 200) {
      const batch = listed.slice(offset, offset + 200);
      const ids = new Set(batch.map(worker => worker.id));
      const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: bb.pluginId, threadIds: [...ids] });
      const byId = new Map<string, (typeof threads)[number]["metadata"]>();
      for (const { threadId, metadata } of threads) {
        if (!ids.has(threadId) || byId.has(threadId)) throw new Error("Conflicting BB metadata inventory for worker " + threadId);
        byId.set(threadId, metadata);
      }
      for (const { id, lifecycleOwnerThreadId: owner, archivedAt } of batch) {
        const metadata = byId.get(id);
        const attempt = identities.get(id);
        if (attempt && owner === r.owner) {
          const observed = metadata ?? await bb.sdk.threads.getPluginMetadata({ threadId: id });
          if (Object.entries(workerMetadata(r, attempt)).every(([key, value]) => observed?.[key] === value)) {
            missing.delete(id);
            continue;
          }
        }
        const unrelated = metadata?.handoffId !== r.id &&
          ![metadata?.attemptId, metadata?.runId, metadata?.callId].some(key => typeof key === "string" && metadataKeys.has(key));
        if (!attempt && owner && unrelated && (metadata?.ownerThreadId === undefined || metadata.ownerThreadId === owner)) {
          if (owner !== r.owner) continue;
          if (typeof metadata?.runId === "string") {
            const previous = records.execution(metadata.runId);
            const abandonedInitial = previous && isAbandoned(previous.handoff) && previous.attempt.predecessor === null &&
              previous.handoff.environmentId === r.environmentId && previous.handoff.hostId === r.hostId &&
              (!previous.attempt.acknowledgedWorker || previous.attempt.acknowledgedWorker === id);
            if (previous?.handoff.owner === owner && previous.handoff.projectId === r.projectId &&
                previous.handoff.id !== r.id && previous.attempt.dispatchedAt !== undefined &&
                (previous.attempt.attachment?.workerId === id || (!previous.attempt.attachment &&
                  (previous.handoff.quarantine || abandonedInitial))) &&
                Object.entries(workerMetadata(previous.handoff, previous.attempt)).every(([key, value]) => metadata[key] === value)) continue;
            // Closed handoffs can expire while BB retains their archived workers and private plugin metadata.
            if (!previous && archivedAt != null && metadata.loopWorker === 1 && metadata.ownerThreadId === owner &&
                typeof metadata.handoffId === "string" && metadata.handoffId &&
                typeof metadata.attemptId === "string" && metadata.attemptId && typeof metadata.callId === "string" && metadata.callId &&
                metadata.runId.startsWith("loop_") &&
                isDeepStrictEqual(metadata, await bb.sdk.threads.getPluginMetadata({ threadId: id }))) continue;
          }
        }
        const implicated = attempt ?? attempts.find(item => item.id === metadata?.runId && item.call === metadata?.callId);
        throw new Error("Missing or conflicting BB identity for worker " + id + " in Loop run " +
          (implicated?.id ?? e.id) + " for call " + (implicated?.call ?? e.call));
      }
    }
    for (const [workerId, attempt] of missing) {
      if (workerId !== attaching && await isDeletedWorker(attempt, workerId)) continue;
      throw new Error("BB worker inventory omits worker " + workerId + " for Loop run " + attempt.id);
    }
    return new Map(listed.map(worker => [worker.id, worker]));
  }

  async function isDeletedWorker(attempt: PhaseExecution, workerId: string) {
    try {
      const thread = await execution.lookupWorker(attempt, workerId);
      return thread.id === workerId && thread.deletedAt != null;
    } catch (error) {
      if (error instanceof experimental_BbHttpError && error.status === 404 && error.code === "thread_not_found") return true;
      throw error;
    }
  }
  async function checkDeletedWorker(r: Handoff, e: PhaseExecution, worker: string, permitSavedProof = false) {
    if (await detectedVersion() !== "0.52.0") throw new Error("BB deleted-worker teardown contract is unqualified for this version");
    checkDeletedWorkerTerminals(bb.server.experimental_dataDir, {
      id: worker, projectId: r.projectId, environmentId: r.environmentId, hostId: r.hostId, reservedAt: e.reservedAt,
      hasPrePurgeProof: () => {
        if (!permitSavedProof) return false;
        const fresh = records.execution(e.id);
        return fresh?.handoff.id === r.id && fresh.attempt.attachment?.workerId === worker &&
          fresh.attempt.deletionProof?.workerId === worker;
      },
    });
  }
  async function observeWorkerPurge({ threadId, projectId }: { threadId: string; projectId: string }) {
    const found = execution.observeWorker(threadId, projectId, true);
    if (found && !found.handoff.closed) {
      try {
        await checkDeletedWorker(found.handoff, found.attempt, threadId);
        records.updateExecution(found.attempt.id, (r, e) => {
          if (e.deletionProof || r.closed || e.attachment?.workerId !== threadId) return false;
          e.deletionProof = { workerId: threadId, checkedAt: Date.now() };
          return true;
        });
      } catch (error) {
        // BB's purge may proceed even when Loop cannot qualify checkout release.
        bb.log.warn("Could not verify teardown before BB purged Loop worker " + threadId + ": " + error);
      }
    }
    return { action: "proceed" } as const;
  }
  async function checkCleanup(r: Handoff, e: PhaseExecution, thread: Awaited<ReturnType<typeof bb.sdk.threads.get>>) {
    if (!settledWorker(thread.status, thread.runtime?.displayStatus, thread.archivedAt, e.completion) ||
        thread.activeBackgroundAgentCount !== 0)
      throw new Error("BB worker is still active");
    await checkQueuedWork(thread);
    if ((await bb.sdk.threads.interactions.list({ threadId: thread.id })).length)
      throw new Error("BB worker still has an interaction");
    await checkBackgroundTasks(thread.id);
    await checkCommands(r, e, thread.id);
    await checkProcesses(r);
    const current = await execution.verifyWorker(r, e, thread.id);
    if (current.updatedAt !== thread.updatedAt || current.status !== thread.status || current.archivedAt !== thread.archivedAt ||
        current.queuedMessageCount !== 0 || current.activeBackgroundAgentCount !== 0)
      throw new Error("BB worker changed during cleanup inspection");
  }
  async function listBackgroundTasks(threadId: string) {
    const { backgroundTasks } = await bb.sdk.threads.experimental_backgroundTasks.list({ threadId });
    if (!Array.isArray(backgroundTasks) || backgroundTasks.some(task =>
      !task || typeof task.itemId !== "string" || !task.itemId || typeof task.description !== "string" ||
      typeof task.taskType !== "string" || !task.taskType) ||
      new Set(backgroundTasks.map(task => task.itemId)).size !== backgroundTasks.length)
      throw new Error("incomplete or conflicting task list");
    return backgroundTasks as { itemId: string; taskType: string; description: string }[];
  }
  async function checkBackgroundTasks(threadId: string, activity: BackgroundActivity[] = []) {
    let tasks: Awaited<ReturnType<typeof listBackgroundTasks>>;
    try {
      tasks = await listBackgroundTasks(threadId);
    } catch (error) {
      const observed = activity.map(({ label, count }) => label + count).join(", ");
      throw new Error((observed ? observed + "; task details unavailable" : "Background task coverage unavailable") + ": " + error);
    }
    const describe = (task: typeof tasks[number]) => task.itemId + " (" + (task.description || "description unavailable") + ")";
    const reported = new Set<string>();
    const diagnostics = activity.map(({ label, count, matches }) => {
      const matching = tasks.filter(task => matches(task.taskType)).slice(0, count);
      const details = matching.map(task => {
        reported.add(task.itemId);
        return describe(task);
      });
      if (matching.length < count) details.push("task details unavailable (" + (count - matching.length) + " missing)");
      return label + count + ": " + details.join(", ");
    });
    const additional = tasks.filter(task => !reported.has(task.itemId));
    if (additional.length)
      diagnostics.push((activity.length ? "Additional background tasks observed" : "Unsettled background tasks") +
        ": " + additional.map(describe).join(", "));
    if (diagnostics.length) throw new Error(diagnostics.join("; "));
  }
  async function checkTerminals(threadId: string) {
    // Supported BB returns the unpaginated inventory of live sessions for this thread.
    const { sessions } = await bb.sdk.terminals.list({ scope: { kind: "thread", threadId } });
    if (!Array.isArray(sessions)) throw new Error("Terminal session inventory unavailable");
    const active = sessions.find(session => session.status !== "exited");
    if (active) throw new Error("Unsettled terminal command " + active.id + " (" + active.status + ")");
  }
  function checkTerminalDispatch(e: PhaseExecution, dispatch: ReturnType<typeof dispatchEvidence>) {
    if (!confirmsOriginal(e.dispatch, dispatch.original))
      throw new Error("Missing or conflicting BB dispatch evidence for Loop run " + e.id);
    const saved = e.completion, observed = dispatch.completion;
    if (!saved || !observed || observed.requestId !== saved.requestId || observed.turnId !== saved.turnId ||
        observed.kind !== saved.kind || observed.at !== saved.at)
      throw new Error("Missing or conflicting terminal outcome for the original BB request");
  }
  async function checkCommands(r: Handoff, e: PhaseExecution, threadId: string) {
    await checkTerminals(threadId);
    const pending = new Map<string, { id: string; seq: number }>();
    const background = new Map<string, string>();
    const events = await workerEvents(bb.sdk, threadId);
    const dispatch = dispatchEvidence(events, bb.pluginId, e);
    const restart = e.completion?.restart;
    if (restart) {
      // Cleanup and settlement must both prove the original dispatch, terminal turn and restart.
      checkTerminalDispatch(e, dispatch);
      if (!isDeepStrictEqual(dispatch.completion?.restart, restart)) {
        // A shorter history cannot prove a contradiction. A conflicting read covering the saved marker
        // invalidates concurrent reservations and dispatches through the existing handoff comparison.
        if (events.some(event => event.seq === restart.seq))
          records.updateExecution(e.id, (row, attempt) => {
            if (row.closed || attempt.restartConflict || attempt.attachment?.workerId !== threadId ||
                !isDeepStrictEqual(attempt.completion, e.completion)) return false;
            attempt.restartConflict = true;
            if (row.request.continuePhases) row.delegationRevoked = true;
            return true;
          });
        throw new Error("BB restart evidence changed for the interrupted Loop worker " + threadId);
      }
    }
    if (dispatch.permission?.denied && governing(r).some(d => d.run === e.id))
      records.updateExecution(e.id, (_row, current) => recordDenial(current, dispatch));
    for (const event of events) {
      if (event.type === "item/backgroundTask/completed") {
        background.delete(event.data.item.id);
        continue;
      }
      if (event.type === "item/backgroundTask/progress" ||
          (event.type === "item/started" && event.data.item.type === "backgroundTask")) {
        const item = event.data.item;
        if (item.type !== "backgroundTask") throw new Error("Conflicting background task progress");
        const { id, description } = item;
        background.set(id, id + " (" + (description || "description unavailable") + ")");
        continue;
      }
      if (event.type !== "item/started" && event.type !== "item/completed") continue;
      const item = event.data.item;
      if (item.type !== "commandExecution" && item.type !== "toolCall" && item.type !== "fileChange") continue;
      const key = JSON.stringify([
        event.data.providerThreadId, event.scope.kind === "turn" ? event.scope.turnId : null, item.type, item.id,
      ]);
      // Interruption alone cannot prove the underlying operation stopped.
      if (event.type === "item/started" || item.status === "pending" ||
          (item.status === "interrupted" && (item.type !== "commandExecution" ||
            (item.exitCode === undefined && !deniedBeforeExecution(events, event)))))
        pending.set(key, { id: item.id, seq: event.seq });
      else pending.delete(key);
    }
    if (background.size) throw new Error("Unsettled background tasks: " + [...background.values()].join(", "));
    if (pending.size) throw new Error("Unsettled foreground operation: " + [...pending.values()].map(item => item.id).join(", "));
    return { events, dispatch };
  }
  async function checkQueuedWork(child: Awaited<ReturnType<typeof bb.sdk.threads.get>>) {
    if (child.queuedMessageCount !== 0 || (await bb.sdk.threads.queue.list({ threadId: child.id })).length !== 0)
      throw new Error("queued work or retry");
  }
  async function checkListedWorker(r: Handoff, e: PhaseExecution, worker: Awaited<ReturnType<typeof listWorkers>>[number]) {
    const { id, environmentId, status, runtime, queuedWork, activity, hasPendingInteraction, archivedAt } = worker;
    if (environmentId !== r.environmentId) throw new Error("Worker inventory recorded a conflicting environment for " + id);
    const counts: (Omit<BackgroundActivity, "count"> & { count: number | undefined })[] = [
      { label: "Unsettled background commands, count ", count: activity?.activeBackgroundCommandCount,
        matches: (type: string) => type === "local_bash" },
      { label: "Background agent count ", count: activity?.activeBackgroundAgentCount, matches: isBackgroundAgentTaskType },
      { label: "Active workflow count ", count: activity?.activeWorkflowCount, matches: (type: string) => type === "local_workflow" },
    ];
    const observed = counts.filter((item): item is BackgroundActivity => item.count !== undefined && item.count > 0);
    if (observed.length) await checkBackgroundTasks(id, observed);
    const unproven = counts.find(({ count }) => count !== 0);
    if (unproven) throw new Error("Background task coverage unavailable: " + unproven.label + unproven.count);
    if (!settledWorker(status, runtime?.displayStatus, archivedAt, e.completion)) {
      const message = "worker is not settled (" + status + "/" + runtime?.displayStatus + ")";
      throw activeWorker(status, runtime?.displayStatus) ? new Settling(message) : new Error(message);
    }
    if (hasPendingInteraction !== false) throw new Error("Worker inventory has pending or unproven interaction status");
    if (queuedWork !== "none") throw new Error("Worker inventory has queued or unproven work");
  }
  async function checkWorker(r: Handoff, e: PhaseExecution, delegated: boolean): Promise<PermissionWindow | undefined> {
    const workerId = e.attachment?.workerId;
    if (!workerId || workerId !== e.acknowledgedWorker || e.dispatchedAt === undefined || !e.completion)
      throw new Error("Missing exact terminal dispatch or verified attachment");
    if (await isDeletedWorker(e, workerId)) {
      await checkDeletedWorker(r, e, workerId, true);
      return;
    }
    const child = await execution.verifyWorker(r, e, workerId);
    if (!settledWorker(child.status, child.runtime?.displayStatus, child.archivedAt, e.completion)) {
      const message = "worker is not settled (" + child.status + "/" + child.runtime?.displayStatus + ")";
      throw activeWorker(child.status, child.runtime?.displayStatus) ? new Settling(message) : new Error(message);
    }
    await checkQueuedWork(child);
    if (child.activeBackgroundAgentCount !== 0) throw new Error("Active or unproven background agents");
    if ((await bb.sdk.threads.interactions.list({ threadId: workerId })).length) throw new Error("pending or resolving interaction");
    await checkBackgroundTasks(workerId);
    const { events, dispatch } = await checkCommands(r, e, workerId);
    if (dispatch.problem) throw new Error(dispatch.problem);
    // Retirement can settle later activity, but it cannot attribute that activity
    // to the single dispatch that authorized a delegated transition.
    if (delegated && !soleDispatch({ observation: mergeDispatch(e.dispatchObservation, dispatch.observation) }))
      throw new Error("Competing activity on delegated predecessor " + e.id);
    const queuedCancellation = e.completion.kind === "cancelled" && e.completion.queueId && !e.dispatch &&
      e.completion.queueId === e.attachment?.queueId && !dispatch.observation;
    if (!queuedCancellation && !e.completion.restart) checkTerminalDispatch(e, dispatch);
    const checked = queuedCancellation ? undefined : await checkDispatches(bb.sdk, workerId, events, bb.pluginId);
    const fresh = await execution.verifyWorker(r, e, workerId);
    if (!settledWorker(fresh.status, fresh.runtime?.displayStatus, fresh.archivedAt, e.completion) || fresh.activeBackgroundAgentCount !== 0)
      throw new Error("BB worker state changed during dispatch verification");
    if (checked?.possibleContinuation && fresh.archivedAt == null)
      throw new Error("Unresolved host-daemon restart continuation");
    await checkQueuedWork(fresh);
    if ((await bb.sdk.threads.interactions.list({ threadId: workerId })).length) throw new Error("interaction appeared during settlement");
    await checkBackgroundTasks(workerId);
    const [tail] = await bb.sdk.threads.events.list({ threadId: workerId, order: "desc", limit: "1" });
    if (!isDeepStrictEqual(tail, events.at(-1))) throw new Error("BB dispatch events changed during the worker recheck");
    if (checked) await recheckDeclines(bb.sdk, checked.declines);
    await checkTerminals(workerId);
    if (dispatch.completion && dispatch.original?.turnId !== undefined) {
      const { turnId, startedAt } = dispatch.original;
      const call = { id: e.call, turnId, startedAt, finishedAt: dispatch.completion.at };
      return { ...call, permission: dispatch.permission };
    }
  }

  async function releaseProof(r: Handoff, runId = currentExecution(r)?.id, purpose?: "deleted-owner" | "delegated"): Promise<SettledAttempt[]> {
    const head = currentExecution(r);
    if (!head || !runId || (r.quarantine && !r.quarantine.restored))
      throw new Error("Missing exact Loop attempt or unproven quarantine for handoff " + r.id);
    const chain = attemptChain(r, runId);
    const listed = await directInventory(r, head);
    const result: SettledAttempt[] = [];
    const granted = [...r.writerEvidence.grants, ...r.acceptances ?? []];
    for (const witness of granted) {
      const e = r.executions?.find(attempt => attempt.id === witness.run);
      if (!e || e.call !== witness.call || e.attempt !== witness.attempt || e.phase !== witness.phase ||
          e.attachment?.workerId !== witness.child)
        throw new Error("Missing or conflicting Loop identity for recorded call " + witness.call + " and worker " + witness.child);
    }
    if (r.clearance && (head.call !== r.clearance.call || head.phase !== r.clearance.phase ||
        head.attachment?.workerId !== r.clearance.child)) throw new Error("Saved clearance conflicts with the exact Loop attempt");
    for (const attempt of chain) {
      let permissionWindow: PermissionWindow | undefined;
      if (completedWithoutDispatch(attempt)) {
        // The reservation transaction recorded a terminal outcome before entering BB spawn.
      } else if (purpose === "deleted-owner" && attempt === chain[0] && attempt.dispatchedAt === undefined && !attempt.completion &&
          !attempt.acknowledgedWorker && !attempt.attachment && r.submission?.state === "reserved") {
        // Parent deletion and a never-dispatched journal close the remaining authority to spawn.
      } else {
        try {
          const worker = listed.get(attempt.attachment?.workerId ?? "");
          if (worker) await checkListedWorker(r, attempt, worker);
          permissionWindow = await checkWorker(r, attempt, purpose === "delegated" && attempt === chain[0]);
        }
        catch (error) {
          const detail = { call: attempt.call, worker: attempt.attachment?.workerId };
          throw new Error("Cannot verify Loop run " + attempt.id + " call " + attempt.call +
            (detail.worker ? " worker " + detail.worker : "") + ": " + error,
          { cause: error instanceof Settling ? new Settling(error.message, detail) : error });
        }
      }
      result.push({ attempt, permissionWindow });
    }
    await checkProcesses(r);
    const fresh = await directInventory(r, head);
    for (const attempt of chain) {
      if (!attempt.attachment) continue;
      const workerId = attempt.attachment.workerId;
      const worker = fresh.get(workerId);
      try {
        if (worker) {
          await checkListedWorker(r, attempt, worker);
          await checkTerminals(workerId);
        } else {
          if (!await isDeletedWorker(attempt, workerId)) throw new Error("BB no longer proves worker deletion");
          await checkDeletedWorker(r, attempt, workerId, true);
        }
      } catch (error) {
        const detail = { call: attempt.call, worker: workerId };
        throw new Error("Cannot recheck Loop run " + attempt.id + " call " + attempt.call + " worker " + workerId + ": " + error,
          { cause: error instanceof Settling ? new Settling(error.message, detail) : error });
      }
    }
    return result;
  }

  async function close(owner: string, id: string, abandonAttempt?: string) {
    if (abandonAttempt !== undefined) return report(records.abandon(id, owner, abandonAttempt));
    let r = records.owner(owner, id);
    if (r.closed) return report(r);
    const selected = currentExecution(r)!;
    await execution.inspect(selected.id);
    r = records.owner(owner, r.id);
    if (r.closed) return report(r);
    if (r.intent) throw new Error("Inspect unresolved archive intent " + r.intent.id + " at " + r.workspace.planningRoot);
    const attempt = currentExecution(r)!;
    if (selected.id !== attempt.id || (id.startsWith("loop_") && id !== attempt.id)) throw new Error("Close requires the current Loop attempt.");
    await releaseProof(r);
    records.close(r, owner, { kind: "closed", reason: attempt.completion?.error,
      phase: attempt.phase, callId: attempt.call, child: attempt.attachment?.workerId ?? null });
    return report(records.get(r.id));
  }
  function reportedProcesses(r: Handoff): ProcessEntry[] {
    const seen = new Map<string, ProcessEntry>();
    for (const entry of [
      ...(r.clearance?.processes ?? []),
      ...r.writerEvidence.grants.flatMap(w => w.processes ?? []),
    ]) seen.set(entry.pid + "\0" + (entry.label ?? ""), entry);
    return [...seen.values()];
  }
  async function checkProcesses(r: Handoff) {
    if (r.intent && !r.nativePid)
      throw new Error("Native process identity missing for " + r.intent.destination);
    const reports: ProcessEntry[] = [
      ...reportedProcesses(r),
      ...(r.nativePid ? [{ pid: r.nativePid, label: "native OpenSpec Archive" }] : []),
    ];
    const pids = reports.map(entry => entry.pid);
    const label = (entry: ProcessEntry) => "pid:" + entry.pid + (entry.label ? " " + entry.label : "");
    const describe = (ids: number[]) => reports.flatMap((entry) => {
      if (!ids.includes(entry.pid)) return [];
      const text = label(entry);
      const writers = r.writerEvidence.grants.filter(writer =>
        (writer.processes ?? []).some(process => process.pid === entry.pid && (process.label ?? "") === (entry.label ?? "")));
      return writers.length ? writers.map(writer => text + " in run " + writer.run +
        " for call " + writer.call + " on worker " + writer.child) : [text];
    }).join(", ");
    if (pids.some((pid) => !Number.isSafeInteger(pid) || pid < 2))
      throw new Error("Unparseable process evidence on " + r.hostId + ": " +
        describe(pids.filter(pid => !Number.isSafeInteger(pid) || pid < 2)));
    const probes = reports.map(entry => entry.pid === r.nativePid && r.nativeProcess
      ? { pid: entry.pid, ...r.nativeProcess } : entry.pid);
    for (let offset = 0; offset < pids.length; offset += maxProcessProbe) {
      const batch = pids.slice(offset, offset + maxProcessProbe);
      let live: number[];
      try {
        live = await host.call("processes", probes.slice(offset, offset + maxProcessProbe), options(r));
      } catch (error) {
        throw new Error("Cannot verify processes " + batch.join(", ") + " on " + r.hostId + ": " + error +
          ". Reported by " + describe(batch));
      }
      if (live.length) throw new Error("Earlier process requires settlement on " + r.hostId + ": " + describe(live));
    }
    const firstReservation = (r.executions ?? []).reduce((since, attempt) => Math.min(since, attempt.reservedAt), r.reservedAt);
    await detachedScan(r.hostId, r.workspace, firstReservation);
  }
  // A process adopted by init after its parent exited keeps no PID record. The scan looks for one that
  // started after the reservation and works inside the checkout or the change directory.
  async function detachedScan(hostId: string, w: Handoff["workspace"], since: number) {
    let found: { pid: number; command: string; path: string }[];
    try {
      found = await host.call("detached", { roots: [...new Set([w.checkout, w.changeDir])], since }, { hostId });
    } catch (error) {
      throw new Error("Cannot scan for detached processes on " + hostId + ": " + error);
    }
    if (found.length)
      throw new Error("Detached process requires settlement on " + hostId + ": " +
        found.map(p => "pid:" + p.pid + " " + p.command + " in " + p.path).join(", "));
  }
  function scopeChange(r: Handoff, current: Evidence) {
    const baseline = r.revisionBaseline ?? r.reviewed;
    if (!r.started || !baseline || r.intent) return;
    // The exact opened Revise may edit the plan until its result, including partial work on interruption.
    // Its grant never covers canonical changes.
    const c = r.clearance;
    const editingPlan = c?.phase === "Revise" && c.opened && c.call !== r.latest?.call &&
      c.call === currentExecution(r)?.call && c.before.implementation === current.implementation;
    if (baseline.mainSpecs === current.mainSpecs && (baseline.meaning === current.meaning || editingPlan)) return;
    const completed = new Set([
      ...(r.applied?.completedTasks ?? []),
      ...(r.clearance?.before.completedTasks ?? []),
      ...(current.completedTasks ?? []),
    ]);
    return {
      kind: "scope" as const,
      planRevision: true,
      question: "How should the changed acceptance criteria be reconciled with the approved plan?",
      evidence:
        r.workspace.changeDir +
        ": reviewed meaning " +
        baseline.meaning +
        ", observed " +
        current.meaning +
        "; reviewed main specs " +
        baseline.mainSpecs +
        ", observed " +
        current.mainSpecs,
      consequence:
        "Revise and independently review the plan. Apply must revisit previously completed work against the cleared criteria, including " +
        ([...completed].join(" | ") || "all affected work in tasks.md"),
    };
  }
  function pendingDrift(r: Handoff) {
    return governing(r).find(d => d.origin === "drift" && !d.reserved);
  }
  function observeScope(r: Handoff, current: Evidence, { checkerRestart, applyResult }: {
    checkerRestart?: DecisionSource["checkerRestart"]; applyResult?: LiveDispatch;
  }) {
    // A reserved revision has its own trusted baseline. A new observation cannot replace its original authorization.
    const drift = pendingDrift(r);
    if (drift) {
      if (!applyResult && current.full !== drift.fingerprint)
        throw new ScopeDrift("Inputs changed since the observed drift decision " + drift.id);
      return r;
    }
    const changed = scopeChange(r, current);
    if (!changed) return r;
    const live = records.retainDrift(r, applyResult, v => {
      if (pendingDrift(v)) return false;
      openDecision(v, changed, "drift", { finding: changed, checkerRestart }, current.full);
      return true;
    });
    if (live) return live;
    throw new ScopeDrift("Owner decision required: " + changed.question + " " + changed.evidence);
  }

  async function continuationInputs(r: Handoff, checkerRestart?: DecisionSource["checkerRestart"]) {
    const current = await host.call("snapshot", r.workspace, options(r));
    observeScope(r, current, { checkerRestart });
    return current;
  }

  function requireCheckpoint(r: Handoff, phase: "Review" | "Apply" | "Verify", fingerprint?: string) {
    const reference = r.evidence?.[phase];
    const accepted = r.acceptances?.find(a => !a.superseded && a.phase === phase && a.attempt === reference?.attempt &&
      a.call === reference.call && acceptanceKey(a) === acceptanceKey(reference));
    const result = accepted && verdict.safeParse(accepted.result).data;
    if (!accepted || accepted.stop || accepted.blocker || accepted.fingerprint !== fingerprint ||
        result?.destination !== "next" || result.findings.length)
      throw new Error("Missing eligible " + phase + " checkpoint for decision continuation.");
    return accepted;
  }

  function requireContinuation(r: Handoff, entry: Submission["entry"], current: Evidence, rechecks: Rechecks) {
    if (entry === "review" || entry === "revise") return;
    if (pendingRevision(r) || rechecks.Review || !r.reviewed || current.meaning !== r.reviewed.meaning ||
        current.mainSpecs !== r.reviewed.mainSpecs) throw new Error("Fresh independent Review required.");
    requireCheckpoint(r, "Review", r.reviewed.full);
    if (entry === "apply") {
      const source = r.evidence?.Apply;
      if ((!r.started && current.full !== r.reviewed.full) || !source || source.full !== current.full)
        throw new Error("Inputs differ from the accounted Apply work.");
      return;
    }
    requireCheckpoint(r, "Apply", r.applied?.full);
    if (current.full !== r.applied?.full) throw new Error("Inputs differ from the accepted Apply checkpoint.");
    if (entry === "archive") {
      requireCheckpoint(r, "Verify", r.verified?.full);
      if (current.full !== r.verified?.full || rechecks.Verify || !r.checks)
        throw new Error("Fresh clean Verify required before Archive.");
    }
  }

  function escalationReturn(r: Handoff, e: PhaseExecution, scoped: DecisionResume, fingerprint: string, open: Rechecks) {
    // Compare the outstanding work by checker, never by wording, reply or new decision ID.
    const work = Object.keys(open).sort().join(",");
    const history = r.returns?.[e.phase] ?? [];
    const repeated = history.find(item => item.operation === scoped.operation && item.fingerprint === fingerprint && item.work === work);
    if (repeated || history.length >= autoRounds)
      throw new Error("Unresolved escalation " + (repeated ? "repeats" : "reached the return limit since") +
        " call " + (repeated ?? history[0]).call + ". Change approach within authority or stop.");
    return { call: e.call, operation: scoped.operation, fingerprint, work };
  }

  async function checkPlanningRoot(r: Handoff) {
    const current = await host.call(
      "preflight",
      {
        cwd: r.workspace.checkout,
        checkout: r.workspace.checkout,
        change: r.request.change,
        store: r.request.store,
      },
      options(r),
    );
    if (!sameWorkspace(current, r.workspace))
      throw new Error(
        "OpenSpec planning root changed from " + r.workspace.planningRoot + " to " + current.planningRoot,
      );
  }
  async function resumeIdentity(r: Handoff) {
    return host.call("identity", r.workspace, options(r));
  }
  async function strictVerifyCheckpoint(r: Handoff, chain: Awaited<ReturnType<typeof releaseProof>>,
    identity: Awaited<ReturnType<typeof resumeIdentity>>, rechecks: Rechecks, inspect = false) {
    const candidate = verifyRetryCheckpoint(r, chain);
    if (r.outcome || r.inspection || pendingRevision(r) || !identity || identity !== r.admitted.identity)
      throw new Error("Verify-only resume requires the pinned change directory and a reviewed plan.");
    if (rechecks.Review)
      throw new Error("Verify-only resume requires an independently cleared Review.");
    await checkPlanningRoot(r);
    const inputs = inspect ? await host.call("snapshot", r.workspace, options(r)) : await continuationInputs(r);
    verifyRetryInputs(r, inputs, candidate.fingerprint);
    return candidate;
  }
  function failedVerify(r: Handoff, attempt: PhaseExecution) {
    return attempt.phase === "Verify" && attempt.completion?.kind === "failed" && r.latest?.phase === "Apply" && !r.verified;
  }
  function decisionBinding(r: Handoff, fingerprint: string) {
    const source = decisionProof(r, fingerprint);
    const e = currentExecution(r)!;
    return evidenceDigest({ source, fingerprint, run: e.id, call: e.call, predecessor: e.predecessor,
      phase: e.phase, entry: r.args.entry, revision: r.args.revisionId, baseline: r.revisionBaseline, rechecks: r.args.rechecks, reviewed: r.reviewed,
      applied: r.applied, verified: r.verified, assessed: r.assessed, skills: r.skills, models: r.args.phaseModels });
  }
  function checkBoundDecisions(r: Handoff, current: Evidence) {
    const pending = governing(r);
    const e = currentExecution(r)!;
    if (!pending.length || pending.some(d => !d.reserved || !d.operation) ||
        r.submission?.reason !== "resume" || r.submission.resumeForm !== "decision" ||
        current.full !== r.submission.resumeFingerprint ||
        !isDeepStrictEqual(r.args.answers, r.answers) || !isDeepStrictEqual(e.answers, r.answers) ||
        r.args.binding !== decisionBinding(r, current.full))
      throw new Error("Decision inputs, sources or answers changed since reservation.");
    requireContinuation(r, r.args.entry, current, r.args.rechecks ?? {});
  }
  async function checkDecisionPermissions(r: Handoff, chain: SettledAttempt[]) {
    for (const { attempt, permissionWindow } of chain) {
      if (!governing(r).some(d => d.run === attempt.id)) continue;
      if (!permissionWindow || attempt.dispatchObservation?.kind === "conflict")
        throw new Error("Missing or conflicting decision dispatch evidence for call " + attempt.call);
      const permission = permissionWindow.permission ?? await nativePermission(permissionWindow, attempt.attachment!.workerId);
      if (permission) {
        await reportAdvancePermission(r, attempt, permission);
        throw new Error(permission.evidence);
      }
      const denied = savedDenial(r, attempt);
      if (denied) throw new Error(denied.evidence);
    }
  }
  async function resume(owner: string, id: string, verifyOnly = false, scoped?: DecisionResume,
    advancing?: { runId: string; entry: Submission["entry"]; acceptance: Acceptance; early?: (id: string) => void }) {
    const nextPhase = advancing?.entry;
    const by = advancing?.early ? "delegated" : "parent";
    let r = records.owner(owner, id);
    let e = currentExecution(r);
    if (advancing) {
      const refusal = mayAdvance(r, advancing.runId, by, "resume", advanceForms.resume, advancing.acceptance);
      if (refusal?.form === "status") return (await status(owner, id))!;
      if (refusal?.form === "quarantined") throw new Error("The Loop attempt is quarantined." + heldClaims(r));
      if (refusal) return report(r);
    }
    if (scoped && (scoped.attempt !== e?.attempt || id !== e.id || verifyOnly || r.closed || r.intent))
      throw new Error("Decision resume requires the exact current run and attempt before Archive intent.");
    if (id.startsWith("loop_") && id !== e?.id) return report(r);
    if (r.closed && !verifyOnly) return report(r);
    if (!e || r.closed || r.intent) {
      if (verifyOnly) throw new Error("Verify-only resume requires an open handoff without an archive intent.");
      return (await status(owner, id))!;
    }
    if (!e.completion && !e.dispatchedAt)
      return (await completeUnbound(r, verifyOnly, id, scoped)) ?? report(records.get(r.id));
    if (!e.completion) {
      await execution.inspect(e.id);
      r = records.owner(owner, id);
      if (currentExecution(r)?.id !== e.id || r.closed || r.intent) return report(r);
      e = currentExecution(r)!;
      if (!e.completion) {
        if (e.attachment) throw new Error("The Loop worker is still running or its settlement is unavailable." + heldClaims(r));
        return report(r);
      }
    }
    if (r.quarantine && (!r.quarantine.restored || scoped))
      throw new Error("The Loop attempt is quarantined." + heldClaims(r));
    await host.call("openspec", {}, options(r));
    await qualifySubmission(r);
    const chain = await releaseProof(r, e.id, advancing?.early ? "delegated" : undefined).catch(error => {
      throw new Error("Cannot resume handoff " + r.id + ": " + error +
        (e.completion?.providerCause ? "\nProvider cause: " + e.completion.providerCause : "") + heldClaims(r), { cause: error });
    });
    const denied = advancing && reportSettledDenial(r, chain[0]);
    if (denied) return denied;
    const identity = await resumeIdentity(r);
    const accepted = currentAcceptance(r, e.id);
    if (!advancing && !governing(r).some(d => d.origin !== "drift") &&
        asVerdict(accepted?.result)?.destination === "escalate" && accepted?.blocker?.kind !== "permission")
      throw new Error("Open a decision against the unresolved escalation before resume.");
    if (verifyOnly && governing(r).length) throw new Error("Verify-only cannot consume a decision.");
    const restart = accepted?.blocker?.kind === "checker-progress" && (e.phase === "Review" || e.phase === "Verify")
      ? e.phase : undefined;
    // A drift hold can defer the exact ordinary restart until its required human decision is consumed.
    if (restart && (id !== e.id || verifyOnly || advancing || (scoped && !governing(r).some(d =>
      d.origin === "drift" && d.run === e.id && d.call === e.call && r.decisionSources?.[d.id]?.checkerRestart === restart))))
      throw new Error("Restart checker progress only by ordinary owner resume of the exact stopped run.");
    const rechecks = outstandingRechecks(r);
    let checkpoint: VerifyCheckpoint | undefined;
    const failedLiveVerify = failedVerify(r, e);
    if (verifyOnly || (!scoped && nextPhase === undefined && failedLiveVerify)) {
      try {
        checkpoint = await strictVerifyCheckpoint(r, chain, identity, rechecks);
      } catch (error) {
        if (verifyOnly || error instanceof ScopeDrift || error instanceof EvidenceConflict) throw error;
      }
    }
    const revision = pendingRevision(r);
    const resumeInputs = !checkpoint && !advancing ? await continuationInputs(r, scoped ? undefined : restart) : undefined;
    const answers = ownerAnswers(r);
    // The bound run's last call ended without an accepted result: its partial work stays untrusted until a writer clears it.
    const lastCall = e.attachment && { id: e.call, phase: e.phase, childThreadId: e.attachment.workerId };
    const open = r.interrupted;
    const fresh = !!lastCall && lastCall.id !== r.latest?.call && lastCall.id !== open?.call &&
      (lastCall.phase === "Revise" || lastCall.phase === "Apply" ||
        (lastCall.phase === "Review" && open?.phase !== "Revise" && open?.phase !== "Apply"));
    let interrupted: Interrupted | undefined = open;
    let hold: Pick<OwnerDecision, "question" | "evidence"> | undefined;
    const grant = lastCall && r.writerEvidence.grants.find(w => w.run === e.id &&
      w.call === lastCall.id && w.child === lastCall.childThreadId);
    const interruptedAttempt = open?.hold ? chain.find(({ attempt }) => attempt.call === open.call)?.attempt : e;
    const prior = interruptedAttempt?.phase === "Revise" && !(open?.hold ? open.grant : grant)
      ? chain.find(({ attempt }) => attempt.id === interruptedAttempt.predecessor) : undefined;
    const predecessor = prior && currentAcceptance(r, prior.attempt.id);
    const reviewIterate = predecessor?.phase === "Review" && asVerdict(predecessor.result)?.destination === "iterate";
    const checkpointFingerprint = reviewIterate && !predecessor.stop &&
        permitsCheckerFinding(predecessor.blocker) && !prior?.permissionWindow?.permission
      ? predecessor.fingerprint : undefined;
    const checkedInputs = resumeInputs && resumeInputs.full === checkpointFingerprint ? resumeInputs : undefined;
    if (open?.hold) {
      const restore = reviewIterate ? checkpointFingerprint : (open.before ?? open.trusted)?.full;
      if (!resumeInputs || (resumeInputs.full !== restore &&
          resumeInputs.full !== r.decisionSources?.[open.hold.id]?.adoption?.fingerprint))
        throw new Error("Adopt the exact inspected fingerprint for decision " + open.hold.id + " or restore the trusted inputs.");
    } else if (fresh && lastCall) {
      const phase = lastCall.phase as Interrupted["phase"];
      const own = r.clearance?.call === lastCall.id ? (r.clearance.original ?? r.clearance.before) : undefined;
      const revise = phase === "Revise";
      const trusted = open?.trusted ?? own ?? checkedInputs ?? r.revisionBaseline ?? r.applied ?? r.reviewed;
      // Keep the first trusted inputs for Review. A later Revise must account for its own grant.
      const before = !revise ? undefined : reviewIterate ? checkedInputs :
        own ?? (open?.phase === "Revise" ? r.revisionBaseline : undefined);
      interrupted = { phase, call: lastCall.id,
        ...(lastCall.childThreadId && { worker: lastCall.childThreadId }),
        ...(grant && { grant }),
        ...(trusted && { trusted }), ...(before && { before }) };
      if (revise && reviewIterate && !checkedInputs)
        hold = { question: "Should the change continue from the inspected inputs?",
          evidence: "The inputs differ from the accepted Review before the interrupted Revise received a grant." };
      else if (!trusted && phase !== "Review")
        hold = { question: "Should the change continue from the inspected inputs?",
          evidence: "The interrupted writer failed before clearance and the prior inputs cannot be proved." };
      else if (revise && trusted) {
        const base = before ?? (open?.phase === "Apply" ? undefined : trusted);
        const live = base && (resumeInputs ?? await continuationInputs(r));
        if (!base)
          hold = { question: "Should the change continue from the inspected inputs?",
            evidence: "The Revise failed before clearance while an Apply interruption was open." };
        else if (!sameImplementationAndSpecs(base, live!))
          hold = { question: "The interrupted Revise left edits outside the planning artifacts. Should the change continue with them?",
            evidence: "Implementation or canonical specs differ from before the interrupted Revise." };
      }
    }
    if (hold && interrupted) {
      const decision = { id: randomUUID(), ...hold, planRevision: false,
        consequence: "Explicit adoption sets the baseline for these exact inputs. Fresh independent Review and Verify stay mandatory." };
      records.update(r, v => {
        v.interrupted = { ...interrupted!, hold: decision };
      });
      throw new Error("Inspect pending baseline decision " + decision.id + " with exact owner status. " + hold.evidence);
    }
    matchDecisionResume(r, id, scoped);
    const pending = governing(r);
    const recovering = !!scoped && pending.some(d => d.reserved);
    if (recovering) checkBoundDecisions(r, resumeInputs!);
    if (scoped && !recovering && (!e.attachment || e.id !== r.boundRunId || !accepted && pending.some(d => d.origin !== "drift")))
      throw new Error("Missing exact bound decision source.");
    if (scoped && (!identity || identity !== r.admitted.identity))
      throw new Error("The decision workspace is missing or changed.");
    let entry = nextPhase;
    if (scoped) entry = !recovering && scoped.operation === "revise" ? "revise" : r.args.entry;
    else if (checkpoint) entry = "verify";
    else if (!entry && identity && identity === r.admitted.identity)
      entry = revision && r.revisedDecision !== revision.id ? "revise" : "review";
    if (!entry) throw new Error("Cannot resume handoff " + r.id + ": The pinned change directory is missing or changed. " +
      "Close it with bb openspec-loop close " + r.id + " and start again once the change exists.");
    const returning = scoped && !recovering ? escalationReturn(r, e, scoped, resumeInputs!.full, rechecks) : undefined;
    let reassessed: Handoff["assessed"];
    if (scoped) {
      requireContinuation(r, entry, resumeInputs!, rechecks);
      if (entry === "archive")
        reassessed = await host.call("prepare", { workspace: r.workspace, change: r.request.change,
          id: randomUUID(), checks: r.checks!, verified: r.verified! }, options(r));
    }
    const applicable = entry === "verify" ? phases.slice(2) : phases;
    const phaseModels = await resolveWorkerPreferences(bb.sdk, owner, r.projectId, r.environmentId,
      applicable, r.args.phaseModels, "frozen");
    const skills = await selections(r.projectId, r.environmentId, r.hostId, r.workspace.checkout, phaseModels,
      applicable, r);
    let next: Handoff;
    if (advancing) {
      // The update below also compares this row transactionally, including changes during qualification.
      const accepted = advancing.acceptance;
      if (advancing.early) await checkDelegation(r, e, phaseByEntry[entry]);
      const call = chain[0].permissionWindow;
      if (call?.id !== accepted.call) throw new Error("Saved phase acceptance conflicts with the completed Loop attempt.");
      if ((await continuationInputs(r)).full !== accepted.fingerprint)
        throw new Error("Inputs changed after the accepted phase. Use ordinary resume for a fresh independent check.");
      const permission = await nativePermission(call, accepted.child);
      if (permission) return reportAdvancePermission(r, chain[0].attempt, permission);
    }
    if (scoped) {
      await checkPlanningRoot(r);
      const gate = await launchGate(r);
      if (gate) throw new Error(gate);
      if (await resumeIdentity(r) !== r.admitted.identity) throw new Error("The decision workspace changed.");
      const fresh = await releaseProof(r);
      await checkDecisionPermissions(r, fresh);
      const current = await continuationInputs(r);
      if (current.full !== resumeInputs?.full)
        throw new EvidenceConflict("Decision inputs changed before reservation.");
      decisionProof(r, current.full);
    }
    if (open?.hold && (await continuationInputs(r)).full !== resumeInputs?.full)
      throw new EvidenceConflict("Interrupted inputs changed before resume. Inspect the current fingerprint first.");
    const attempt = randomUUID(), completedRun = e.id;
    try {
      const reserve = (v: Handoff) => {
        // The quarantine leaves only in the transaction that reserves the new attempt.
        if (v.quarantine) {
          if (!v.quarantine.restored || scoped) throw new Error("The Loop attempt is quarantined.");
          const held = records.held(owner);
          if (held.preparations.length || held.handoffs.some(other => other.id !== v.id))
            throw new Error("Close the owner's other handoff or preparation before resuming the quarantine.");
          delete v.quarantine;
        }
        v.reservedAt = Date.now();
        v.predecessor = completedRun;
        delete v.boundRunId;
        clearBeginRefusal(v);
        delete v.clearance;
        delete v.ownerStopped;
        v.skills = skills;
        v.interrupted = interrupted;
        if (!interrupted) delete v.interrupted;
        v.args = {
          ...v.args,
          skills,
          phaseModels,
          attempt,
          entry,
          prior: v.latest?.result,
          decision: answers.at(-1),
          answers,
          revisionId: scoped?.operation === "revise" && !recovering ? pending.at(-1)!.id : revision?.id,
          binding: undefined,
          rechecks,
          interrupted,
          evidence: v.evidence,
          verifyCheckpoint: checkpoint,
        };
        if (restart) delete v.progress?.[restart];
        if (returning) ((v.returns ??= {})[e.phase] ??= []).push(returning);
        if (entry === "revise") {
          v.revisionBaseline = resumeInputs ?? v.revisionBaseline ?? v.reviewed;
          delete v.reviewed;
        }
        if (entry !== "verify" && entry !== "archive") delete v.applied;
        if (entry === "archive") {
          if (reassessed) v.assessed = reassessed;
        } else {
          delete v.verified;
          delete v.assessed;
          delete v.checks;
        }
        reserveAttempt(v, phaseByEntry[entry], advancing ? { reason: "advance", ...(advancing.early && { delegated: true }) } : {
          reason: "resume", resumeForm: scoped ? "decision" : verifyOnly ? "verify-only" : "ordinary",
          ...(resumeInputs && { resumeFingerprint: resumeInputs.full }),
        });
        if (scoped) {
          const successor = currentExecution(v)!;
          for (const d of governing(v)) {
            d.operation = scoped.operation;
            d.reserved ??= { run: successor.id, attempt, call: successor.call, at: successor.reservedAt };
          }
          v.args.binding = decisionBinding(v, resumeInputs!.full);
        }
        return v;
      };
      next = advancing ? records.reserveAdvance(r, completedRun, by, advancing.acceptance, reserve) : records.update(r, reserve);
    } catch (error) {
      // Another trigger already reserved this transition's successor: report it, never reserve a second.
      const latest = records.get(r.id);
      if (error instanceof EvidenceConflict && (currentExecution(latest)?.id !== completedRun || latest.closed || latest.ownerStopped)) return report(latest);
      throw error;
    }
    return launch(next, false, undefined, advancing?.early);
  }
  function advance(owner: string, runId: string) {
    return progress(runId, { owner });
  }
  async function progress(runId: string, source: { owner: string } | { early: (id: string) => void }) {
    const exact = records.execution(runId);
    if (!exact) throw new Error("Unknown Loop completion " + runId);
    const owner = exact.handoff.owner;
    if ("owner" in source && source.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
    const by = "owner" in source ? "parent" : "delegated";
    if (mayAdvance(exact.handoff, runId, by, "lookup", advanceForms.lookup)) return report(exact.handoff);
    if ("owner" in source) await execution.inspect(runId);
    const r = records.owner(owner, runId);
    const refusal = mayAdvance(r, runId, by, "progress", advanceForms.progress[by]);
    if (refusal?.form === "reconcile") return reconcileIntent(r);
    if (refusal?.form === "settle") return report(r, undefined, true);
    if (refusal) return report(r);
    const next = successor(r, runId);
    if (next.refusal === "unaccepted")
      return { ...await report(r, undefined, true), submissionDiagnostic: "No saved phase outcome for Loop run " + runId + "." };
    if (next.refusal) return report(r, undefined, true);
    const { acceptance, target } = next;
    let settled: SettledAttempt;
    try { [settled] = await releaseProof(r); } catch (error) { return report(records.get(r.id), error); }
    const denied = reportSettledDenial(r, settled);
    if (denied) return denied;
    return resume(owner, r.id, false, undefined, { runId, entry: target.toLowerCase() as Submission["entry"], acceptance,
      ...("early" in source && { early: source.early }) });
  }

  async function live(r: Handoff, thread: string, input: Input, bound: { call?: string } = {}) {
    const refusal = mayClear(r, "live", liveForms, { input, worker: thread, clearing: input.action === "begin" && !r.clearance });
    if (refusal?.form === "quarantined") throw new Error("Clearance refused. The Loop attempt is quarantined.");
    if (refusal?.form === "unbound") throw new Error("Wait read-only for a current, bound Loop submission.");
    if (refusal?.form === "phase") throw new Error("Phase differs from the current Loop assignment.");
    const attempt = currentExecution(r)!;
    if (attempt.attachment?.workerId === thread) bound.call = attempt.call;
    if (refusal?.form === "detached") throw new Error("Wait read-only for a current, verified Loop attachment.");
    if (refusal?.form === "delegation") throw new EvidenceConflict("No current delegation from " + attempt.predecessor);
    if (refusal) throw new Error("Missing current delegation for " + attempt.predecessor);
    const proof = await execution.live(r, attempt, thread);
    const { startedAt, turnId } = proof.target.identity;
    return { attempt, call: { id: attempt.call, startedAt, turnId }, proof };
  }
  function clearanceEvidence(r: Handoff, current: Evidence, open?: Rechecks) {
    const latest = Object.entries(r.evidence ?? {});
    const recent = open ? (r.acceptances ?? []).slice(-acceptanceWindow) : [];
    // Keep every referenced result even if it has aged out of the recent history.
    const entries = new Map<string, Acceptance>();
    for (const [phase, entry] of latest) {
      const key = acceptanceKey(entry);
      const accepted = r.acceptances?.find(a => acceptanceKey(a) === key && !a.superseded &&
        a.phase === phase && a.attempt === entry.attempt && a.call === entry.call);
      if (!accepted) throw new Error("Missing acceptance " + key + " for " + phase + " evidence.");
      entries.set(key, accepted);
    }
    const rechecks: Partial<Record<keyof Rechecks, { verdict: string; previous?: string[]; repairs: string[] }>> = {};
    for (const checker of ["Review", "Verify"] as const) {
      const recheck = open?.[checker];
      if (!recheck) continue;
      for (const item of [recheck.verdict, ...recheck.previous ?? [], ...recheck.repairs]) {
        const key = acceptanceKey(item);
        if (!r.acceptances?.some(a => !a.superseded && acceptanceKey(a) === key && isDeepStrictEqual(a, item)))
          throw new Error("Missing exact recheck acceptance " + key);
        entries.set(key, item);
      }
      rechecks[checker] = { verdict: acceptanceKey(recheck.verdict),
        ...(recheck.previous && { previous: recheck.previous.map(acceptanceKey) }), repairs: recheck.repairs.map(acceptanceKey) };
    }
    for (const entry of recent) {
      // Move recent entries to the end in acceptance order.
      entries.delete(acceptanceKey(entry));
      entries.set(acceptanceKey(entry), entry);
    }
    function includeDecisionAcceptances(id: string, source: DecisionSource) {
      for (const key of decisionAcceptances(source)) {
        if (!key) continue;
        const entry = r.acceptances?.find(entry => acceptanceKey(entry) === key);
        if (!entry) throw new Error("Missing acceptance " + key + " for decision " + id);
        entries.set(key, entry);
      }
    }
    if (r.decisions?.length) {
      decisionProof(r, current.full);
      if (!isDeepStrictEqual(r.args.answers, r.answers) || !isDeepStrictEqual(currentExecution(r)?.answers, r.answers))
        throw new Error("Decision answers changed before clearance.");
    }
    const answers = (r.args.answers ?? []).map(answer => {
      const source = r.decisionSources?.[answer.id];
      if (!source) throw new Error("Missing source for decision " + answer.id);
      includeDecisionAcceptances(answer.id, source);
      const record = r.decisions?.find(d => d.id === answer.id);
      if (!record?.operation) throw new Error("Missing operation for decision " + answer.id);
      const { id, kind, planRevision, source: authority, answeredAt } = answer;
      return { id, answer: answer.answer, kind, planRevision, source: authority, answeredAt,
        ...(answer.interpretation && { interpretation: answer.interpretation }),
        ...(answer.receipt && { receipt: answer.receipt }),
        ...(record.presentations && { responses: decisionResponses(record) }),
        ...(record.origin !== "worker" && !source.finding && {
          question: record.question, evidence: record.evidence, consequence: record.consequence }),
        ...source, operation: record.operation, required: record.required,
        run: record.run, attempt: record.attempt, call: record.call, origin: record.origin };
    });
    for (const { revision: link } of entries.values()) {
      if (link?.firstBlock && !entries.has(link.firstBlock))
        includeDecisionAcceptances(link.id, { firstBlock: link.firstBlock });
    }
    return {
      accepted: Array.from(entries, ([key, { phase, run, attempt, call, child, acceptanceId, superseded, fingerprint, meaning,
        result, requested, blocker, revision: link, pendingDecisionId }]) => {
        let context: typeof blocker | { kind: string; [key: string]: unknown } = blocker;
        if (link?.source === "requested" && requested?.kind)
          context = { ...blocker, kind: requested.kind, fromRequest: key, ...(link.firstBlock && { firstBlock: link.firstBlock }) };
        else if (link?.source === "review" && blocker?.kind === "decision")
          context = { kind: "decision", decisionId: link.id, fromReview: key };
        else if (link?.source === "blocker" && link.firstBlock && blocker)
          context = { ...blocker, firstBlock: link.firstBlock };
        else if (link && !link.source)
          context = { kind: "revision", revisionId: link.id };
        else if (pendingDecisionId)
          context = { ...blocker, kind: "decision", decisionId: pendingDecisionId };
        return { phase, run, attempt, call, child, ...(acceptanceId && { acceptanceId }), ...(superseded && { superseded }),
          fingerprint, result,
          match: { meaning: meaning !== undefined && meaning === current.meaning, full: fingerprint === current.full },
          ...(requested && { requested }), ...(context && { blocker: context }) };
      }),
      evidence: Object.fromEntries(latest.map(([phase, entry]) => [phase, acceptanceKey(entry)] as const)),
      ...(open && { rechecks }), ...((open || answers.length) && { answers }),
    };
  }
  async function checkedSkill(r: Handoff, stage: SkillPhase, source: NonNullable<Selections[SkillPhase]>,
    opts: ReturnType<typeof options>) {
    const found = source.skillId
      ? await bb.sdk.skills.getContent({ projectId: r.projectId, environmentId: r.environmentId, skillId: source.skillId, path: "SKILL.md" })
        .then(({ content }) => ({ path: source.path, content, digest: createHash("sha256").update(content).digest("hex") }),
          (error: unknown) => { throw new Error(stage + " cannot read " + source.name + " at " + source.path + ": " + (error instanceof Error ? error.message : String(error))); })
      : await host.call("skillContent", { checkout: r.workspace.checkout, provider: r.args.phaseModels[stage].provider, name: source.name }, opts);
    if (!found) throw new Error(stage + " cannot read " + source.name + " at " + source.path + ": the installed skill is unavailable.");
    if (found.path !== source.path || found.digest !== source.digest)
      throw new Error(stage + " found " + source.name + " at " + source.path + " changed since admission.");
    return found.content;
  }
  // A refused begin is recorded as Loop saw it, so the error never depends on a worker copying it. Only the live worker
  // BB attributes to the current call can leave a record, one per call, and it confers nothing.
  async function phase(thread: string, input: Input, signal?: AbortSignal) {
    const bound: { call?: string } = {};
    try {
      let r = records.get(input.handoff);
      const attempt = currentExecution(r);
      if (attempt && input.action === "begin" && input.attempt === attempt.attempt && input.phase === attempt.phase)
        r = await execution.waitForAttachment(r, attempt, thread, signal);
      return await phaseStep(r, thread, input, bound);
    } catch (error) {
      if (input.action === "begin" && bound.call) {
        const known = records.get(input.handoff);
        if (!known.closed && known.args.attempt === input.attempt && (!known.beginRefusal || known.beginRefusal.call === bound.call))
          try {
            records.update(known, v => {
              v.beginRefusal = { attempt: input.attempt, phase: input.phase, call: bound.call!, worker: thread,
                error: error instanceof Error ? error.message : String(error), at: Date.now() };
            });
          } catch (conflict) {
            // Only a concurrent change to the handoff is expected; it wins and the original error still reaches the worker.
            if (!(conflict instanceof EvidenceConflict)) throw conflict;
          }
      }
      throw error;
    }
  }
  async function phaseStep(r: Handoff, thread: string, input: Input, bound: { call?: string }) {
    const { action, phase: stage } = input;
    const { attempt: direct, call, proof } = await live(r, thread, input, bound);
    const recheckDispatch = async () => {
      const final = await live(r, thread, input);
      if (!sameLiveDispatch(proof, final.proof))
        throw new Error("BB dispatch evidence changed during " + action + ".");
      return final;
    };
    const opts = options(r);
    const source = r.skills[stage as SkillPhase];
    if (stage in phaseSkills && !source) throw new Error("Missing installed skill selection for " + stage);
    const hold = r.interrupted?.hold;
    const baseline = action === "begin" && hold && r.args.interrupted?.hold?.id === hold.id &&
        r.submission?.reason === "resume" && r.submission.resumeFingerprint
      ? { decision: hold.id, fingerprint: r.submission.resumeFingerprint } : undefined;
    const blockedDecision = decisionBlockingAttempt(r, baseline?.decision);
    if (blockedDecision && action !== "result")
      throw new Error("Owner decision or independent plan review pending: " + blockedDecision.id + ". " + blockedDecision.evidence);
    if (!r.intent && action !== "result" && asVerdict(currentAcceptance(r, direct.id)?.result)?.destination === "escalate")
      throw new Error("An accepted escalation ends this call. Wait for the owning parent.");
    if (action === "begin") {
      await directInventory(r, direct, thread);
      const directVerify = !!r.args.verifyCheckpoint;
      const firstDirectVerify = stage === "Verify" && directVerify && initialVerifyGrant(r, call.id);
      const firstDecision = !r.clearance && r.submission?.reason === "resume" && r.submission.resumeForm === "decision";
      let decisionChain: SettledAttempt[] | undefined;
      let predecessor: Acceptance | undefined;
      let predecessorCall: PermissionWindow | undefined;
      if (firstDirectVerify) {
        if (!r.predecessor) throw new Error("Missing bound predecessor for Verify-only clearance.");
        const chain = await releaseProof(r, r.predecessor);
        const checkpoint = verifyRetryCheckpoint(r, chain);
        if (!isDeepStrictEqual(checkpoint, r.args.verifyCheckpoint))
          throw new Error("BB predecessor evidence differs from the reserved Verify checkpoint.");
        if (pendingRevision(r) || r.args.rechecks?.Review || !r.admitted.identity)
          throw new Error("Verify-only clearance requires the pinned change directory and an independently cleared Review.");
      } else if (!r.clearance && direct.predecessor) {
        const chain = await releaseProof(r, direct.predecessor, direct.trigger === "delegated" ? "delegated" : undefined);
        const [prior] = chain;
        if (firstDecision) decisionChain = chain;
        if (direct.trigger === "delegated") await checkDelegation(r, prior.attempt, stage);
        if (r.submission?.reason === "advance") {
          predecessor = currentAcceptance(r, direct.predecessor);
          predecessorCall = prior.permissionWindow;
          if (!predecessor || !predecessorCall || prior.attempt.attempt !== predecessor.attempt)
            throw new Error("Missing exact predecessor acceptance for " + stage + " clearance.");
        }
      } else {
        await checkProcesses(r);
      }
      const before = await continuationInputs(r);
      if (baseline && before.full !== baseline.fingerprint)
        throw new Error("The interrupted baseline changed after resume. Inspect the owner decision " + baseline.decision + ".");
      if (firstDecision) {
        const gate = await launchGate(r);
        if (gate) throw new Error(gate);
        if (!decisionChain) throw new Error("Missing decision predecessor.");
        checkBoundDecisions(r, before);
        await qualifySubmission(r);
        await host.call("openspec", {}, opts);
        await checkPlanningRoot(r);
      }
      if (firstDirectVerify) verifyRetryInputs(r, before, r.args.verifyCheckpoint?.fingerprint);
      if (
        stage === "Review" &&
        !r.latest &&
        (before.plan !== r.admitted.plan ||
          before.mainSpecs !== r.admitted.mainSpecs ||
          (await host.call("identity", r.workspace, opts)) !== r.admitted.identity)
      )
        throw new Error("Existing plan changed since admission.");
      const revision = pendingRevision(r);
      if (!r.intent) {
        const revisionAllowed = !!revision?.answer &&
          (stage === "Revise" || (stage === "Review" && r.revisedDecision === revision.id));
        if (revision && !revisionAllowed)
          throw new Error("Owner decision and independent plan review required: " + revision.id);
      }
      if (
        stage === "Verify" &&
        (!r.applied || before.meaning !== r.reviewed?.meaning || before.mainSpecs !== r.reviewed.mainSpecs)
      ) {
        throw new Error("Reviewed plan or main specs changed before Verify. Resume for independent Review.");
      }
      if (!r.intent && (await host.call("identity", r.workspace, opts)) !== r.admitted.identity)
        throw new Error("The pinned change directory changed at " + r.workspace.changeDir);
      if (stage === "Apply") {
        if (
          !r.reviewed ||
          (r.started
            ? before.meaning !== r.reviewed.meaning || before.mainSpecs !== r.reviewed.mainSpecs
            : before.full !== r.reviewed.full)
        )
          throw new Error("Reviewed inputs changed. Resume for independent Review.");
      }
      // An interrupted correction must still match the inputs qualified at resume before receiving a fresh grant.
      if (stage === "Revise" && r.interrupted?.phase === "Revise" && r.submission?.reason === "resume" &&
          !sameImplementationAndSpecs(r.revisionBaseline, before))
        throw new Error("The implementation or canonical specs changed after Revise recovery.");
      if (stage === "Archive" && !r.intent && (!r.assessed || before.full !== r.verified?.full))
        throw new Error("Fresh clean Verify is required.");
      // Only a new clearance for an advance inherits the predecessor's exact input fingerprint.
      if (predecessor && predecessor.fingerprint !== before.full)
        throw new Error("Inputs changed after the accepted phase. Use ordinary resume for a fresh independent check.");
      if (stage !== "Review" && stage !== "Verify" && !(stage === "Archive" && r.intent)) {
        await host.call("writable", { workspace: r.workspace }, opts);
      }
      if (
        r.clearance &&
        r.clearance.call !== call.id &&
        r.latest?.call !== r.clearance.call &&
        !(r.clearance.phase === stage && (stage === "Review" || stage === "Verify"))
      ) {
        throw new Error("Earlier worker has uncertain effects. Inspect the bound run before resuming.");
      }
      if (
        r.clearance?.call === call.id &&
        r.clearance.child !== thread &&
        !["Review", "Verify"].includes(stage)
      ) {
        throw new Error("The prior worker for this call may have edited the workspace.");
      }
      if (source) await checkPlanningRoot(r);
      const review =
        stage === "Review"
          ? await host.call(
              "review",
              { workspace: r.workspace, change: r.request.change, unstarted: !r.started, includeRequirements: true },
              opts,
            )
          : undefined;
      const approved = stage === "Review" && !r.latest && !r.approved
        ? await host.call("approvedPlan", r.workspace, opts) : undefined;
      const final = await recheckDispatch();
      await directInventory(r, direct, thread);
      if ((await continuationInputs(r)).full !== before.full)
        throw new Error("Inputs changed during " + stage + " clearance.");
      if (predecessorCall && predecessor) {
        const permission = await nativePermission(predecessorCall, predecessor.child);
        if (permission) throw new Error(permission.evidence);
      }
      if (decisionChain) {
        await checkDecisionPermissions(r, decisionChain);
        const permission = await nativePermission(final.call, thread);
        if (permission) throw new Error(permission.evidence);
      }
      const evidence = stage === "Archive" ? clearanceEvidence(r, before)
        : clearanceEvidence(r, before, outstandingRechecks(r));
      if (r.clearance?.call === call.id && r.clearance.child === thread) {
        records.currentPhase(r, final.proof);
        if (before.full !== r.clearance.before.full && !r.intent)
          throw new Error("Inputs changed after clearance. Inspect this call before retrying.");
      } else {
        records.grantClearance(r, final.proof, { attempt: input.attempt, phase: input.phase }, (v) => {
          if (firstDecision) {
            checkBoundDecisions(v, before);
            for (const d of governing(v)) d.delivered = { run: direct.id, attempt: direct.attempt, call: call.id, at: Date.now() };
          }
          const grants = v.writerEvidence.grants;
          if (!grants.some(w => w.run === v.boundRunId && w.call === call.id && w.child === thread))
            grants.push({ run: v.boundRunId!, attempt: v.args.attempt, call: call.id, child: thread, phase: stage });
          v.clearance = { child: thread, phase: stage, call: call.id, before };
          if (baseline) {
            const { hold: _resolved, ...interrupted } = v.interrupted!;
            v.interrupted = { ...interrupted, trusted: interrupted.trusted ?? before,
              ...(interrupted.phase === "Revise" && { before }) };
          }
          clearBeginRefusal(v);
          if (approved) v.approved ??= approved;
        });
      }
      const current = records.get(r.id);
      const needsPlan = stage === "Review" || stage === "Revise";
      const preparation = needsPlan ? records.preparation(r.id) : undefined;
      return {
        clearance: true,
        phase: stage,
        ...evidence,
        instruction: "The accepted list contains the original outcomes. The evidence map identifies the latest outcome per phase. Resolve outcome references to acceptanceId when present, otherwise to call." +
          (stage === "Archive" ? "" : " Rechecks identify outstanding checker findings and repairs. For decisions and revisions, fromRequest points to an accepted request, fromBlocker points to an observed blocker, and fromReview points to an accepted Review outcome. A linked answer can carry an independent BB error directly. A finding records drift observed outside an accepted outcome. Use the recorded owner answers in order."),
        ...(needsPlan && current.approved && { approved: current.approved }),
        ...(preparation?.promoted && { brief: preparation.brief }),
        skill: source,
        findings: review?.findings ?? [],
        ...(review && { requirements: review.requirements }),
        ...(current.interrupted && { interrupted: current.interrupted }),
        workspace: r.workspace,
        ...(stage === "Archive" && { nextAction: archiveNextAction(r) }),
      };
    }
    const c = r.clearance;
    if (!c || c.call !== call.id || c.child !== thread || c.phase !== stage)
      throw new Error("Begin this live call before continuing.");
    if (action === "opened") {
      if (!source) throw new Error("This phase has no selected skill.");
      const content = await checkedSkill(r, stage as SkillPhase, source, opts);
      if ((await continuationInputs(r)).full !== c.before.full)
        throw new Error("Inputs changed before phase work. Repeat the independent check.");
      await checkPlanningRoot(r);
      records.updatePhase(r, proof, (v) => {
        v.clearance!.opened = true;
        if (stage === "Apply") v.started = true;
      });
      return { accepted: true, skill: { path: source.path, content } };
    }
    if (source && !c.opened && !(action === "result" && input.result?.destination === "escalate"))
      throw new Error("Open the selected installed skill before phase work.");
    if (stage === "Archive" && action !== "result") {
      if (r.intent) throw new Error("An Archive intent is already recorded. End the turn.");
      if (!r.assessed || !r.verified) throw new Error("Missing verification evidence.");
      if (action === "archive-info")
        return {
          openspec: (await host.call("openspec", {}, opts)).path,
          workspace: r.workspace,
          change: r.request.change,
          destination: r.assessed.destination,
          timeZone: r.assessed.timeZone,
        };
      if (action === "authorize" && input.pid) {
        const generation = records.rootGeneration(r);
        let assessed = r.assessed;
        if (!(await host.call("gate", assessed, opts))) {
          const refreshed = await host.call("prepare", {
            workspace: r.workspace,
            change: r.request.change,
            id: randomUUID(),
            checks: assessed.checks,
            verified: r.verified,
          }, opts);
          if (!sameAssessment(assessed, refreshed))
            throw new Error("Archive assessment changed with the date. Fresh clean Verify is required.");
          if (!(await host.call("gate", refreshed, opts)))
            throw new Error("Archive gates changed before invocation.");
          assessed = refreshed;
        }
        const final = await recheckDispatch();
        const identity = await host.call("processIdentity", input.pid, opts);
        records.reserve(r, final.proof, assessed, input.pid, generation, identity);
        return { invocation: assessed.invocation };
      }
    }
    if (action !== "result" || !input.result) throw new Error("Unexpected phase operation.");
    const running = await listBackgroundTasks(thread).catch(() => []);
    if (running.length) {
      records.currentPhase(r, proof);
      return { accepted: false, correction: {
        action: "result" as const,
        tasks: running.map(({ itemId, description }) => ({ id: itemId, description })),
        instruction: "Your background tasks are still running, so no result was recorded. Wait for them to exit inside this call, or stop them, then submit action result again in this same worker and call. If you stopped a task you could not wait for, return escalate and name it.",
      } };
    }
    if (r.intent && input.decision) throw new Error("An Archive intent precludes another decision.");
    const result = input.result;
    checkVerdict(stage, result);
    if (input.decision && result.destination !== "escalate")
      throw new Error("Record a scope decision only with an escalate result.");
    if (input.processes?.length && result.destination !== "escalate")
      throw new Error("Record pending processes only with an escalate result.");
    const replay = currentAcceptance(r, direct.id);
    const matchesResult = (entry: Acceptance) => isDeepStrictEqual(entry.result, result) &&
      isDeepStrictEqual(entry.requested, input.decision);
    async function resultInputs() {
      if (stage !== "Apply") return continuationInputs(r);
      const current = await host.call("snapshot", r.workspace, opts);
      r = observeScope(r, current, { applyResult: proof });
      return current;
    }
    const after = await resultInputs();
    if (stage === "Verify" && !blockedDecision && !!r.args.verifyCheckpoint && initialVerifyGrant(r, call.id))
      verifyRetryInputs(r, after, r.args.verifyCheckpoint?.fingerprint);
    if ((stage === "Verify" || stage === "Review") && c.before.full !== after.full)
      throw new Error("The checked inputs changed during " + stage);
    let observation: Acceptance["blocker"];
    let reviewUnavailable = false;
    if (!replay && !blockedDecision && stage === "Review" && result.destination !== "escalate") {
      try {
        const { findings: issues } = await host.call(
          "review",
          { workspace: r.workspace, change: r.request.change, unstarted: !r.started },
          opts,
        );
        if (issues.length)
          observation = { kind: "native-review", evidence: issues.map(issue => issue.evidence).join("\n") };
      } catch (error) {
        reviewUnavailable = true;
        observation = { kind: "native-review", evidence: "Native Review reassessment failed. " + String(error) };
      }
    }
    const permission = await nativePermission(call, thread);
    if (permission) observation = permission;
    const drift = pendingDrift(r);
    let requestedDecision: Pick<OwnerDecision, "kind" | "question" | "evidence" | "consequence" | "planRevision"> | undefined;
    if (blockedDecision && blockedDecision.id !== drift?.id && !permission) {
      observation = { kind: blockedDecision.planRevision ? "revision" : "decision", evidence: blockedDecision.evidence };
    } else if (!permission) {
      if (drift) {
        observation = { kind: "revision", evidence: drift.evidence };
      }
      if (!replay && result.destination === "escalate" && input.decision) {
        if (input.decision.kind === "permission") {
          observation = { kind: "permission", evidence: input.decision.evidence };
        } else requestedDecision = input.decision;
      }
    }
    if (stage === "Revise" && !sameImplementationAndSpecs(c.before, after))
      throw new Error("Planning changed the implementation or canonical specs.");
    let assessed: Handoff["assessed"];
    if (!replay && stage === "Verify" && result.destination === "next" && !observation) {
      try {
        assessed = await host.call(
          "prepare",
          {
            workspace: r.workspace,
            change: r.request.change,
            id: randomUUID(),
            checks: result.checks,
            verified: after,
          },
          opts,
        );
      } catch (error) {
        observation = { kind: "native-archive",
          evidence: "Native closeout assessment at " + r.workspace.changeDir + " failed. " + String(error) };
      }
    }
    if ((await resultInputs()).full !== after.full)
      throw new Error("Inputs changed while recording phase evidence.");
    const final = await recheckDispatch();
    if (!permission?.denied) {
      const latePermission = await nativePermission(final.call, thread);
      if (latePermission) {
        observation = latePermission;
        requestedDecision = undefined;
        assessed = undefined;
      }
    }
    function recordProcesses(v: Handoff) {
      if (!input.processes?.length) return;
      const writer = v.writerEvidence.grants.find(w => w.run === direct.id && w.call === call.id && w.child === thread);
      if (!writer) throw new Error("Missing clearance witness for process report.");
      const entries = [...(writer.processes ?? []), ...(v.clearance?.processes ?? []), ...input.processes];
      writer.processes = [...new Map(entries.map(entry => [entry.pid + "\0" + (entry.label ?? ""), entry])).values()];
      v.clearance!.processes = writer.processes;
    }
    if (replay) {
      const repeated = matchesResult(replay);
      const audit = observation && (!repeated || !isDeepStrictEqual(observation, replay.blocker));
      if (!audit && !input.processes?.length) {
        records.currentPhase(r, final.proof);
        if (repeated) return { accepted: true };
        throw new Error("A result is already accepted for this Loop call.");
      }
      records.updatePhase(r, final.proof, v => {
        if (audit && !v.acceptances?.some(entry => entry.superseded && entry.run === direct.id &&
            entry.fingerprint === after.full && matchesResult(entry) && isDeepStrictEqual(entry.blocker, observation))) {
          (v.acceptances ??= []).push({ run: direct.id, attempt: direct.attempt, child: thread, call: call.id, phase: stage,
            fingerprint: after.full, meaning: after.meaning, result,
            acceptanceId: randomUUID(), superseded: true, blocker: observation,
            ...(input.decision && { requested: input.decision }) });
        }
        recordProcesses(v);
      });
      return repeated ? { accepted: true } : { accepted: false, blocked: true };
    }
    const checked = stage === "Review" || stage === "Verify" ? r.progress?.[stage] : undefined;
    const stalled = (stage === "Review" || stage === "Verify") && result.destination === "iterate" &&
      permitsCheckerFinding(observation) &&
      ((!!checked?.repaired && checked.fingerprint === after.full) || (checked?.rounds ?? 0) + 1 >= autoRounds);
    if (stalled) {
      const cause = checked?.repaired && checked.fingerprint === after.full
        ? "The checker reported findings again on unchanged inputs after repair."
        : "The checker reached the limit of " + autoRounds + " rounds.";
      observation = { kind: "checker-progress", evidence: observation ? cause + " " + observation.evidence : cause };
    }
    if (requestedDecision) observation ??= { kind: requestedDecision.planRevision ? "revision" : "decision",
      evidence: requestedDecision.evidence };
    const stopped = stalled || reviewUnavailable || result.destination === "escalate" ||
      (!!observation && (observation.kind !== "native-review" || result.destination === "next"));
    function saveResult(v: Handoff) {
      let revisionLink: Acceptance["revision"];
      if (requestedDecision) {
        const id = randomUUID();
        revisionLink = { id, source: "requested" };
      }
      if (drift && !requestedDecision && observation?.kind === "revision")
        revisionLink = { id: drift.id, source: "blocker" };
      const latest = {
        fingerprint: after.full,
        phase: stage,
        child: thread,
        call: call.id,
        attempt: r.args.attempt,
        result,
        at: Date.now(),
        ...(observation && { blocker: observation }),
        ...(stopped && { stop: true as const }),
      };
      v.latest = latest;
      const acceptance = {
        ...latest, run: v.boundRunId!, meaning: after.meaning,
        ...(input.decision && { requested: input.decision }),
        ...(revisionLink && { revision: revisionLink }),
        ...(observation?.kind === "decision" && { pendingDecisionId: revisionLink?.id ?? v.decision?.id }),
      };
      if (stage === "Review" || stage === "Verify") {
        if (result.destination === "next" && !observation) delete v.progress?.[stage];
        else if (result.destination === "iterate" && permitsCheckerFinding(observation))
          (v.progress ??= {})[stage] = { rounds: (checked?.rounds ?? 0) + 1, fingerprint: after.full, repaired: false };
      } else if (result.destination === "next" && !observation && v.progress) {
        const open = v.progress[stage === "Revise" ? "Review" : "Verify"];
        if (open && (stage === "Revise" || stage === "Apply")) open.repaired = true;
      }
      v.evidence = {
        ...v.evidence,
        [stage]: { attempt: r.args.attempt, call: call.id,
          result, meaning: after.meaning, full: after.full },
      };
      recordProcesses(v);
      if ((stage === "Apply" && result.destination === "next" && !observation) ||
          (stage === "Review" && result.destination !== "escalate" && !stopped && v.interrupted?.phase === "Review"))
        delete v.interrupted;
      if (result.destination === "next" && !observation) delete v.returns?.[stage];
      if (stage === "Revise" && observation?.kind !== "permission") v.revisionBaseline = after;
      if (stage === "Revise" && result.destination === "next" && !observation && v.args.revisionId)
        v.revisedDecision = v.args.revisionId;
      if (stage === "Review" && result.destination === "next" && !observation) {
        if (v.args.revisionId) v.reviewedDecision = v.args.revisionId;
        v.reviewed = after;
        delete v.revisionBaseline;
        delete v.applied;
      }
      if (stage === "Apply" && result.destination === "next" && !observation) v.applied = after;
      if (assessed) {
        v.verified = after;
        v.checks = result.checks;
        v.assessed = assessed;
      }
      (v.acceptances ??= []).push(acceptance);
      if (requestedDecision) openDecision(v, requestedDecision, "worker", { fromRequest: call.id }, undefined, revisionLink!.id);
    }
    try { records.updatePhase(r, final.proof, saveResult); } catch (error) {
      if (!(error instanceof EvidenceConflict) || input.processes?.length) throw error;
      const current = records.get(r.id);
      const winner = currentAcceptance(current, direct.id);
      if (!winner || !matchesPhaseDispatch(current, final.proof) ||
          !isDeepStrictEqual(current.clearance, c) || winner.fingerprint !== after.full || !matchesResult(winner) ||
          (observation && !isDeepStrictEqual(observation, winner.blocker))) throw error;
      // The exact duplicate can acknowledge the winner without replaying the transaction.
    }
    return { accepted: true };
  }
  return {
    start,
    observeWorkerPurge,
    execution: { delivery: execution.delivery, cancelExternal: execution.cancelExternal, settled: execution.settled, recover: execution.recover },
    prepare,
    preparationStatus,
    release(owner: string, id: string) {
      return preparationReport(records.releasePreparation(owner, id));
    },
    status,
    resume,
    advance,
    close,
    phase,
    closeout(threadId: string) {
      if (!threadId) throw new Error("A thread ID is required.");
      const held = records.held(threadId);
      return { rows: closeoutRows(held.handoffs, held.preparations) };
    },
    async stop(owner: string, id: string) {
      const r = records.stop(owner, id);
      const direct = currentExecution(r);
      if (direct) await execution.stop(r, direct);
      return report(records.get(r.id));
    },
    question(owner: string, run: string, attempt: string, request: z.infer<typeof decision> | { elevate: string }) {
      const r = records.owner(owner, run);
      const e = currentExecution(r);
      if (!e || r.closed || r.intent || r.outcome || r.quarantine || r.boundRunId !== run ||
          e.id !== run || e.attempt !== attempt || !e.completion || !["completed", "failed"].includes(e.completion.kind) ||
          e.cancellation || savedDenial(r, e))
        throw new Error("Question requires the exact current completed Loop call.");
      const accepted = currentAcceptance(r, run);
      if (!accepted || accepted.blocker?.kind === "permission" || accepted.requested?.kind === "permission")
        throw new Error("No eligible escalation or pre-intent blocker.");
      return records.update(r, v => {
        if ("elevate" in request) {
          const d = pendingDecision(v, { handoff: v.id, run, attempt, decision: request.elevate }, true);
          if (d.required !== "parent") throw new Error("Only an unanswered routine decision can be elevated.");
          d.required = "human";
          d.elevatedAt = Date.now();
          d.binding = decisionDigest(v, d);
          return { decision: d.id };
        }
        const item = decision.parse(request);
        const bare = asVerdict(accepted.result)?.destination === "escalate" && !accepted.requested;
        if (item.kind === "permission" || v.decisions?.some(d => d.call === e.call && d.origin !== "drift") ||
            !(bare || accepted.blocker?.kind === "native-archive" ||
              (accepted.stop && accepted.blocker?.kind === "native-review")))
          throw new Error("No eligible escalation or pre-intent blocker.");
        return { decision: openDecision(v, item, "parent", { fromBlocker: acceptanceKey(accepted) }) };
      });
    },
    ...decisionControls(bb, records, async (r, d, allowStopped) => {
      const e = currentExecution(r)!;
      const { permission, interrupted } = await decisionWorkerEvidence(bb.sdk, bb.pluginId, e);
      // A routine answer can be saved while BB waits. Resume still requires native clearance.
      if (permission && (permission.denied || d.required !== "parent")) {
        rememberDenial(e, permission);
        throw new Error(permission.evidence);
      }
      if (!allowStopped && interrupted) throw new Error("Stale owner decision.");
      const gate = await launchGate(r);
      if (gate) throw new Error(gate);
      if (d.origin === "drift") {
        // Observe the fingerprint at the snapshot, with matching BB context on both sides.
        if ((await host.call("snapshot", r.workspace, options(r))).full !== d.fingerprint)
          throw new Error("Inputs changed since the observed drift decision " + d.id);
        const after = await launchGate(r);
        if (after) throw new Error(after);
      }
    }),
    async adopt(owner: string, id: string, attempt: string, decisionId: string, fingerprint: string, explanation?: string) {
      const r = records.owner(owner, id);
      const interrupted = r.interrupted;
      if (r.closed || r.intent || r.args.attempt !== attempt || !interrupted?.hold || interrupted.hold.id !== decisionId)
        throw new Error("Stale interrupted-baseline decision.");
      await releaseProof(r);
      if ((await continuationInputs(r)).full !== fingerprint)
        throw new Error("Interrupted inputs changed since inspection. Inspect the current fingerprint first.");
      records.update(r, v => {
        (v.decisionSources ??= {})[decisionId] = {
          interruptedWriter: { phase: interrupted.phase, call: interrupted.call },
          adoption: { fingerprint, ...(explanation && { explanation }) },
        };
      });
      return { accepted: true };
    },
    async resolve(owner: string, id: string, intentId: string, observation: string) {
      const { id: handoff } = records.owner(owner, id);
      const resolved = await exclusiveSettlement(handoff, async () => {
        const r = records.owner(owner, id);
        if (r.closed && r.decision?.id === intentId && r.decision.answer === observation && r.inspection?.observation === observation)
          return report(r);
        if (r.closed || r.outcome || !r.intent || r.intent.id !== intentId || !observation || r.inspection?.observation !== observation)
          throw new Error("Inspect the exact open and unconfirmed intent and disk observation first.");
        await releaseProof(r);
        const current = await host.call("observe", { intent: r.intent }, options(r));
        if (!isDeepStrictEqual(current, r.inspection))
          throw new Error("Observed disk changed since inspection.");
        await releaseProof(r);
        if (await ownerState(r.owner) !== "live") throw new Error("The owning parent is no longer live; the holds stay.");
        records.resolve(r, intentId, observation);
      });
      return resolved ?? status(owner, id);
    },
  };
}
