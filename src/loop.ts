import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { hostContract, maxProcessProbe, sameAssessment, sameWorkspace, workspace, type Evidence } from "./host-contract.ts";
import {
  matches,
  openHandoffs,
  terminal,
  type Record as Handoff,
  type Answer,
  type DecisionSource,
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
  bind,
  reservation,
  reservationLease,
} from "./handoffs.ts";
import { phaseSkills, type Selections, type SkillPhase } from "./phase-skills.ts";
import { isUnknownRun, stockCli, type History } from "./stock.ts";
import { checkDispatches, checkRepairs, failedCallTurn, failureCause, recheckDeclines, Settling, settlingCause, workerEvents } from "./worker-settlement.ts";
import { workflowSource } from "./workflow.ts";
import { preferences, type PhasePreferences } from "./phase-preferences.ts";
import { phases } from "./phases.ts";
import { closeoutRows } from "./closeout.ts";
import { resolveWorkerPreferences } from "./worker-preferences.ts";

const prose = z.string().regex(/\S/);
const finding = z.object({ location: prose, evidence: prose, expected: prose });
export const destination = z.enum(["next", "iterate", "escalate"]);
export const verdict = z.strictObject({
  destination,
  reason: prose,
  findings: z.array(finding).default([]),
  checks: z.array(z.string()).default([]),
});
const decision = z.object({
  kind: z.enum(["routine", "scope", "permission"]),
  question: prose,
  evidence: prose,
  consequence: prose,
  planRevision: z.boolean(),
}).refine(value => !value.planRevision || value.kind === "scope", "A plan revision requires a scope decision.");
export const processEntry = z.strictObject({
  pid: z.number().int().min(2),
  label: z.string().optional(),
});
export const phaseInput = z.strictObject({
  action: z.enum(["begin", "opened", "result", "observe", "archive-info", "authorize"]),
  handoff: z.string(),
  attempt: z.string(),
  phase: z.enum(phases),
  result: verdict.optional(),
  processes: z.array(processEntry).optional(),
  decision: decision.optional(),
  pid: z.number().int().min(2).optional(),
});
type Input = z.infer<typeof phaseInput>;
type Verdict = z.infer<typeof verdict>;
type Destination = z.infer<typeof destination>;
type ProcessEntry = z.infer<typeof processEntry>;
type BackgroundActivity = { label: string; count: number; matches: (taskType: string) => boolean };
const isBackgroundAgentTaskType = (type: string) => type === "local_agent" || type === "local_subagent";
// Stock behavior Loop relies on for submission, worker inventory and resume rejection.
const minimumBbVersion = [0, 52, 0];
// A release version at or above the minimum. Prereleases and unreadable versions do not qualify.
export function supportedBbVersion(version: string | undefined) {
  const parts = /^(\d+)\.(\d+)\.(\d+)$/.exec(version?.trim() ?? "")?.slice(1).map(Number);
  if (!parts) return false;
  const diff = parts.map((part, index) => part - minimumBbVersion[index]).find(value => value !== 0) ?? 0;
  return diff >= 0;
}
const settlingWindow = 10 * 60_000;
type StockCall = History["calls"][number];
type VerdictLike = {
  destination?: unknown; findings?: unknown; checks?: unknown; reason?: unknown;
};
function asVerdict(value: unknown): VerdictLike | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as VerdictLike : undefined;
}
export const allowedDestinations: Record<Input["phase"], readonly Destination[]> = {
  Review: ["next", "iterate", "escalate"],
  Revise: ["next", "escalate"],
  Apply: ["next", "escalate"],
  Verify: ["next", "iterate", "escalate"],
  Archive: ["escalate"],
};
export function transition(phase: Input["phase"], to: Destination): Input["phase"] | "escalate" | "closeout" {
  if (to === "escalate") return "escalate";
  const table: Record<Input["phase"], Partial<Record<Destination, Input["phase"] | "closeout">>> = {
    Review: { next: "Apply", iterate: "Revise" },
    Revise: { next: "Review" },
    Apply: { next: "Verify" },
    Verify: { next: "Archive", iterate: "Apply" },
    Archive: { next: "closeout" },
  };
  const target = table[phase][to];
  if (!target) throw new Error("The " + phase + " phase does not allow destination " + to + ".");
  return target;
}
// The entry checkpoint binds until Loop grants the first clearance of this bound attempt, however many failed calls came before.
function initialVerifyGrant(r: Handoff, call: string) {
  const first = r.writerEvidence.grants.find(w => w.run === r.workflowId && w.attempt === r.args.attempt);
  return !first || first.call === call;
}
function archiveNextAction(r: Handoff) {
  if (r.intent) return { kind: "observe" as const, instruction: "Call openspec_loop_phase observe." };
  return {
    kind: "run-helper" as const,
    instruction: "Run the installed openspec-loop skill's archive.mjs in the foreground with handoff and attempt as its two arguments.",
    handoff: r.id,
    attempt: r.args.attempt,
  };
}
export function checkVerdict(phase: Input["phase"], result: Verdict) {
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
// Stock owns the call history. Fold the accepted prefix over the evidence
// carried into this attempt, including a Loop result whose stock response was lost.
function outstandingRechecks(r: Handoff, history: Pick<History, "calls">): Rechecks {
  const open = structuredClone(r.args.rechecks ?? {});
  const latest = r.latest;
  if (latest?.attempt !== r.args.attempt) return open;
  const last = history.calls.findIndex((call) => call.id === latest.call);
  if (last < 0) throw new Error("Stock history is missing the last accepted call " + latest.call);
  for (const call of history.calls.slice(0, last + 1)) {
    const stage = call.phase;
    if (stage !== "Review" && stage !== "Verify" && stage !== "Apply" && stage !== "Revise") continue;
    if (call.id !== latest.call && call.status !== "succeeded") continue;
    const accepted = r.acceptances?.find(a => a.call === call.id && a.phase === stage && !a.superseded &&
      a.run === r.workflowId && a.attempt === r.args.attempt);
    if (!accepted) continue;
    const result = asVerdict(accepted.result);
    if (stage === "Review" || stage === "Verify") {
      if (result?.destination === "next" && !accepted.blocker) delete open[stage];
      if (result?.destination === "iterate" && permitsCheckerFinding(accepted.blocker))
        open[stage] = { verdict: accepted, repairs: [] };
    } else if (result?.destination === "next" && !accepted.blocker) {
      open[stage === "Apply" ? "Verify" : "Review"]?.repairs.push(accepted);
    }
  }
  return open;
}

const awaitingOwner = (decision: Handoff["decision"]) => !!decision && !decision.answer;

function decisionBlockingAttempt(r: Handoff) {
  const decision = r.decision;
  if (decision && (!decision.answer ||
    !r.args.answers?.some(answer => answer.id === decision.id && answer.answer === decision.answer)))
    return decision;
}

function permitsCheckerFinding(blocker: Acceptance["blocker"]) {
  return !blocker || blocker.kind === "native-review" || blocker.kind === "checker-progress";
}

function ownerAnswers(r: Handoff): Answer[] {
  const answers = [...(r.answers ?? r.args.answers ?? [])];
  if (r.decision?.answer && !answers.some((a) => a.id === r.decision!.id))
    answers.push({ ...r.decision, answer: r.decision.answer });
  return answers;
}

function acceptanceKey(entry: Pick<Acceptance, "call" | "acceptanceId">) {
  return entry.acceptanceId ?? entry.call;
}

function decisionAcceptances(source: DecisionSource) {
  return [source.fromRequest, source.fromBlocker, source.fromReview, source.firstBlock, source.retryBlock];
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

function settledWorker(status: string, display: string | undefined, archivedAt: number | null | undefined,
  failed = false) {
  return (status === "idle" && display === "idle") || (failed && status === "error" && display === "error");
}

const activeWorker = (status: string, display: string | undefined) =>
  status === "running" || status === "active" || display === "running" || display === "active";

export function assertLive(record: Handoff, history: History, thread: string, phase: string) {
  const calls = history.calls.filter((c) => c.status === "running" && c.source === "live");
  if (
    record.workflowId !== history.run.id ||
    !matches(record, history.run) ||
    history.run.status !== "running" ||
    calls.length !== 1 ||
    calls[0].childThreadId !== thread ||
    calls[0].phase !== phase
  ) {
    throw new Error("No clearance. Caller must be the live child for this phase in the bound stock run.");
  }
  return calls[0];
}

const historicalArgs = z.object({
  handoff: z.string(),
  attempt: z.string().min(1),
  change: z.string(),
  workspace,
  entry: z.enum(["review", "revise", "apply", "verify", "archive"]),
  verifyCheckpoint: z.object({ fingerprint: z.string().min(1), historyDigest: z.string().min(1) }).optional(),
});
type SettlementArgs = z.infer<typeof historicalArgs>;

function evidenceDigest(value: unknown) {
  const json = JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
  return createHash("sha256").update(json).digest("hex");
}

function currentAcceptance(r: Handoff, runId: string) {
  const latest = r.latest;
  return latest && r.acceptances?.find(entry => !entry.superseded && entry.run === runId &&
    entry.attempt === latest.attempt && entry.phase === latest.phase && entry.call === latest.call &&
    entry.child === latest.child && acceptanceKey(entry) === acceptanceKey(latest));
}

function settledAcceptanceCall(history: History, accepted: Acceptance) {
  return history.calls.find(call => call.id === accepted.call && call.runId === accepted.run &&
    call.phase === accepted.phase && call.source === "live" && terminal(call.status) &&
    call.childThreadId === accepted.child);
}

function verifyRetryCheckpoint(r: Handoff, chain: { history: History; args: SettlementArgs }[]): VerifyCheckpoint {
  const latest = r.latest;
  if (latest?.phase !== "Apply")
    throw new Error("Verify-only resume requires an accepted Apply checkpoint and no later accepted outcome.");
  const appliedIndex = chain.findIndex(({ args }) => args.attempt === latest.attempt);
  if (appliedIndex < 0) throw new Error("The accepted Apply checkpoint is missing from stock history.");
  const appliedHistory = chain[appliedIndex].history;
  const accepted = currentAcceptance(r, appliedHistory.run.id);
  const result = accepted && verdict.safeParse(accepted.result).data;
  if (!accepted || accepted.stop || accepted.blocker || accepted.fingerprint !== r.applied?.full ||
      result?.destination !== "next")
    throw new Error("Verify-only resume requires the current accepted Apply checkpoint.");
  checkVerdict("Apply", result);
  if (settledAcceptanceCall(appliedHistory, accepted)?.status !== "succeeded")
    throw new Error("The prior stock Apply call differs from the accepted Apply checkpoint.");
  let historyDigest = evidenceDigest(accepted);
  for (let index = appliedIndex - 1; index >= 0; index--) {
    const { history, args } = chain[index];
    const submitted = history.run.args as Handoff["args"];
    if (!isDeepStrictEqual(submitted.answers ?? [], ownerAnswers(r)))
      throw new Error("Owner decisions changed. Use ordinary resume to deliver them.");
    const last = history.calls.at(-1);
    if (args.entry !== "verify" || history.run.status !== "failed" || history.run.phase !== "Verify" ||
        last?.phase !== "Verify" || last.status !== "failed" || last.source !== "live" ||
        !last.childThreadId || last.result != null)
      throw new Error("Verify-only resume requires a failed live Verify call.");
    if (args.verifyCheckpoint && args.verifyCheckpoint.fingerprint !== accepted.fingerprint)
      throw new Error("The stock Verify retry history does not match the accepted Apply checkpoint.");
    historyDigest = evidenceDigest([historyDigest, history]);
  }
  return { fingerprint: accepted.fingerprint, historyDigest };
}

function checkSettlementHistory(args: SettlementArgs, h: History, inventory: Map<string, string>,
  predecessor: History | undefined, writers: Writer[], bound?: Handoff) {
  const calls = new Map(h.calls.map(call => [call.id, call]));
  const latest = bound?.latest?.attempt === args.attempt ? bound?.latest : undefined;
  const witnesses = [...writers, bound?.clearance, latest];
  for (const witness of witnesses) {
    if (!witness) continue;
    const call = calls.get(witness.call);
    if (!call || call.phase !== witness.phase)
      throw new Error("Missing or conflicting stock evidence for recorded call " + witness.call);
    if (inventory.get(witness.child) !== witness.call)
      throw new Error("Missing or conflicting worker " + witness.child + " for recorded call " + witness.call);
  }
  const workerCounts = new Map<string, number>();
  for (const [threadId, callId] of inventory) {
    if (!calls.has(callId)) throw new Error("Missing call " + callId + " for worker " + threadId + " in run " + h.run.id);
    workerCounts.set(callId, (workerCounts.get(callId) ?? 0) + 1);
  }
  const firstPhase = { review: "Review", revise: "Revise", apply: "Apply", verify: "Verify", archive: "Archive" }[args.entry];
  if (!h.calls.length && (h.run.status === "succeeded" || (h.run.phase !== null && h.run.phase !== firstPhase)))
    throw new Error("Missing calls for run " + h.run.id + " in phase " + h.run.phase);
  if (!h.calls.length && !h.run.error?.trim()) {
    if (h.run.status === "failed") throw new Error("Missing failure evidence for run " + h.run.id);
    if (h.run.status === "cancelled") throw new Error("Missing cancellation reason for run " + h.run.id);
  }
  let firstLive: string | undefined;
  for (const [index, call] of h.calls.entries()) {
    if (!terminal(call.status)) throw new Error("Call " + call.id + " is " + call.status);
    const count = workerCounts.get(call.id) ?? 0;
    const replay = call.source === "cached" && call.status === "succeeded";
    if (replay && firstLive)
      throw new Error("Cached call " + call.id + " follows live call " + firstLive + " outside the replay prefix");
    if (replay && call.replayedFromCallId != null && calls.has(call.replayedFromCallId))
      throw new Error("Replay call " + call.id + " references current-run call " + call.replayedFromCallId);
    if (replay && h.run.replaySafetyVersion !== 1)
      throw new Error("Missing stock replay safety evidence for cached call " + call.id + " in run " + h.run.id);
    // Stock recovery marks an existing cached row same-run and keeps its original predecessor ID.
    if (replay && (call.replaySource === "resumed-run" || call.replaySource === "same-run") &&
        predecessor && call.replayedFromCallId &&
        call.providerRetryAttempts === 0 && !call.childThreadId && !count) {
      if (call.repairAttempts !== 0)
        throw new Error("Childless cached call " + call.id + " requires zero recorded repairAttempts");
      const { run } = predecessor;
      if (run.replaySafetyVersion !== 1)
        throw new Error("Conflicting predecessor run " + run.id + " for cached call " + call.id);
      const origin = predecessor.calls[index];
      if (origin?.id !== call.replayedFromCallId || origin.status !== "succeeded" || origin.phase !== call.phase ||
          !call.cacheKey || origin.cacheKey !== call.cacheKey || !isDeepStrictEqual(origin.result, call.result))
        throw new Error("Cached call " + call.id + " references " + call.replayedFromCallId +
          ", conflicting with predecessor " + run.id + " at index " + index + " (" + (origin?.id ?? "missing") + ")");
      continue;
    }
    if (replay && call.replaySource === "same-run" && call.childThreadId && call.replayedFromCallId !== null)
      throw new Error("Same-run replay call " + call.id + " lacks local execution provenance (predecessor " +
        (call.replayedFromCallId ?? "unknown") + ")");
    const live = call.source === "live" && call.replaySource == null && call.replayedFromCallId == null;
    if (live) firstLive ??= call.id;
    if ((!live && !(replay && call.replaySource === "same-run")) || !call.childThreadId ||
        inventory.get(call.childThreadId) !== call.id ||
        call.providerRetryAttempts === undefined || count < 1 + call.providerRetryAttempts)
      throw new Error(
        "Cannot account for every worker or retry of call " + call.id +
        " (source " + call.source + ", child " + (call.childThreadId ?? "missing") +
        ", retries " + (call.providerRetryAttempts ?? "unknown") + ", identified workers " + count + ").",
      );
  }
}

const acceptanceWindow = 24;
const acceptanceKeep = 48;
const autoRounds = 8;
export function loop(bb: BbPluginApi, stock = stockCli, choices = preferences(bb.storage.kv, bb.sdk)) {
  // A failed refresh must never fail the write that caused it.
  const records = openHandoffs(bb.storage.database(), owner => {
    try { void Promise.resolve(bb.rpc.experimental_invalidate(["loop-closeout:" + owner])).catch(() => {}); } catch { /* ignored */ }
  });
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const options = (r: Handoff) => ({ hostId: r.hostId });
  const stockFor = (r: Handoff) => stock(bb.server.loopbackBaseUrl, r.projectId, r.owner);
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
    return observation + "; minimum supported stock BB version " + minimumBbVersion.join(".") + ".";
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
  // Reserve has already happened. Only the transaction that moves the exact reserved record to dispatching may send.
  async function launch(r: Handoff, expired = false) {
    const saved = records.get(r.id);
    if (saved.ownerStopped || saved.closed) return report(saved);
    const client = stockFor(r);
    // Every trigger passes this gate immediately before the dispatch transaction, so a refusal sends nothing.
    if (r.submission) {
      const why = await launchGate(r);
      if (why) {
        const kept = records.submission(r, v => { v.submissionDiagnostic = why; }, true);
        return { ...await report(kept), submissionDiagnostic: why };
      }
    }
    const dispatching = r.submission ? records.dispatch(r, expired) : undefined;
    // A duplicate, a replay or a stalled reserver that lost the race inspects the pending handoff.
    if (!dispatching) return report(records.get(r.id));
    r = dispatching;
    const predecessor = r.submission?.predecessor;
    let run: History["run"] | undefined;
    let acknowledgedRunId: string | undefined;
    let rejection: string | undefined;
    let diagnostic: string;
    try {
      const acknowledgement = await client.launch(workflowSource, r.args, r.predecessor);
      if ("rejectedResume" in acknowledgement) {
        diagnostic = acknowledgement.rejectedResume;
        if (predecessor) {
          const detected = await detectedVersion();
          if (supportedBbVersion(detected)) rejection = diagnostic;
          else diagnostic += ". Cannot qualify the stock resume rejection. " +
            versionMismatch(detected) + heldClaims(r);
        }
      } else {
        acknowledgedRunId = acknowledgement.runId;
        r = records.acknowledge(r, acknowledgedRunId);
        // The reservation changed under the launch (stop, close): nothing may bind.
        if (r.submission?.state !== "acknowledged" || r.submission.runId !== acknowledgedRunId) return report(r);
        diagnostic = await verifyAcknowledged(r, acknowledgedRunId, (v) => { run = v; });
      }
    } catch (error) {
      diagnostic = acknowledgedRunId === undefined
        ? "Stock submission acknowledgement unavailable: " + String(error)
        : `Cannot verify acknowledged stock run ${acknowledgedRunId}: ${error}`;
    }
    // A stop that won the race keeps the run for inspection only and cancels it, verified or not.
    if (acknowledgedRunId && records.get(r.id).ownerStopped) await cancelRun(r.id, acknowledgedRunId);
    return report(settle(r, run, diagnostic, rejection));
  }
  // Fresh check that the delivery still belongs where it was admitted. Returns the refusal cause, or undefined to proceed.
  async function launchGate(r: Handoff) {
    try {
      const parent = await bb.sdk.threads.get({ threadId: r.owner });
      if (parent.deletedAt != null || parent.archivedAt) return "The owning parent thread is " + (parent.deletedAt != null ? "deleted" : "archived") + ". Nothing is dispatched.";
      if (parent.environmentId !== r.environmentId || parent.projectId !== r.projectId)
        return "The owning parent is no longer in the pinned project and environment. Nothing is dispatched.";
      const env = await bb.sdk.environments.get({ environmentId: r.environmentId });
      if (env.status !== "ready") return "The pinned environment is not ready. Nothing is dispatched.";
      if (env.projectId !== r.projectId) return "The pinned environment belongs to another project. Nothing is dispatched.";
      if (env.hostId !== r.hostId) return "The pinned environment now runs on another host. Nothing is dispatched.";
      if (env.hostLifecycle !== "active") return "The pinned environment's host is not active. Nothing is dispatched.";
    } catch (error) {
      return "The owning parent or pinned environment cannot be checked: " + String(error instanceof Error ? error.message : error) + ". Nothing is dispatched.";
    }
  }
  // Requests stock cancellation of a stopped handoff's run and records it. A pending request under an unexpired claim and an
  // acknowledged request send nothing. Otherwise the claim is saved before the request, so a concurrent path sees it, and
  // stock's answer settles it only while the record still holds this request's token. A failed request keeps its error.
  // `onReply` receives stock's answer to this invocation's own request, only while the record still holds its token.
  async function cancelRun(id: string, runId: string, seen?: Handoff, onReply?: (reply: unknown) => void) {
    const token = randomUUID();
    const r = records.cancel(id, v => {
      if (seen && !sameStop(v, seen)) return;
      const c = v.cancellation;
      if (c?.runId === runId && (c.state === "acknowledged" || (c.state === "pending" && !c.error && (c.leaseUntil ?? 0) > Date.now()))) return;
      v.cancellation = { runId, requestedAt: Date.now(), state: "pending", token, leaseUntil: Date.now() + reservationLease };
    });
    if (r.cancellation?.token !== token) return r;
    let reply: unknown;
    try {
      reply = await stockFor(r).stop(runId);
    } catch (error) {
      const text = String(error instanceof Error ? error.message : error).slice(0, 300);
      return records.cancel(id, v => {
        if (v.cancellation?.token !== token) return;
        v.cancellation.error = text;
        delete v.cancellation.leaseUntil;
      });
    }
    const saved = records.cancel(id, v => {
      if (v.cancellation?.token !== token) return;
      v.cancellation.state = "acknowledged";
      delete v.cancellation.leaseUntil;
      delete v.cancellation.error;
    });
    // A request that a concurrent check cleared because the run went terminal was not superseded: the reply is still its own.
    if (saved.cancellation ? saved.cancellation.token === token : saved.ownerStopped && saved.args.attempt === r.args.attempt) onReply?.(reply);
    return saved;
  }
  // A pending request is outstanding unless a live claim is sending it. A record without state predates the claim.
  const cancellationRetryable = (c: NonNullable<Handoff["cancellation"]>) =>
    c.state !== "acknowledged" && (c.error !== undefined || (c.leaseUntil ?? 0) <= Date.now());
  // The run an owner stop has to cancel: the bound run, or one stock acknowledged before it was bound.
  const stoppedRun = (r: Handoff) => r.workflowId ?? (r.submission?.state === "acknowledged" ? r.submission.runId : undefined);
  // The row still holds the stop and cancellation record a delayed stock read was based on: same attempt, same stopped run.
  const sameStop = (v: Handoff, seen: Handoff) => !!v.ownerStopped && v.args.attempt === seen.args.attempt
    && (v.cancellation?.runId ?? stoppedRun(v)) === (seen.cancellation?.runId ?? stoppedRun(seen))
    && JSON.stringify(v.cancellation) === JSON.stringify(seen.cancellation);
  // Re-requests an outstanding cancellation and clears the record once stock shows its run terminal. Reads stock only.
  async function reconcileCancellation(r: Handoff, onReply?: (reply: unknown) => void): Promise<Handoff> {
    const runId = r.cancellation?.runId ?? stoppedRun(r);
    if (!r.ownerStopped || r.staleRelease || !runId) return r;
    let history;
    try {
      history = await stockFor(r).history(runId);
    } catch {
      return r;
    }
    if (terminal(history.run.status))
      return r.cancellation ? records.cancel(r.id, v => { if (sameStop(v, r)) delete v.cancellation; }) : r;
    return cancelRun(r.id, runId, r, onReply);
  }
  // An exact restoration keeps the quarantine and records its proof once. Only an explicit resume reactivates delivery.
  const restoredProof = (q: NonNullable<Handoff["quarantine"]>, evidence: string) =>
    q.restored ? q : { ...q, restored: { at: Date.now(), evidence } };
  // Binds a verified run, restores the retained predecessor on a proven rejection, or records why it stays unbound.
  function settle(r: Handoff, run: History["run"] | undefined, diagnostic: string, rejection?: string) {
    const predecessor = r.submission?.predecessor;
    return records.submission(r, (v) => {
      if (rejection && predecessor) return {
        ...predecessor, rejectedResume: { attempt: r.args.attempt, diagnostic: rejection },
        ...(v.ownerStopped && { ownerStopped: true }),
        ...(v.cancellation && { cancellation: v.cancellation }),
        ...(v.quarantine && { quarantine: restoredProof(v.quarantine, "definitive stock rejection: " + rejection) }),
      };
      if (run) {
        bind(v, run.id);
        if (v.quarantine) v.quarantine = restoredProof(v.quarantine, "verified acknowledgement of run " + run.id);
      } else v.submissionDiagnostic = diagnostic;
    }, true);
  }
  const heldMissing = ["acknowledged run ID", "exact terminal completion notice"];
  // Records, once, that this delivery's outcome is uncertain. Only an unbound submission in the matching state is quarantined.
  function quarantine(r: Handoff, reason: NonNullable<Handoff["quarantine"]>["reason"], missing: string[]) {
    const state = reason === "ambiguous-dispatch" ? "dispatching" : "acknowledged";
    const command = "bb openspec-loop status " + r.id + " --json";
    return records.quarantine(r.id, v => {
      if (v.quarantine || v.workflowId || v.args.attempt !== r.args.attempt || v.submission?.state !== state) return;
      v.quarantine = { at: Date.now(), reason, missing, recheck: { command, instruction:
        "Recheck with `" + command + "`, or advance the exact completed run ID. When exact evidence has bound the run, " +
        "resume explicitly with `bb openspec-loop resume " + r.id + " --json`." } };
    });
  }
  const quarantineNote = (r: Handoff) => r.quarantine
    ? " Handoff " + r.id + " is quarantined (" + r.quarantine.reason + "). " + r.quarantine.recheck.instruction : "";
  // Reads the acknowledged run and hands it to `found` when it matches the reserved identity.
  async function verifyAcknowledged(r: Handoff, runId: string, found: (run: History["run"]) => void) {
    const observed = (await stockFor(r).history(runId)).run;
    if (observed.id === runId && matches(r, observed)) found(observed);
    else quarantine(r, "conflicting-identity", ["observed environment " + observed.environmentId + " of run " + observed.id,
      "expected environment " + r.environmentId]);
    return "Stock run " + runId + " differs from the reserved identity. Expected environment " +
      r.environmentId + ", observed " + observed.environmentId + ".";
  }
  // An owner resume finishes a launch the original invocation could not. Undefined means ordinary resume rules apply.
  async function completeUnbound(r: Handoff) {
    const j = r.submission;
    if (!j || r.workflowId || r.closed || r.intent) return;
    if (j.state === "acknowledged" && j.runId && j.attempt === r.args.attempt) {
      if (j.leaseUntil > Date.now()) return;
      let run: History["run"] | undefined;
      let diagnostic: string;
      try { diagnostic = await verifyAcknowledged(r, j.runId, v => { run = v; }); }
      catch (error) { diagnostic = `Cannot verify acknowledged stock run ${j.runId}: ${error}`; }
      if (records.get(r.id).ownerStopped) await cancelRun(r.id, j.runId);
      return report(settle(r, run, diagnostic));
    }
    if (j.state !== "reserved" || j.leaseUntil > Date.now()) return;
    await qualifySubmission(r);
    await host.call("openspec", {}, options(r));
    const fail = (why: string) => new Error("Cannot complete the reserved submission for handoff " + r.id + ": " + why + heldClaims(r));
    if (j.sourceHash !== createHash("sha256").update(workflowSource).digest("hex")) throw fail("the workflow source changed.");
    const parent = await bb.sdk.threads.get({ threadId: r.owner });
    if (parent.environmentId !== r.environmentId || parent.archivedAt || parent.deletedAt)
      throw fail("the owning parent environment changed.");
    if (await resumeIdentity(r) !== r.admitted.identity) throw fail("the pinned change directory is missing or changed.");
    const before = j.predecessor;
    if (before) {
      const prior = await stockFor(r).history(before.workflowId!).catch(() => undefined);
      if (!prior || prior.run.id !== before.workflowId || !matches(before, prior.run) || !terminal(prior.run.status))
        throw fail("the predecessor run is not settled.");
      // The same settlement proof phase clearance runs, so no successor is sent while predecessor work is outstanding.
      try { await releaseProof(r, before.workflowId); }
      catch (error) { throw fail(String(error instanceof Error ? error.message : error)); }
    }
    // Re-run the input gate of the operation that reserved: advance compares the accepted fingerprint, a Verify checkpoint its own.
    const current = await host.call("snapshot", r.workspace, options(r));
    if (j.reason === "advance" && current.full !== r.latest?.fingerprint)
      throw fail("inputs changed after the accepted phase.");
    if (r.args.verifyCheckpoint)
      try { verifyRetryInputs(r, current, r.args.verifyCheckpoint.fingerprint); }
      catch (error) { throw fail(String(error instanceof Error ? error.message : error)); }
    return launch(r, true);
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
      if (existing) return status(owner, existing.id);
    }
    const pending = records.activePreparation(owner);
    const identified = await identifyStart(owner, named).catch(error => {
      const winning = named.change ? records.existing(owner, named as Request, {}) : undefined;
      if (winning) return { winning };
      throw error;
    });
    if ("winning" in identified) return status(owner, identified.winning.id);
    const { parent, env, input, opts, identity } = identified;
    if ("error" in identity && !named.change) throw new Error(identity.error);
    const request: Request = { ...named, change: named.change ?? (identity as { change: string }).change };
    input.change = request.change;
    if (!named.change) {
      const early = records.existing(owner, request);
      if (early) return status(owner, early.id);
    }
    const replay = records.existing(owner, request, "error" in identity
      ? { ...opts, keys: identity.keys }
      : { ...opts, workspace: identity.workspace });
    if (replay) return status(owner, replay.id);
    if ("error" in identity) throw new Error(identity.error);
    let skills: Selections;
    let phaseModels: PhasePreferences;
    try {
      await qualifySubmission();
      await host.call("openspec", {}, opts);
      const applicable = phases;
      phaseModels = await resolveWorkerPreferences(bb.sdk, stock(bb.server.loopbackBaseUrl, parent.projectId, owner),
        owner, parent.projectId, env.id, applicable, await choices.resolvedPreferences(parent.projectId), "start");
      skills = await selections(parent.projectId, env.id, env.hostId, identity.workspace.checkout, phaseModels, applicable);
    } catch (error) {
      const winning = records.existing(owner, request, { ...opts, workspace: identity.workspace });
      if (winning) return status(owner, winning.id);
      throw error;
    }
    const target = await host.call("intake", { ...input, identify: false }, opts);
    if ("error" in target) {
      const winning = records.existing(owner, request, { ...opts, keys: target.keys });
      if (winning) return status(owner, winning.id);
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
    return created.submit ? launch(created.record) : status(owner, created.record.id);
  }
  // threads.get answers a deleted thread with HTTP 404 "Thread not found" (code thread_not_found) and the SDK
  // thread carries deletedAt. Any other lookup error leaves the owner's state unknown, which is never stale.
  async function ownerState(owner: string): Promise<"live" | "archived" | "deleted" | "unknown"> {
    try {
      const thread = await bb.sdk.threads.get({ threadId: owner });
      return thread.deletedAt != null ? "deleted" : thread.archivedAt ? "archived" : "live";
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined;
      return code === "thread_not_found" || /thread[_ ]not[_ ]found/i.test(String(error)) ? "deleted" : "unknown";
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
    // No quarantined handoff is stale: its possibly created run is never covered by the history-free proof.
    if (b.quarantine) return;
    const state = await ownerState(b.owner);
    let reason: string;
    let scope: "partial" | "deleted";
    if (state === "deleted") {
      reason = "owning parent thread " + b.owner + " was deleted";
      scope = "deleted";
    } else if (state === "live" && b.workflowId) {
      // Uncertain delivery is never released on an expired run: it may still be working in the checkout.
      if (b.quarantine || b.submission?.state === "dispatching" || b.submission?.state === "acknowledged") return;
      // Read only each run's header, stopping at the first unknown run. Anything else is not stale.
      const client = stockFor(b);
      const seen = new Set<string>();
      let unknown: string | undefined;
      for (let id: string | null = b.workflowId; id && !seen.has(id);) {
        const run: string = id;
        seen.add(run);
        try { id = (await client.history(run)).run.resumedFromRunId; } catch (error) {
          if (isUnknownRun(error)) unknown = run;
          break;
        }
      }
      if (!unknown) return;
      reason = "Workflows no longer has run " + unknown + " of the handoff's resume chain";
      scope = "partial";
    } else return;
    try {
      await releaseProof(b, b.workflowId, scope);
    } catch (error) {
      throw new Error(c.message + " The handoff is stale (" + reason + ") but cannot be proven settled: " + error, { cause: error });
    }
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
          const note = blocker?.quarantine && !blocker.closed ? quarantineNote(blocker) : "";
          throw hint || note ? new ClaimConflict(error.message + hint + note, error.kind, error.id) : error;
        }
        if (step !== "gone") released.push(step);
      }
    }
  }
  // A stock run hint cannot establish retention coverage for discovery.
  // Only a caller that names the handoff and sets `inspect` may use the history-free proof for an expired run.
  // Several open records: list them from stored rows only. Nothing is rechecked, chosen or submitted.
  function openRecords(owner: string) {
    const held = records.held(owner);
    if (held.handoffs.length + held.preparations.length < 2) return undefined;
    return { records: [
      ...held.handoffs.map(h => ({ handoff: h.id, change: h.request.change,
        state: h.quarantine ? "quarantined" : h.workflowId ? "bound" : "submission-pending",
        phase: h.latest?.phase ?? h.clearance?.phase, quarantine: h.quarantine, preparation: false })),
      ...held.preparations.map(p => ({ handoff: p.id, change: p.request.change, state: "preparing",
        phase: undefined, quarantine: undefined, preparation: true })),
    ] };
  }
  async function status(owner: string, id?: string, _hint?: string, inspect = false) {
    // ponytail: the list is cast to the single-report type so typed callers keep working. It only reaches JSON output.
    const list = id === undefined ? openRecords(owner) : undefined;
    if (list) return list as never;
    let r = id ? records.owner(owner, id) : records.latest(owner);
    if (!r) return null;
    if (r.intent && r.workflowId && !r.closed) return reconcileIntent(r, inspect && id !== undefined);
    r = await reconcileCancellation(r);
    return report(r, undefined, true);
  }
  // Targeted inspection only: when the run's history expired and the owner is live, the history-free proof stands in for the
  // missing part. Any other failure, a timeout included, keeps the holds. Only named-handoff status and exact resolve opt in.
  async function intentProof(r: Handoff, owner: boolean) {
    try { return await releaseProof(r); } catch (error) {
      if (!owner || !isUnknownRun(error) || await ownerState(r.owner) !== "live") throw error;
      try { return await releaseProof(r, r.workflowId, "partial"); } catch (failed) {
        throw new Error("archive run " + r.workflowId + " expired from Workflows; history-free proof failed: " +
          (failed instanceof Error ? failed.message : failed), { cause: failed });
      }
    }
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
  function reconcileIntent(r: Handoff, owner = false) {
    return exclusiveSettlement(r.id, async waited => {
      if (waited) {
        // A row another caller closed or settled while this one waited is reported as it is.
        const fresh = records.get(r.id);
        if (fresh.closed || !isDeepStrictEqual(fresh.outcome, r.outcome) || !isDeepStrictEqual(fresh.inspection, r.inspection))
          return report(fresh);
        r = fresh;
      }
      try {
        await intentProof(r, owner);
        if (!r.outcome) {
          const observation = await host.call("observe", { intent: r.intent! }, options(r));
          r = records.finish(r, observation);
          if (!r.outcome) return report(r);
          await intentProof(r, owner);
        }
        return report(records.release(r));
      } catch (error) {
        return report(r, error);
      }
    });
  }
  function failedLiveCall(r: Handoff, h: History) {
    const call = h.calls.at(-1);
    if (!r.workflowId || h.run.id !== r.workflowId || !matches(r, h.run) || h.run.status !== "failed" ||
        call?.status !== "failed" || call.runId !== h.run.id || call.phase !== h.run.phase ||
        call.source !== "live" || !call.childThreadId) return undefined;
    return { ...call, runId: h.run.id, childThreadId: call.childThreadId };
  }
  async function stockWorkerIdentity(r: Handoff, runId: string, callId: string, threadId: string) {
    const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: "workflows", threadIds: [threadId] });
    const [worker] = threads;
    return threads.length === 1 && worker.threadId === threadId && worker.metadata.workflowWorker === 1 &&
      worker.metadata.runId === runId && worker.metadata.callId === callId && worker.metadata.originThreadId === r.owner;
  }
  // Stock can still identify a failed call when its worker evidence is unavailable.
  async function callWorkerEvidence(r: Handoff, run: string, call: StockCall, worker: string) {
    let events: Awaited<ReturnType<typeof workerEvents>>;
    try {
      if (!await stockWorkerIdentity(r, run, call.id, worker))
        return { unavailable: "The worker's identity could not be verified" } as const;
      events = await workerEvents(bb.sdk, worker);
    } catch (error) {
      return { unavailable: "Worker metadata or events could not be read: " + String(error).slice(0, 300) } as const;
    }
    return { events, permission: permissionFromEvents(call, worker, events) } as const;
  }
  async function nativePermission(call: StockCall, worker: string) {
    return permissionFromEvents(call, worker, await workerEvents(bb.sdk, worker));
  }
  function permissionFromEvents(call: StockCall, worker: string, events: Awaited<ReturnType<typeof workerEvents>>) {
    const interactions = new Map<string, { status: string; denied: boolean }>();
    for (const event of events) {
      if (event.createdAt < (call.startedAt ?? -Infinity) || event.createdAt > (call.finishedAt ?? Infinity)) continue;
      if (event.type === "system/permissionGrant/lifecycle") {
        interactions.set(event.data.interactionId, { status: event.data.status, denied: event.data.resolution?.decision === "deny" });
      } else if (event.type === "system/interaction/lifecycle" && event.data.interaction.payload.kind === "approval") {
        const { id, status, resolution } = event.data.interaction;
        interactions.set(id, { status, denied: !!resolution && "decision" in resolution && resolution.decision === "deny" });
      }
    }
    for (const [id, { status, denied }] of interactions)
      if (denied || status === "pending" || status === "resolving")
        return "BB permission " + (denied ? "denied" : status) + " at interaction " + id +
          " in worker " + worker + " for call " + call.id + ". Use the original BB interaction or applicable policy.";
  }
  async function attributedFailure(r: Handoff, h: History) {
    const call = failedLiveCall(r, h);
    if (!call || !supportedBbVersion(await detectedVersion())) return undefined;
    const evidence = await callWorkerEvidence(r, h.run.id, call, call.childThreadId);
    if (!("unavailable" in evidence)) return failureCause(terminalCallEvidence(evidence.events, call).turn);
  }

  function terminalCallEvidence(events: Awaited<ReturnType<typeof workerEvents>>, call: StockCall) {
    try {
      return { turn: failedCallTurn(events, call) } as const;
    } catch (error) {
      return { unavailable: "The terminal failed turn could not be established: " + String(error).slice(0, 300) } as const;
    }
  }
  async function report(r: Handoff, failure?: unknown, inspectSettlement = false) {
    let settlement = failure === undefined ? undefined : String(failure);
    let settling: { run: string; call?: string; worker?: string; since: number } | undefined;
    // A stale-released handoff's runs may be gone and its owner deleted, so status keeps the recorded summary.
    const h = r.workflowId && !r.staleRelease ? await stockFor(r).history(r.workflowId).catch(() => undefined) : undefined;
    let verifyAdvice: Awaited<ReturnType<typeof assessVerifyRecovery>> | undefined;
    let settled: History | undefined;
    if (inspectSettlement && !r.closed && h && terminal(h.run.status)) {
      const failed = failedLiveCall(r, h);
      const eligible = failed?.phase === "Verify" && failed.result == null && !r.intent && !r.outcome &&
        r.latest?.phase !== "Verify" && !r.verified;
      let chain: Awaited<ReturnType<typeof releaseProof>> | undefined;
      try {
        chain = await releaseProof(r);
        settled = chain[0]?.history;
      } catch (error) {
        settlement = String(error);
        failure = error;
      }
      if (eligible && !settlingOf(failure, h)) verifyAdvice = await assessVerifyRecovery(r, h, failed, chain, settlement);
    }
    const waiting = h && settlingOf(failure, h);
    if (waiting) {
      settling = { run: h.run.id, ...waiting };
      settlement = undefined;
    }
    const call = h?.calls.at(-1);
    let failedDispatch: boolean | undefined;
    if (h?.run.status === "failed" && h.run.error && h.run.phase && call?.phase !== h.run.phase) {
      const history = await stockFor(r).history(h.run.id, true).catch(() => undefined);
      const last = history?.calls.at(-1);
      if (history && matches(r, history.run) && history.run.status === h.run.status &&
          history.run.phase === h.run.phase && history.run.error === h.run.error && isDeepStrictEqual(last, call))
        failedDispatch = true;
    }
    const failed = h && failedLiveCall(r, h);
    const evidence = failed && await callWorkerEvidence(r, failed.runId, failed, failed.childThreadId);
    const failedPermission = evidence?.permission;
    const terminalEvidence = failed && evidence?.events && supportedBbVersion(await detectedVersion()) ?
      terminalCallEvidence(evidence.events, failed) : undefined;
    const providerCause = failureCause(terminalEvidence?.turn);
    const latest = records.get(r.id);
    const unchanged = isDeepStrictEqual(latest, r);
    if (!unchanged) verifyAdvice = undefined;
    // Include closeout recorded during inspection only for the same bound attempt.
    if (latest.args.attempt === r.args.attempt && latest.workflowId === r.workflowId) r = latest;
    const stale = r.staleRelease;
    const execution = r.ownerClosure ?? (stale && {
      phase: stale.phase ?? null,
      stockResult: undefined,
      stockError: undefined,
      callId: r.latest?.call,
      callPhase: r.latest?.phase,
      child: r.latest?.child,
      callResult: undefined,
      callError: undefined,
    }) ?? {
      phase: h?.run.phase,
      stockResult: h?.run.result,
      stockError: h?.run.error,
      callId: call?.id,
      callPhase: call?.phase,
      child: call?.childThreadId,
      callResult: call?.result,
      callError: call?.error,
    };
    // A dispatched launch without a trusted acknowledgement stays held. Only exact evidence can reconcile it.
    const held = r.workflowId || r.closed || r.submission?.state !== "dispatching" ? undefined : {
      reason: r.submission.reason,
      missing: heldMissing,
      ...(r.submission.predecessor?.workflowId && { predecessor: r.submission.predecessor.workflowId }),
      recheck: { command: "bb openspec-loop status " + r.id + " --json",
        instruction: "Recheck with owner status, or advance the exact completed run ID. A run ID hint never binds. " +
          "Resubmission, abandonment of a resume and clearance stay refused until exact evidence arrives." },
    };
    // Status reads no exact evidence for an unbound dispatch, so an expired lease leaves the outcome uncertain.
    const quarantined = held && !r.quarantine && r.submission!.leaseUntil <= Date.now()
      ? quarantine(r, "ambiguous-dispatch", heldMissing).quarantine : r.quarantine;
    const permissionStop = failedPermission || (r.latest?.attempt === r.args.attempt && r.latest.blocker?.kind === "permission");
    const stockStatus = h?.run.status ?? (r.workflowId ? "unavailable" : r.closed ? "submission-outcome-unknown" : "submission-pending");
    const inspection = r.inspection;
    const disposition = r.outcome ? "confirmed-archive"
      : r.staleRelease ? "stale-released"
      : r.ownerClosure ? "owner-closed"
      : r.closed ? "owner-resolved"
      : inspection ? "inspection"
      : "pending";
    const previousCheck = new Map<string, string>();
    const acceptedRounds = (r.acceptances ?? []).map(accepted => {
      const { phase, attempt, child, call, fingerprint, blocker, acceptanceId } = accepted;
      const result = asVerdict(accepted.result);
      const checker = phase === "Review" || phase === "Verify";
      const previous = checker ? previousCheck.get(phase) : undefined;
      if (checker) previousCheck.set(phase, fingerprint);
      const findings = verdict.safeParse(accepted.result);
      return { phase, attempt, worker: child, call, ...(acceptanceId && { acceptanceId }),
        destination: result?.destination,
        findingLocations: findings.success ? findings.data.findings.map(item => item.location) : [],
        sameWorkspace: previous === undefined ? null : previous === fingerprint,
        ...(blocker && { stopReason: blocker }) };
    });
    const processes = [
      ...reportedProcesses(r).map(entry => "pid:" + entry.pid + (entry.label ? " " + entry.label : "")),
      ...(r.nativePid && !r.closed ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : []),
    ];
    return {
      disposition,
      checkoutReleased: r.closed === true,
      settlement: r.closed ? undefined : settlement,
      ...(settling && !r.closed && { settling }),
      automaticSteps: r.automatic ?? [],
      inspectionReason: r.outcome ? undefined : inspection?.differences[0],
      stockStatus,
      handoff: r.id,
      workflowId: r.workflowId,
      change: r.request.change,
      attempt: r.args.attempt,
      submit: false,
      submissionDiagnostic: r.submissionDiagnostic ?? (r.workflowId || r.closed || r.submission?.state !== "dispatching" ? undefined :
        "Stock submission acknowledgement unavailable: dispatch began and no acknowledgement was saved. " +
        "The reservation stays held and is never resent." + heldClaims(r)),
      rejectedResume: r.rejectedResume,
      ...(r.beginRefusal && !r.closed && r.beginRefusal.attempt === r.args.attempt && { beginRefusal: r.beginRefusal }),
      ...(quarantined && !r.closed && { quarantine: quarantined }),
      ...(r.cancellation && { cancellation: { ...r.cancellation,
        state: r.cancellation.state ?? "pending",
        ...(cancellationRetryable(r.cancellation) && { retry: "bb openspec-loop stop " + r.id + " --json" }) } }),
      ...(held && { submissionHold: held }),
      ...(verifyAdvice && { recovery: verifyAdvice }),
      ...(r.workflowId || r.closed ? {} : {
        submissionBlocker: "Stock cannot prove retention coverage for this pending submission. Inspect the owning handoff.",
      }),
      state: r.staleRelease ? "stale-released" : r.ownerClosure ? "owner-closed" : r.closed ? (r.outcome ? "archived" : "resolved") : stockStatus,
      phase: r.ownerClosure ? r.ownerClosure.phase : stale ? execution.phase : h?.run.phase ?? call?.phase,
      child: r.ownerClosure ? r.ownerClosure.child : stale ? execution.child : call?.childThreadId,
      stockResult: r.ownerClosure ? r.ownerClosure.stockResult : stale ? execution.stockResult : h?.run.result ?? call?.result,
      runPhase: execution.phase,
      runResult: execution.stockResult,
      stockError: execution.stockError,
      callId: execution.callId,
      callPhase: execution.callPhase,
      callChild: execution.child,
      callResult: execution.callResult,
      callError: execution.callError,
      providerCause,
      failureAttribution: evidence?.unavailable ?? terminalEvidence?.unavailable,
      phaseModels: r.args.phaseModels,
      acceptedRounds,
      stopReason: failedPermission ? { kind: "permission", evidence: failedPermission }
        : r.beginRefusal?.attempt === r.args.attempt ? { kind: "clearance", evidence: r.beginRefusal.error }
        : r.latest?.attempt === r.args.attempt && r.latest.blocker ? r.latest.blocker
        : failed ? { kind: "failed-call", evidence: failed.error ?? "No stock call error recorded." }
        : r.latest?.attempt === r.args.attempt && asVerdict(r.latest.result)?.destination === "escalate"
          ? { kind: "escalated", result: r.latest.result } : undefined,
      failedDispatch,
      ...(r.ownerClosure && { ownerClosure: r.ownerClosure }),
      ...(stale && { staleRelease: stale }),
      latest: r.latest,
      decision: r.decision,
      outcome: r.outcome,
      inspection,
      active: r.workspace.changeDir,
      archive: r.intent?.destination,
      lastAction: r.intent?.lastAction,
      processes,
    };
  }
  // A worker still finishing its reporting turn is progress for 10 minutes after the run ended.
  function settlingOf(failure: unknown, h: History) {
    const cause = settlingCause(failure);
    const since = h.run.finishedAt;
    if (!cause || !terminal(h.run.status) || typeof since !== "number" || Date.now() - since > settlingWindow) return undefined;
    return { call: cause.detail?.call, worker: cause.detail?.worker, since };
  }
  // On the supported BB SDK, omitting `archived` includes both archive states in the same inventory.
  async function listWorkers(r: Handoff) {
    const pageSize = 200;
    const detected = await detectedVersion();
    // Supported SDK routes apply the requested limit without a cap.
    if (!supportedBbVersion(detected))
      throw new Error("Worker inventory coverage unavailable: effective thread list limit is unknown. " +
        versionMismatch(detected) + heldClaims(r));
    const page = (limit: number, offset: number) => bb.sdk.threads.list({
      projectId: r.projectId, originPluginId: "workflows", includeHidden: true, limit, offset,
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
  // With `partial`, the walk stops at the first run Workflows reports as unknown: its header is gone,
  // so no run behind it can be found.
  async function settlementChain(r: Handoff, boundId: string, partial = false) {
    const stock = stockFor(r);
    const chain: { history: History; args: SettlementArgs }[] = [];
    const runIds = new Set<string>();
    const attempts = new Set([r.args.attempt]);
    const callRuns = new Map<string, string>();
    const childCalls = new Map<string, string>();
    let runId: string | null = boundId;
    while (runId !== null) {
      if (!runId) throw new Error("Missing predecessor ID for run " + chain.at(-1)?.history.run.id);
      if (runIds.has(runId)) throw new Error("Cycle in stock resume chain at run " + runId);
      runIds.add(runId);
      const read: History | undefined = await stock.history(runId, true).catch(error => {
        if (partial && isUnknownRun(error)) return undefined;
        throw new Error("Cannot verify stock history for " + runId + ": " + error, { cause: error });
      });
      if (!read) break;
      const history: History = read;
      const { run } = history;
      let args: SettlementArgs;
      if (runId === r.workflowId) {
        if (run.resumedFromRunId !== r.predecessor)
          throw new Error("Conflicting predecessor for bound run " + boundId + ", bound attempt " + r.args.attempt + ": expected " +
            (r.predecessor ?? "(none)") + ", found " + (run.resumedFromRunId ?? "(none)"));
        if (run.id !== boundId || !matches(r, run))
          throw new Error("Stock run " + boundId + " does not match bound attempt " + r.args.attempt);
        args = r.args;
      } else {
        const parsed = historicalArgs.safeParse(run.args);
        if (run.id !== runId || run.originThreadId !== r.owner || run.projectId !== r.projectId ||
            run.environmentId !== r.environmentId || !parsed.success || parsed.data.handoff !== r.id ||
            parsed.data.change !== r.request.change || !sameWorkspace(parsed.data.workspace, r.workspace) ||
            attempts.has(parsed.data.attempt))
          throw new Error("Conflicting identity for predecessor run " + runId + " in handoff " + r.id);
        args = parsed.data;
        attempts.add(args.attempt);
      }
      if (!terminal(run.status)) throw new Error("Stock run " + runId + " is " + run.status);
      for (const call of history.calls) {
        if (callRuns.has(call.id))
          throw new Error("Conflicting stock call " + call.id + " in run " + runId + ": already observed in the resume chain");
        callRuns.set(call.id, runId);
        if (call.childThreadId) {
          if (childCalls.has(call.childThreadId))
            throw new Error("Conflicting stock child " + call.childThreadId + " for call " + call.id + " in run " + runId);
          childCalls.set(call.childThreadId, call.id);
        }
      }
      chain.push({ history, args });
      runId = run.resumedFromRunId;
    }
    return { chain, callRuns, childCalls };
  }
  type ListedWorker = Awaited<ReturnType<typeof listWorkers>>[number];
  // The per-worker state checks that inventory and the history-free proof share. The caller decides
  // whether a worker whose turn ended in error is acceptable.
  async function checkListedWorker(r: Handoff, worker: ListedWorker, call: string, acceptError: () => Promise<boolean>) {
    const { id, environmentId, status, runtime, queuedWork, activity, hasPendingInteraction, archivedAt } = worker;
    if (worker.lifecycleOwnerThreadId !== r.owner)
      throw new Error("Conflicting lifecycle owner for worker " + id + " in call " + call);
    if (environmentId !== r.environmentId)
      throw new Error("Worker " + id + " for call " + call + " is in environment " +
        environmentId + ", expected " + r.environmentId);
    const workerLabel = "Worker " + id + " for call " + call;
    const counts: (Omit<BackgroundActivity, "count"> & { count: number | undefined })[] = [
      { label: "Unsettled background commands for worker " + id + " in call " + call + ", count ",
        count: activity?.activeBackgroundCommandCount, matches: type => type === "local_bash" },
      { label: workerLabel + " has background agent count ",
        count: activity?.activeBackgroundAgentCount, matches: isBackgroundAgentTaskType },
      { label: workerLabel + " has active workflow count ",
        count: activity?.activeWorkflowCount, matches: type => type === "local_workflow" },
    ];
    const active = counts.filter((item): item is BackgroundActivity => item.count !== undefined && item.count > 0);
    if (active.length) await checkBackgroundTasks(id, active);
    const unknown = counts.find(({ count }) => count !== 0);
    if (unknown) throw new Error("Background task coverage unavailable: " + unknown.label + unknown.count);
    const failed = await acceptError();
    if (!settledWorker(status, runtime?.displayStatus, archivedAt, failed)) {
      const message = "Worker " + id + " for call " + call + " is not settled (" + status + "/" + runtime?.displayStatus + ")";
      throw activeWorker(status, runtime?.displayStatus) ? new Settling(message, { call, worker: id }) : new Error(message);
    }
    if (hasPendingInteraction !== false)
      throw new Error("Worker " + id + " for call " + call + " has pending interaction status " +
        (hasPendingInteraction ?? "unknown"));
    if (queuedWork !== "none")
      throw new Error("Worker " + id + " for call " + call + " has queue state " + queuedWork);
  }
  // Restart recovery can replace the stock call's child without counting a provider retry.
  // Stock seeds each worker with its run and call at spawn, before attaching it to the call.
  async function workerInventory(r: Handoff, inventories: Map<string, Map<string, string>>,
    callRuns: Map<string, string>, childCalls: Map<string, string>, failedCalls: Map<string, StockCall>,
    // History-free proof: every other worker the owner owns is state-checked, and an errored turn is acceptable.
    owned?: string[]) {
    const listed = await listWorkers(r);
    for (let offset = 0; offset < listed.length; offset += 200) {
      const batch = listed.slice(offset, offset + 200);
      const threadIds = batch.map(t => t.id);
      const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: "workflows", threadIds });
      const byId = new Map(threads.map(t => [t.threadId, t.metadata]));
      if (byId.size !== threads.length)
        throw new Error("Conflicting stock worker metadata for threads " + threadIds.join(", "));
      for (const worker of batch) {
        const { id, status, runtime } = worker;
        const m = byId.get(id);
        const recordedCall = childCalls.get(id);
        const runId = typeof m?.runId === "string" ? m.runId : "";
        const callRun = typeof m?.callId === "string" ? callRuns.get(m.callId) : undefined;
        if (callRun && callRun !== runId)
          throw new Error("Conflicting run for worker " + id + " in call " + m?.callId +
            ": expected " + callRun + ", found " + (runId || "(unknown)"));
        const workers = inventories.get(runId);
        if (!workers && !recordedCall && worker.lifecycleOwnerThreadId !== r.owner) continue;
        if (owned && !workers && worker.lifecycleOwnerThreadId === r.owner) {
          try {
            await checkListedWorker(r, worker, typeof m?.callId === "string" && m.callId ? m.callId : "(unknown)",
              async () => status === "error" && runtime?.displayStatus === "error");
          } catch (error) {
            throw new Error("Cannot verify worker inventory for owner " + r.owner + ": " + error, { cause: error });
          }
          owned.push(id);
          continue;
        }
        if (m?.workflowWorker !== 1 || m.originThreadId !== r.owner || !runId ||
            typeof m.callId !== "string" || !m.callId ||
            (recordedCall && recordedCall !== m.callId))
          throw new Error("Missing or conflicting stock identity for worker " + id +
            " in run " + ((recordedCall && callRuns.get(recordedCall)) || runId || "(unknown)") +
            " for call " + (recordedCall ?? m?.callId ?? "(unknown)"));
        if (!workers) continue;
        try {
          const callId = m.callId;
          await checkListedWorker(r, worker, callId, async () =>
            !!(await terminalWorkerFailure(r, failedCalls.get(callId), id, status, runtime?.displayStatus)));
          workers.set(id, m.callId);
        } catch (error) {
          throw new Error("Cannot verify worker inventory for run " + runId + ": " + error, { cause: error });
        }
      }
    }
  }
  async function checkTerminals(threadId: string) {
    // Supported BB returns the unpaginated inventory of live sessions for this thread.
    const { sessions } = await bb.sdk.terminals.list({ scope: { kind: "thread", threadId } });
    if (!Array.isArray(sessions)) throw new Error("Terminal session inventory unavailable");
    const active = sessions.find(session => session.status !== "exited");
    if (active) throw new Error("Unsettled terminal command " + active.id + " (" + active.status + ")");
  }
  async function checkCommands(r: Handoff, threadId: string) {
    await checkTerminals(threadId);
    const pending = new Map<string, { id: string; seq: number }>();
    const background = new Map<string, string>();
    const events = await workerEvents(bb.sdk, threadId);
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
          (item.status === "interrupted" && (item.type !== "commandExecution" || item.exitCode === undefined)))
        pending.set(key, { id: item.id, seq: event.seq });
      else pending.delete(key);
    }
    if (background.size) throw new Error("Unsettled background tasks: " + [...background.values()].join(", "));
    if (pending.size) throw new Error("Unsettled foreground operation: " + [...pending.values()].map(item => item.id).join(", "));
    return events;
  }
  async function getStockWorker(r: Handoff, threadId: string) {
    const child = await bb.sdk.threads.get({ threadId });
    if (child.id !== threadId || child.projectId !== r.projectId || child.environmentId !== r.environmentId ||
        child.originPluginId !== "workflows" || child.lifecycleOwnerThreadId !== r.owner || child.deletedAt != null)
      throw new Error("worker identity differs from stock run");
    return child;
  }
  async function checkQueuedWork(child: Awaited<ReturnType<typeof getStockWorker>>) {
    if (child.queuedMessageCount !== 0 || (await bb.sdk.threads.queue.list({ threadId: child.id })).length !== 0)
      throw new Error("queued work or retry");
  }
  async function terminalWorkerFailure(r: Handoff, call: StockCall | undefined, threadId: string,
    status: string, display: string | undefined) {
    if (status !== "error" || display !== "error" || call?.status !== "failed" ||
        call.source !== "live" || call.childThreadId !== threadId || call.result != null)
      return false;
    return !!failedCallTurn(await workerEvents(bb.sdk, threadId), call);
  }
  async function checkWorkers(r: Handoff, history: History, inventory: Map<string, string>) {
    const runId = history.run.id;
    let restartBlocker: string | undefined;
    for (const [threadId, callId] of inventory) {
      try {
        const child = await getStockWorker(r, threadId);
        await checkBackgroundTasks(threadId, child.activeBackgroundAgentCount > 0
          ? [{ label: "Unsettled background agents, count ", count: child.activeBackgroundAgentCount, matches: isBackgroundAgentTaskType }]
          : []);
        if (child.activeBackgroundAgentCount !== 0)
          throw new Error("Background agent count unavailable");
        const failed = await terminalWorkerFailure(r, history.calls.find(call => call.id === callId), threadId,
          child.status, child.runtime?.displayStatus);
        if (!settledWorker(child.status, child.runtime?.displayStatus, child.archivedAt, failed))
  {
          const message = "worker is not settled (" + child.status + "/" + child.runtime?.displayStatus + ")";
          throw activeWorker(child.status, child.runtime?.displayStatus) ? new Settling(message) : new Error(message);
        }
        await checkQueuedWork(child);
        // The summary flag only counts pending interactions. The list also includes resolving ones.
        const interactions = await bb.sdk.threads.interactions.list({ threadId }).catch(error => {
          throw new Error("interaction lookup failed: " + error);
        });
        if (!Array.isArray(interactions)) throw new Error("interaction status unavailable");
        if (interactions.length) throw new Error("pending or resolving interaction");
        const events = await checkCommands(r, threadId);
        const archived = typeof child.archivedAt === "number" && child.archivedAt > 0;
        const dispatch = await checkDispatches(bb.sdk, threadId, events, archived);
        if (dispatch.restartUnproven)
          restartBlocker ??= "Cannot verify run " + runId + " while checking worker " + threadId +
            " for call " + callId + ": Unresolved host-daemon restart continuation";
        if ((await bb.sdk.threads.queue.list({ threadId })).length !== 0)
          throw new Error("queued work or retry appeared during the worker recheck");
        await checkBackgroundTasks(threadId);
        if (archived || failed) {
          const current = await bb.sdk.threads.get({ threadId });
          if (current.archivedAt !== child.archivedAt ||
              !settledWorker(current.status, current.runtime?.displayStatus, current.archivedAt, failed) ||
              current.queuedMessageCount !== 0)
            throw new Error("Worker state changed during dispatch verification");
        }
        const [tail] = await bb.sdk.threads.events.list({ threadId, order: "desc", limit: "1" });
        if (!isDeepStrictEqual(tail, events.at(-1)))
          throw new Error("stock dispatch history changed during the worker recheck");
        await recheckDeclines(bb.sdk, dispatch.declines);
        await checkTerminals(threadId);
      } catch (error) {
        throw new Error("Cannot verify run " + runId + " while checking worker " + threadId + " for call " + callId + ": " + error,
          { cause: error instanceof Settling ? new Settling(String(error.message), { call: callId, worker: threadId }) : error });
      }
    }
    for (const call of history.calls) {
      try {
        checkRepairs(call);
      } catch (error) {
        throw new Error("Cannot verify run " + runId + " for call " + call.id + ": " + error);
      }
    }
    if (restartBlocker) throw new Error(restartBlocker);
  }
  async function close(owner: string, id: string, abandonAttempt?: string) {
    if (abandonAttempt !== undefined) return report(records.abandon(id, owner, abandonAttempt));
    const r = records.owner(owner, id);
    if (r.closed) return report(r);
    if (r.intent) throw new Error("Inspect unresolved archive intent " + r.intent.id + " at " + r.workspace.planningRoot);
    let proof: Awaited<ReturnType<typeof releaseProof>>;
    try {
      proof = await releaseProof(r);
    } catch (error) {
      if (!isUnknownRun(error)) throw error;
      await releaseProof(r, r.workflowId, "partial");
      records.close(r, owner, {
        reason: "A run in the handoff's resume chain expired from Workflows. Closed on the history-free settlement proof.",
        phase: null,
        child: null,
      });
      return report(records.get(r.id));
    }
    const [{ history: h }] = proof;
    const last = h.calls.at(-1);
    records.close(r, owner, {
      phase: h.run.phase,
      callId: last?.id ?? null,
      callPhase: last?.phase ?? null,
      child: last?.childThreadId ?? null,
      stockResult: h.run.result,
      stockError: h.run.error,
      callResult: last?.result,
      callError: last?.error,
    });
    return report(records.get(r.id));
  }
  // Why the exemption below is safe (checked against the packaged stock plugin and a disposable server):
  // stock deletes only terminal runs whose notification was sent, together with their calls, and keeps every
  // predecessor of a retained run. A held corrective send, retry or restart continuation lives on the worker
  // thread (queue, events, background tasks), which the owner-wide worker check covers, never on the run row.
  // Loop submits a successor only after the shared proof settled the whole chain, so a run with a successor
  // holds none. Deleting the owner thread does not delete its finished runs, but it ends a non-terminal run (cancelled or failed)
  // and deletes its workers (stock case stale-release), so no run of a deleted owner can dispatch a corrective
  // send, retry or restart continuation. A deleted owner's release therefore reads no run.
  // `scope` "partial" proves settlement for a handoff whose chain reaches a run Workflows no longer knows: runs
  // before the first unknown run keep every history-based check, and every worker the owner owns must be settled.
  // "deleted" is the same proof for a deleted owner, whose non-terminal runs BB ended, so no run is read.
  async function releaseProof(r: Handoff, boundId = r.workflowId, scope: "full" | "partial" | "deleted" = "full") {
    if (!boundId && scope !== "deleted") throw new Error("Unbound " + (r.predecessor ? "resume" : "submission") + " for " + r.id);
    const { chain, callRuns, childCalls } = scope === "deleted"
      ? { chain: [], callRuns: new Map<string, string>(), childCalls: new Map<string, string>() }
      : await settlementChain(r, boundId!, scope === "partial");
    const inventories = new Map(chain.map(({ history }) => [history.run.id, new Map<string, string>()]));
    const failedCalls = new Map(chain.flatMap(({ history }) => history.calls.filter(call => call.status === "failed").map(call => [call.id, call] as const)));
    const owned: string[] | undefined = scope === "full" ? undefined : [];
    await workerInventory(r, inventories, callRuns, childCalls, failedCalls, owned).catch(error => {
      throw new Error("Cannot verify workers for handoff " + r.id + ": " + error, { cause: error });
    });
    for (const writer of r.writerEvidence.grants) {
      if (boundId !== r.workflowId && writer.run === r.workflowId) continue;
      // A writer's run behind the first unknown run cannot be reached, and a deleted owner's proof reads no run (its runs may outlive it but cannot dispatch, see the exemption comment above).
      if (scope !== "full" && !chain.some(({ history }) => history.run.id === writer.run)) continue;
      if (!chain.some(({ history, args }) => history.run.id === writer.run && args.attempt === writer.attempt))
        throw new Error("Missing run " + writer.run + " for authorized writer " + writer.child);
    }
    for (const [index, { history, args }] of chain.entries()) {
      const runId = history.run.id;
      const inventory = inventories.get(runId)!;
      try {
        checkSettlementHistory(args, history, inventory, chain[index + 1]?.history,
          r.writerEvidence.grants.filter(w => w.run === runId), index === 0 && boundId === r.workflowId ? r : undefined);
      } catch (error) {
        throw new Error("Cannot verify settlement history for run " + runId + ": " + error);
      }
      await checkWorkers(r, history, inventory);
    }
    await checkProcesses(r);
    for (const inventory of inventories.values())
      for (const threadId of inventory.keys()) await checkTerminals(threadId);
    for (const threadId of owned ?? []) await checkTerminals(threadId);
    return chain;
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
    await detachedScan(r.hostId, r.workspace, r.reservedAt);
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
    if (
      !r.started ||
      !r.reviewed ||
      (r.reviewed.meaning === current.meaning && r.reviewed.mainSpecs === current.mainSpecs)
    )
      return;
    const completed = new Set([
      ...(r.applied?.completedTasks ?? []),
      ...(r.clearance?.before.completedTasks ?? []),
      ...(current.completedTasks ?? []),
    ]);
    return {
      planRevision: true,
      question: "How should the changed acceptance criteria be reconciled with the approved plan?",
      evidence:
        r.workspace.changeDir +
        ": reviewed meaning " +
        r.reviewed.meaning +
        ", observed " +
        current.meaning +
        "; reviewed main specs " +
        r.reviewed.mainSpecs +
        ", observed " +
        current.mainSpecs,
      consequence:
        "Revise and independently review the plan. Apply must revisit previously completed work against the cleared criteria, including " +
        ([...completed].join(" | ") || "all affected work in tasks.md"),
    };
  }
  function pendingRevision(r: Handoff) {
    const revision = r.decision?.planRevision
      ? r.decision
      : ownerAnswers(r)
          .reverse()
          .find((a) => a.planRevision);
    return revision?.id !== r.reviewedDecision ? revision : undefined;
  }
  // Clearance passes the live call. Resume passes none: an owner-answered plan revision continues through Revise and Review.
  function requireScopeAnswer(r: Handoff, current: Evidence, revisionAllowed: boolean) {
    const revision = pendingRevision(r);
    if (revision) {
      if (revisionAllowed && revision.answer) return;
      throw new Error("Owner decision and independent plan review required: " + revision.id);
    }
    const changed = scopeChange(r, current);
    if (changed) {
      records.update(r, v => {
        const id = randomUUID();
        v.decision = { ...changed, id };
        (v.decisionSources ??= {})[id] = { finding: changed };
      });
      throw new Error("Owner decision required: " + changed.question + " " + changed.evidence);
    }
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
    if (awaitingOwner(r.decision)) throw new Error("Answer the pending decision " + r.decision!.id);
    return host.call("identity", r.workspace, options(r));
  }
  async function strictVerifyCheckpoint(r: Handoff, chain: Awaited<ReturnType<typeof releaseProof>>,
    identity: Awaited<ReturnType<typeof resumeIdentity>>, rechecks: Rechecks) {
    const candidate = verifyRetryCheckpoint(r, chain);
    if (r.outcome || r.inspection || pendingRevision(r) || !identity || identity !== r.admitted.identity)
      throw new Error("Verify-only resume requires the pinned change directory and a reviewed plan.");
    if (rechecks.Review)
      throw new Error("Verify-only resume requires an independently cleared Review.");
    await checkPlanningRoot(r);
    verifyRetryInputs(r, await host.call("snapshot", r.workspace, options(r)), candidate.fingerprint);
    return candidate;
  }
  // Inventory can stop before it reaches the live activity of a failed or previously authorized worker.
  async function verifyWriterDiagnostics(r: Handoff, run: string, failed: NonNullable<ReturnType<typeof failedLiveCall>>) {
    const diagnostics: string[] = [];
    const writers = new Map(r.writerEvidence.grants.map(grant => [grant.child, grant]));
    writers.set(failed.childThreadId, { run, child: failed.childThreadId, call: failed.id,
      attempt: r.args.attempt, phase: "Verify" });
    for (const { run, call, child } of writers.values()) {
      let worker: Awaited<ReturnType<typeof getStockWorker>>;
      try {
        if (!await stockWorkerIdentity(r, run, call, child)) continue;
        worker = await getStockWorker(r, child);
      } catch {
        continue;
      }
      const activity = await Promise.allSettled([checkBackgroundTasks(child), checkTerminals(child), checkQueuedWork(worker)]);
      for (const item of activity)
        if (item.status === "rejected")
          diagnostics.push("Run " + run + ", call " + call + ", worker " + child + ": " + item.reason);
    }
    await checkProcesses(r).catch(error => { diagnostics.push(String(error)); });
    return diagnostics;
  }
  async function assessVerifyRecovery(r: Handoff, history: History, failed: NonNullable<ReturnType<typeof failedLiveCall>>,
    chain: Awaited<ReturnType<typeof releaseProof>> | undefined, settlement: string | undefined) {
    try {
      await qualifySubmission(r);
      if (!chain) throw new Error(settlement ?? "Settlement is not proven.");
      const checkpoint = await strictVerifyCheckpoint(r, chain, await resumeIdentity(r),
        outstandingRechecks(r, chain[0].history));
      return { kind: "verify-only" as const, command: "bb openspec-loop resume " + r.id + " --verify-only --json",
        apply: r.latest!, checkpoint };
    } catch (error) {
      const diagnostics = !chain ? await verifyWriterDiagnostics(r, history.run.id, failed) : [];
      const blocker = [...new Set([!chain ? settlement : undefined, String(error), ...diagnostics].filter(Boolean))].join("\n");
      return { kind: "blocked" as const, blocker };
    }
  }
  // The parent's other active delivery or preparation blocks a quarantined handoff from reactivating.
  function competing(r: Handoff) {
    const held = records.held(r.owner);
    const other = held.handoffs.find(h => h.id !== r.id && !h.quarantine);
    const prep = held.preparations[0];
    return other ? "delivery " + other.id : prep ? "preparation " + prep.id : undefined;
  }
  async function resume(owner: string, id: string, verifyOnly = false,
    advancing?: { runId: string; entry: Submission["entry"]; acceptance: Acceptance }) {
    const nextPhase = advancing?.entry;
    let r = await reconcileCancellation(records.owner(owner, id));
    if (r.quarantine && !r.closed) {
      if (!r.quarantine.restored) throw new Error("Cannot resume handoff " + r.id + ":" + quarantineNote(r) + heldClaims(r));
      const rival = competing(r);
      if (rival) throw new Error("Cannot resume handoff " + r.id + ": the parent has active " + rival + ". Close it first.");
    }
    if (!r.workflowId) {
      const completed = await completeUnbound(r);
      if (completed) return completed;
      r = records.owner(owner, id);
    }
    if (!r.workflowId || r.closed || r.intent) {
      if (verifyOnly) throw new Error("Verify-only resume requires an open bound handoff without an archive intent.");
      return status(owner, id);
    }
    if (advancing && decisionBlockingAttempt(r)) return report(r);
    await host.call("openspec", {}, options(r));
    await qualifySubmission(r);
    const chain = await releaseProof(r).catch(async error => {
      const history = await stockFor(r).history(r.workflowId!).catch(() => undefined);
      const call = history?.calls.at(-1);
      const diagnostic = String(error);
      const failedCall = history && matches(r, history.run) && history.run.id === r.workflowId &&
        history.run.status === "failed" && call?.status === "failed" && call.childThreadId &&
        diagnostic.includes(call.id) && diagnostic.includes(call.childThreadId);
      const failure = failedCall ? [
        typeof history.run.error === "string" ? "\nStock run error: " + history.run.error : "",
        typeof call.error === "string" ? "\nStock call error: " + call.error : "",
      ].join("") : "";
      const cause = failedCall ? await attributedFailure(r, history).catch(() => undefined) : undefined;
      throw new Error("Cannot resume handoff " + r.id + ": " + diagnostic + failure +
        (cause ? "\nProvider cause: " + cause : "") + heldClaims(r));
    });
    const [{ history }] = chain;
    const identity = await resumeIdentity(r);
    const rechecks = outstandingRechecks(r, history);
    let checkpoint: VerifyCheckpoint | undefined;
    const failedLiveVerify = history.run.status === "failed" && history.run.phase === "Verify" &&
      r.latest?.phase === "Apply";
    if (verifyOnly || (nextPhase === undefined && failedLiveVerify)) {
      try {
        checkpoint = await strictVerifyCheckpoint(r, chain, identity, rechecks);
      } catch (error) {
        if (verifyOnly) throw error;
      }
    }
    const revision = pendingRevision(r);
    if (!checkpoint && !advancing && r.started)
      r = requireScopeAnswer(r, await host.call("snapshot", r.workspace, options(r)), !!revision?.answer) ?? r;
    const answers = ownerAnswers(r);
    // The bound run's last call ended without an accepted result: its partial work stays untrusted until a writer clears it.
    const lastCall = history.calls.at(-1);
    const open = r.interrupted;
    const fresh = !!lastCall && lastCall.id !== r.latest?.call && lastCall.id !== open?.call &&
      (lastCall.phase === "Revise" || lastCall.phase === "Apply" ||
        (lastCall.phase === "Review" && open?.phase !== "Revise" && open?.phase !== "Apply"));
    let interrupted: Interrupted | undefined = open;
    let hold: { question: string; evidence: string } | undefined;
    const liveInputs = () => host.call("snapshot", r.workspace, options(r));
    if (fresh && lastCall) {
      const phase = lastCall.phase as Interrupted["phase"];
      const own = r.clearance?.call === lastCall.id ? (r.clearance.original ?? r.clearance.before) : undefined;
      const revise = phase === "Revise";
      const trusted = open?.trusted ?? own ?? r.applied ?? r.reviewed;
      const before = !revise ? undefined : open?.phase === "Revise" ? open.before : own;
      interrupted = { phase, call: lastCall.id,
        ...(lastCall.childThreadId && { worker: lastCall.childThreadId }),
        ...(() => {
          const grant = r.writerEvidence.grants.filter(w => w.call === lastCall.id && w.child === lastCall.childThreadId).at(-1);
          return grant ? { grant } : {};
        })(),
        ...(trusted && { trusted }), ...(before && { before }) };
      const where = "the interrupted " + phase + " call " + lastCall.id;
      if (!trusted && phase !== "Review")
        hold = { question: "No trusted inputs exist for " + where + ". Should the change continue from the inputs as they stand?",
          evidence: "The writer failed before clearance and no Review or Apply was accepted earlier." };
      else if (revise && trusted) {
        const base = before ?? (open?.phase === "Apply" ? undefined : trusted);
        const live = base && await liveInputs();
        if (!base)
          hold = { question: "No inputs from before " + where + " were recorded. Should the change continue from the inputs as they stand?",
            evidence: "The Revise failed before clearance while an Apply interruption was open." };
        else if (live!.implementation !== base.implementation || live!.mainSpecs !== base.mainSpecs)
          hold = { question: "The interrupted Revise left edits outside the planning artifacts. Should the change continue with them?",
            evidence: "Implementation or canonical specs differ from before " + where + "." };
      }
      if (hold) interrupted = { ...interrupted!, hold: randomUUID() };
    } else if (open?.hold) {
      if (!ownerAnswers(r).some(a => a.id === open.hold)) throw new Error("Answer the pending decision " + open.hold);
      const live = await liveInputs();
      const { hold: _answered, ...rest } = open;
      interrupted = { ...rest, trusted: rest.trusted ?? live, ...(rest.phase === "Revise" && { before: live }) };
    }
    if (hold) {
      const id = interrupted!.hold!;
      const pendingRevisionNow = pendingRevision(r);
      records.update(r, v => {
        v.interrupted = interrupted;
        v.decision = { id, question: hold!.question, planRevision: !!pendingRevisionNow,
          evidence: hold!.evidence + (pendingRevisionNow ? "\nPending plan revision: " + pendingRevisionNow.question + " " + pendingRevisionNow.evidence : ""),
          consequence: "Answering continues from the inputs as they stand: the next resume records them as the accepted baseline " +
            "for this interruption. Revert the edits first to decline. Fresh independent Review and Verify stay mandatory." };
      });
      throw new Error("Answer the pending owner decision " + id + ". " + hold.question + " " + hold.evidence);
    }
    const entry: Submission["entry"] | undefined = nextPhase ?? (checkpoint ? "verify" : revision && r.revisedDecision !== revision.id
      ? "revise" : identity && identity === r.admitted.identity ? "review" : undefined);
    if (!entry) throw new Error("Cannot resume handoff " + r.id + ": The pinned change directory is missing or changed. " +
      "Close it with bb openspec-loop close " + r.id + " and start again once the change exists.");
    const applicable = entry === "verify" ? phases.slice(2) : phases;
    const phaseModels = await resolveWorkerPreferences(bb.sdk, stockFor(r), owner, r.projectId, r.environmentId,
      applicable, r.args.phaseModels, "frozen");
    const skills = await selections(r.projectId, r.environmentId, r.hostId, r.workspace.checkout, phaseModels,
      applicable, r);
    let next: Handoff;
    if (advancing) {
      // The update below also compares this row transactionally, including changes during qualification.
      const accepted = currentAcceptance(r, advancing.runId);
      if (!accepted || !isDeepStrictEqual(accepted, advancing.acceptance))
        throw new Error("Saved phase acceptance is not current for " + advancing.runId + ".");
      const call = settledAcceptanceCall(history, accepted);
      if (!call) throw new Error("Saved phase acceptance conflicts with the completed stock run.");
      if ((await host.call("snapshot", r.workspace, options(r))).full !== accepted.fingerprint)
        throw new Error("Inputs changed after the accepted phase. Use ordinary resume for a fresh independent check.");
      const permission = await nativePermission(call, accepted.child);
      if (permission) return { ...await report(r), stopReason: { kind: "permission", evidence: permission } };
    }
    const attempt = randomUUID(), completedRun = advancing?.runId ?? r.workflowId!;
    try {
      next = records.update(r, (v) => {
        // An advance acts only on the completed run it was authorized for: a stop or successor that landed meanwhile wins.
        if (advancing && (v.ownerStopped || v.closed || v.workflowId !== completedRun || supersedes(v, completedRun)))
          throw new Error("Cannot advance handoff " + v.id + ": it was stopped or already moved past run " + completedRun + ".");
        // The quarantine leaves only in the transaction that reserves the new attempt.
        if (v.quarantine && !v.quarantine.restored) throw new Error("Cannot resume handoff " + v.id + ":" + quarantineNote(v));
        const rival = v.quarantine && competing(v);
        if (rival) throw new Error("Cannot resume handoff " + v.id + ": the parent has active " + rival + ". Close it first.");
        delete v.quarantine;
        // A consumed completion notice stays recognizable after binding a successor or reloading.
        if (advancing) (v.continuation ??= { version: 1, runs: [] }).runs.push(completedRun);
        v.reservedAt = Date.now();
        v.sourceHash = createHash("sha256").update(workflowSource).digest("hex");
        v.predecessor = v.workflowId!;
        delete v.workflowId;
        delete v.submissionDiagnostic;
        delete v.beginRefusal;
        delete v.clearance;
        delete v.ownerStopped;
        delete v.cancellation;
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
          revisionId: revision?.id,
          rechecks,
          interrupted,
          evidence: v.evidence,
          verifyCheckpoint: checkpoint,
        };
        // Explicit owner resume starts new rounds. Only Loop-owned successors continue checker progress.
        if (!advancing) delete v.progress;
        if (entry === "archive") {
          // Archive needs the accepted clean Verify snapshot and its native assessment.
        } else {
          delete v.verified;
          delete v.assessed;
          delete v.checks;
        }
        v.submission = reservation(v, advancing ? "advance" : "resume", r);
        return v;
      });
    } catch (error) {
      // Another trigger already reserved this transition's successor: report it, never reserve a second.
      const latest = records.get(r.id);
      if (supersedes(latest, r.workflowId!)) return report(latest);
      throw error;
    }
    return launch(next);
  }
  // The handoff already moved past this completed run: its successor is reserved or bound.
  const supersedes = (r: Handoff, runId: string) => !!r.continuation?.runs.includes(runId) || r.predecessor === runId;
  // A notice for a run earlier in the current attempt's resume chain. It can never advance a newer run.
  async function olderThanBinding(r: Handoff, runId: string) {
    const seen = new Set<string>();
    for (let next: string | null | undefined = r.predecessor; next;) {
      if (next === runId) return true;
      if (seen.has(next)) return false;
      seen.add(next);
      next = (await stockFor(r).history(next).catch(() => undefined))?.run.resumedFromRunId;
    }
    return false;
  }
  // Completion notices authorize no work by themselves. Bind the exact reservation,
  // prove every predecessor settled, then atomically consume this run's notice.
  async function advance(owner: string, runId: string) {
    try { return await advanceRun(owner, runId); } catch (error) {
      // An exact-ID advance that found no matching evidence leaves an expired dispatch uncertain.
      // Only a record the failed run names exactly, or the single expired dispatch of the owner, is quarantined.
      let known: Handoff | undefined;
      try { known = records.get(runId); } catch { known = records.completed(runId); }
      const expired = (x: Handoff) => !x.workflowId && !x.closed && x.submission?.state === "dispatching" &&
        x.submission.leaseUntil <= Date.now();
      const named = known ? (known.owner === owner ? [known] : []) : records.held(owner).handoffs.filter(expired);
      if (named.length === 1 && expired(named[0])) quarantine(named[0], "ambiguous-dispatch", heldMissing);
      throw error;
    }
  }
  async function advanceRun(owner: string, runId: string) {
    let known: Handoff | undefined;
    try { known = records.get(runId); } catch { /* An ambiguous submission has no bound run ID yet. */ }
    known ??= records.completed(runId);
    if (known && known.owner !== owner) throw new Error("Only the owning parent may control this handoff.");
    if (known?.continuation?.runs.includes(runId)) return report(known);
    const candidate = known ?? records.latest(owner);
    if (!candidate) throw new Error("Unknown Loop completion " + runId);
    const history = await stockFor(candidate).history(runId, true);
    const parsedSubmitted = historicalArgs.safeParse(history.run.args);
    if (!parsedSubmitted.success)
      throw new Error("Completed stock run does not match the current Loop reservation.");
    const submitted = parsedSubmitted.data;
    let r = records.owner(owner, submitted.handoff);
    if (history.run.id !== runId || !matches(r, history.run)) {
      // Another trigger may already have reserved the successor, or this notice may be older than the current binding.
      if (supersedes(r, runId) || await olderThanBinding(r, runId)) return report(r);
      throw new Error("Completed stock run does not match the current Loop reservation." +
        (history.run.environmentId !== r.environmentId || history.run.projectId !== r.projectId
          ? " Expected environment " + r.environmentId + ", observed " + history.run.environmentId + "." : ""));
    }
    r = await reconcileCancellation(r);
    if (!terminal(history.run.status)) return report(r);
    if (!r.workflowId && !r.closed) {
      r = records.submission(r, v => bind(v, runId));
      if (r.workflowId !== runId) return report(r);
      // Exact evidence restores proof only. The run is kept for inspection and nothing is launched.
      if (r.quarantine && !r.quarantine.restored)
        r = records.quarantine(r.id, v => {
          if (v.quarantine) v.quarantine = restoredProof(v.quarantine, "exact completion notice for run " + runId);
        });
    }
    if (r.closed || r.quarantine) return report(r);
    // Archive confirmation is a Loop-owned disk observation, not a model verdict.
    if (r.intent && r.workflowId) return reconcileIntent(r);
    if (r.ownerStopped || history.run.status === "cancelled") return report(r);
    if (decisionBlockingAttempt(r)) return report(r);
    const acceptance = (r.acceptances ?? []).filter(entry => !entry.superseded &&
      entry.run === runId && entry.attempt === submitted.attempt).at(-1);
    if (!acceptance)
      return { ...await report(r), submissionDiagnostic: "No saved phase outcome for completed stock run " + runId + "." };
    const call = history.calls.find(entry => entry.id === acceptance.call);
    if (!call || call.phase !== acceptance.phase || call.source !== "live" || call.childThreadId !== acceptance.child ||
        !terminal(call.status))
      throw new Error("Saved phase acceptance conflicts with the completed stock run.");
    if (currentAcceptance(r, runId) !== acceptance)
      throw new Error("Saved phase acceptance is not current for " + acceptance.phase + " call " + acceptance.call + ".");
    const parsed = verdict.safeParse(acceptance.result);
    if (!parsed.success)
      throw new Error("Saved phase outcome is invalid for " + acceptance.call + ": " + parsed.error.message);
    checkVerdict(acceptance.phase as Input["phase"], parsed.data);
    const target = transition(acceptance.phase as Input["phase"], parsed.data.destination);
    if (acceptance.stop || target === "escalate" || target === "closeout") return report(r);
    // A native prerequisite vetoes Apply, but an independent finding can still send the plan to Revise.
    if (acceptance.blocker && !(target === "Revise" && acceptance.blocker.kind === "native-review"))
      return report(r);
    const revision = pendingRevision(r);
    if (revision && !(revision.answer && r.args.revisionId === revision.id && r.revisedDecision === revision.id &&
        (target === "Review" || target === "Revise")))
      return report(r);
    // Nothing starts until every predecessor settled. An unsettled writer is reported, never launched over.
    try { await releaseProof(r); } catch (error) { return report(records.get(r.id), error); }
    const current = records.get(r.id);
    if (current.ownerStopped || current.closed || supersedes(current, runId) || current.workflowId !== runId)
      return report(current);
    if (decisionBlockingAttempt(current)) return report(current);
    const entry = target.toLowerCase() as Submission["entry"];
    try { return (await resume(owner, r.id, false, { runId, entry, acceptance }))!; } catch (error) {
      // An owner stop or another trigger's successor that landed while this one waited wins; report it, never launch.
      const latest = records.get(r.id);
      if (supersedes(latest, runId) || latest.ownerStopped || latest.closed) return report(latest);
      throw error;
    }
  }
  async function live(r: Handoff, thread: string, input: Input, bound: { call?: string } = {}) {
    if (r.quarantine && !r.closed) throw new Error("Clearance refused." + quarantineNote(r));
    if (r.args.attempt !== input.attempt || !r.workflowId || r.closed || r.outcome || r.ownerStopped)
      throw new Error("Wait read-only for a current, bound Loop submission.");
    const h = await stockFor(r).history(r.workflowId);
    const call = assertLive(r, h, thread, input.phase);
    bound.call = call.id;
    const index = h.calls.findIndex((c) => c.id === call.id);
    const earlierSamePhase = h.calls.slice(0, index).filter((c) => c.phase === input.phase);
    return { call, index, calls: h.calls, run: h.run, replacement: earlierSamePhase.at(-1) };
  }
  // Stock can replace a failed worker or call on its own. Loop never grants write authority to that
  // replacement: only an explicit owner resume starts a fresh delivery after settlement.
  async function replacementGate(r: Handoff, runId: string, call: StockCall, calls: StockCall[], thread: string) {
    if (call.providerRetryAttempts)
      throw new Error("Stock recorded a provider retry for call " + call.id +
        ". Only an explicit owner resume after settlement can continue.");
    const listed = await listWorkers(r);
    if (!listed.some(worker => worker.id === thread))
      throw new Error("Worker inventory does not include caller " + thread + " in run " + runId + " for call " + call.id);

    const bindings = [
      ...calls.map(call => ({ run: runId, call: call.id, child: call.childThreadId })),
      ...r.writerEvidence.grants,
      ...(r.acceptances ?? []),
    ];
    const knownRuns = new Set([r.predecessor, ...(r.continuation?.runs ?? []), ...bindings.map(binding => binding.run)]);
    for (let offset = 0; offset < listed.length; offset += 200) {
      const batch = listed.slice(offset, offset + 200);
      const requested = new Set(batch.map(worker => worker.id));
      const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({
        pluginId: "workflows", threadIds: [...requested],
      });
      const byId = new Map<string, (typeof threads)[number]["metadata"]>();
      for (const { threadId, metadata } of threads) {
        if (!requested.has(threadId) || byId.has(threadId))
          throw new Error("Conflicting stock worker metadata for " + threadId + " in run " + runId + " for call " + call.id);
        byId.set(threadId, metadata);
      }
      for (const { id, lifecycleOwnerThreadId: owner } of batch) {
        const metadata = byId.get(id);
        const { runId: workerRun, callId: workerCall, originThreadId } = metadata ?? {};
        const known = bindings.filter(binding => binding.child === id || binding.call === workerCall);
        if (id === thread) {
          // The exact live call already identifies the caller, even if stock omits its metadata.
          const expected = { workflowWorker: 1, originThreadId: r.owner, runId, callId: call.id };
          if (owner !== r.owner || known.some(binding => binding.run !== runId || binding.call !== call.id) ||
              Object.entries(expected).some(([key, value]) => metadata?.[key] !== undefined && metadata[key] !== value))
            throw new Error("Conflicting stock identity for caller " + id + " in run " + runId + " for call " + call.id);
          continue;
        }
        const currentBinding = known.find(binding => binding.run === runId);
        if (workerRun === runId || currentBinding)
          throw new Error("Stock attributed another worker (" + id + ") to run " + runId +
            ", call " + (currentBinding?.call ?? workerCall ?? "(unknown)") +
            ". Only an explicit owner resume after settlement can continue.");
        const knownRun = typeof workerRun === "string" && knownRuns.has(workerRun);
        if (owner?.trim() && owner !== r.owner && !known.length && !knownRun &&
            (originThreadId === undefined || originThreadId === owner)) continue;
        if (owner !== r.owner || metadata?.workflowWorker !== 1 || originThreadId !== owner ||
            typeof workerRun !== "string" || !workerRun.trim() || typeof workerCall !== "string" || !workerCall.trim() ||
            known.some(binding => binding.run !== workerRun || (binding.child === id && binding.call !== workerCall)))
          throw new Error("Missing or conflicting stock identity for worker " + id +
            " in run " + (known[0]?.run ?? workerRun ?? "(unknown)") +
            " for call " + (known[0]?.call ?? workerCall ?? "(unknown)"));
      }
    }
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
    const rechecks: Partial<Record<keyof Rechecks, { verdict: string; repairs: string[] }>> = {};
    for (const checker of ["Review", "Verify"] as const) {
      const recheck = open?.[checker];
      if (!recheck) continue;
      entries.set(acceptanceKey(recheck.verdict), recheck.verdict);
      for (const repair of recheck.repairs) entries.set(acceptanceKey(repair), repair);
      rechecks[checker] = { verdict: acceptanceKey(recheck.verdict), repairs: recheck.repairs.map(acceptanceKey) };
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
    const answers = open && (r.args.answers ?? []).map(answer => {
      const source = r.decisionSources?.[answer.id];
      if (!source) return answer;
      includeDecisionAcceptances(answer.id, source);
      return { id: answer.id, answer: answer.answer, kind: answer.kind, planRevision: answer.planRevision, ...source };
    });
    for (const { revision: link } of entries.values()) {
      if (link?.firstBlock && !entries.has(link.firstBlock))
        includeDecisionAcceptances(link.id, { firstBlock: link.firstBlock });
    }
    return {
      accepted: Array.from(entries, ([key, { phase, run, attempt, call, child, acceptanceId, fingerprint, meaning,
        result, requested, blocker, revision: link, pendingDecisionId }]) => {
        let context: typeof blocker | { kind: string; [key: string]: unknown } = blocker;
        if (link?.source === "requested")
          context = { kind: "revision", fromRequest: key, ...(link.firstBlock && { firstBlock: link.firstBlock }) };
        else if (link?.source === "review" && blocker?.kind === "decision")
          context = { kind: "decision", decisionId: link.id, fromReview: key };
        else if (link?.source === "blocker" && link.firstBlock && blocker)
          context = { ...blocker, firstBlock: link.firstBlock };
        else if (link && !link.source)
          context = { kind: "revision", revisionId: link.id };
        else if (pendingDecisionId)
          context = { ...blocker, kind: "decision", decisionId: pendingDecisionId };
        return { phase, run, attempt, call, child, ...(acceptanceId && { acceptanceId }), fingerprint, result,
          match: { meaning: meaning !== undefined && meaning === current.meaning, full: fingerprint === current.full },
          ...(requested && { requested }), ...(context && { blocker: context }) };
      }),
      evidence: Object.fromEntries(latest.map(([phase, entry]) => [phase, acceptanceKey(entry)] as const)),
      ...(open && { rechecks, answers }),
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
  // stock attributes to the current call can leave a record, one per call, and it confers nothing.
  async function phase(thread: string, input: Input) {
    const bound: { call?: string } = {};
    try {
      return await phaseStep(thread, input, bound);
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
            if (!(conflict instanceof Error && conflict.message.startsWith("Loop evidence changed concurrently"))) throw conflict;
          }
      }
      throw error;
    }
  }
  async function phaseStep(thread: string, input: Input, bound: { call?: string }) {
    const { action, phase: stage } = input;
    const r = records.get(input.handoff);
    const { call, calls, run, replacement } = await live(r, thread, input, bound);
    const opts = options(r);
    const source = r.skills[stage as SkillPhase];
    if (stage in phaseSkills && !source) throw new Error("Missing installed skill selection for " + stage);
    const blockedDecision = decisionBlockingAttempt(r);
    if (blockedDecision && (action === "begin" || action === "opened"))
      throw new Error("Owner decision or independent plan review pending: " + blockedDecision.id + ". " + blockedDecision.evidence);
    if (action === "begin") {
      if (replacement)
        throw new Error("Stock created a replacement " + replacement.phase + " call " + replacement.id +
          " without Loop authorization. Only an explicit owner resume after settlement can continue.");
      await replacementGate(r, run.id, call, calls, thread);
      const directVerify = !!r.args.verifyCheckpoint;
      const firstDirectVerify = stage === "Verify" && directVerify && initialVerifyGrant(r, call.id);
      let predecessor: Acceptance | undefined;
      let predecessorCall: StockCall | undefined;
      if (firstDirectVerify) {
        if (!r.predecessor) throw new Error("Missing bound predecessor for Verify-only clearance.");
        const chain = await releaseProof(r, r.predecessor);
        const checkpoint = verifyRetryCheckpoint(r, chain);
        if (!isDeepStrictEqual(checkpoint, r.args.verifyCheckpoint))
          throw new Error("Stock predecessor history differs from the reserved Verify checkpoint.");
        if (pendingRevision(r) || r.args.rechecks?.Review || !r.admitted.identity)
          throw new Error("Verify-only clearance requires the pinned change directory and an independently cleared Review.");
      } else if (r.submission?.reason === "advance" && !r.clearance) {
        predecessor = r.predecessor ? currentAcceptance(r, r.predecessor) : undefined;
        if (!predecessor) throw new Error("Missing saved predecessor acceptance for " + stage + " clearance.");
        const [{ history, args }] = await releaseProof(r, predecessor.run);
        predecessorCall = settledAcceptanceCall(history, predecessor);
        if (args.attempt !== predecessor.attempt || !predecessorCall)
          throw new Error("Stock predecessor call conflicts with the saved predecessor acceptance for " + stage + " clearance.");
      } else {
        await checkProcesses(r);
      }
      const before = await host.call("snapshot", r.workspace, opts);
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
        requireScopeAnswer(r, before, revisionAllowed);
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
          (r.applied
            ? before.meaning !== r.reviewed.meaning || before.mainSpecs !== r.reviewed.mainSpecs
            : before.full !== r.reviewed.full)
        )
          throw new Error("Reviewed inputs changed. Resume for independent Review.");
      }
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
      const final = await live(r, thread, input);
      if (final.call.id !== call.id || final.call.providerRetryAttempts !== call.providerRetryAttempts)
        throw new Error("Stock call or retry evidence changed during clearance.");
      if ((await host.call("snapshot", r.workspace, opts)).full !== before.full)
        throw new Error("Inputs changed during " + stage + " clearance.");
      if (predecessorCall && predecessor) {
        const permission = await nativePermission(predecessorCall, predecessor.child);
        if (permission) throw new Error(permission);
      }
      const evidence = stage === "Archive" ? clearanceEvidence(r, before)
        : clearanceEvidence(r, before, outstandingRechecks(r, { calls: final.calls }));
      if (r.clearance?.call === call.id && r.clearance.child === thread) {
        records.current(r);
        if (before.full !== r.clearance.before.full && !r.intent)
          throw new Error("Inputs changed after clearance. Inspect this call before retrying.");
      } else {
        records.update(r, (v) => {
          const grants = v.writerEvidence.grants;
          if (!grants.some(w => w.run === v.workflowId && w.call === call.id && w.child === thread))
            grants.push({ run: v.workflowId!, attempt: v.args.attempt, call: call.id, child: thread, phase: stage });
          v.clearance = { child: thread, phase: stage, call: call.id, before };
          delete v.beginRefusal;
          if (approved) v.approved ??= approved;
        });
      }
      const current = records.get(r.id);
      return {
        clearance: true,
        phase: stage,
        ...evidence,
        instruction: "The accepted list contains the original outcomes. The evidence map identifies the latest outcome per phase. Resolve outcome references to acceptanceId when present, otherwise to call." +
          (stage === "Archive" ? "" : " Rechecks identify outstanding checker findings and repairs. For decisions and revisions, fromRequest points to an accepted request, fromBlocker points to an observed blocker, and fromReview points to an accepted Review outcome. A linked answer can carry an independent stock error directly. A finding records drift observed outside an accepted outcome. Use the recorded owner answers in order."),
        ...(stage !== "Archive" && {
          ...(current.approved && (stage === "Review" || stage === "Revise") && { approved: current.approved }),
        }),
        skill: source,
        findings: review?.findings ?? [],
        ...(review && { requirements: review.requirements }),
        ...(r.interrupted && { interrupted: r.interrupted }),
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
      if ((await host.call("snapshot", r.workspace, opts)).full !== c.before.full)
        throw new Error("Inputs changed before phase work. Repeat the independent check.");
      await checkPlanningRoot(r);
      records.update(r, (v) => {
        v.clearance!.opened = true;
        if (stage === "Apply") v.started = true;
      });
      return { accepted: true, skill: { path: source.path, content } };
    }
    if (source && !c.opened && !(action === "result" && input.result?.destination === "escalate"))
      throw new Error("Open the selected installed skill before phase work.");
    if (stage === "Archive") {
      if (action === "observe" && r.intent) {
        records.current(r);
        return { accepted: true, observed: true,
          instruction: "Archive is pending full writer settlement. The owning parent runs bb openspec-loop status " + r.id + " --json." };
      }
      if (r.intent && !(action === "result" && input.result?.destination === "escalate"))
        throw new Error("Recorded intent requires read-only observation or an escalation result.");
      if (!r.assessed || !r.verified) throw new Error("Missing verification evidence.");
      if (action === "observe") {
        if ((await host.call("snapshot", r.workspace, opts)).full !== r.verified.full)
          throw new Error("Fresh clean Verify is required.");
        if (!isDeepStrictEqual(records.get(r.id), r))
          throw new Error("Archive state changed during observation. Repeat begin.");
        return { nextAction: archiveNextAction(r), reason: "Observation requires a recorded archive intent." };
      }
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
        await live(r, thread, input);
        const identity = await host.call("processIdentity", input.pid, opts);
        records.reserve(r, assessed, input.pid, generation, identity);
        return { invocation: assessed.invocation };
      }
    }
    if (action !== "result" || !input.result) throw new Error("Unexpected phase operation.");
    const running = await listBackgroundTasks(thread).catch(() => []);
    if (running.length) {
      records.current(r);
      return { accepted: false, correction: {
        action: "result" as const,
        tasks: running.map(({ itemId, description }) => ({ id: itemId, description })),
        instruction: "Your background tasks are still running, so no result was recorded. Wait for them to exit inside this call, or stop them, then submit action result again in this same worker and call. If you stopped a task you could not wait for, return escalate and name it.",
      } };
    }
    const result = input.result;
    checkVerdict(stage, result);
    if (input.decision && result.destination !== "escalate")
      throw new Error("Record a scope decision only with an escalate result.");
    if (input.processes?.length && result.destination !== "escalate")
      throw new Error("Record pending processes only with an escalate result.");
    const after = await host.call("snapshot", r.workspace, opts);
    if (stage === "Verify" && !blockedDecision && !!r.args.verifyCheckpoint && initialVerifyGrant(r, call.id))
      verifyRetryInputs(r, after, r.args.verifyCheckpoint?.fingerprint);
    if ((stage === "Verify" || stage === "Review") && c.before.full !== after.full)
      throw new Error("The checked inputs changed during " + stage);
    let observation: Acceptance["blocker"];
    let reviewUnavailable = false;
    if (!blockedDecision && stage === "Review" && result.destination !== "escalate") {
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
    if (permission) observation = { kind: "permission", evidence: permission };
    const drift = stage === "Apply" && !blockedDecision ? scopeChange(r, after) : undefined;
    let requestedDecision: Pick<OwnerDecision, "kind" | "question" | "evidence" | "consequence" | "planRevision"> | undefined;
    if (blockedDecision) {
      observation = { kind: blockedDecision.planRevision ? "revision" : "decision", evidence: blockedDecision.evidence };
    } else if (!permission) {
      if (drift) {
        observation = { kind: "revision", evidence: drift.evidence };
        requestedDecision = drift;
      } else if (result.destination === "escalate" && input.decision) {
        if (input.decision.kind === "permission") {
          observation ??= { kind: "permission", evidence: input.decision.evidence };
        } else requestedDecision = input.decision;
      }
    }
    const guard = r.interrupted?.phase === "Revise" ? r.interrupted.before ?? r.interrupted.trusted ?? c.before : c.before;
    if (
      stage === "Revise" &&
      (after.implementation !== guard.implementation || after.mainSpecs !== guard.mainSpecs)
    )
      throw new Error("Planning changed the implementation or canonical specs.");
    let assessed: Handoff["assessed"];
    if (stage === "Verify" && result.destination === "next" && !observation) {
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
    if (stage === "Archive" && result.destination !== "escalate")
      throw new Error("Archive success requires confirmed disk evidence.");
    if ((await host.call("snapshot", r.workspace, opts)).full !== after.full)
      throw new Error("Inputs changed while recording phase evidence.");
    const final = await live(r, thread, input);
    if (!permission && !blockedDecision) {
      const latePermission = await nativePermission(final.call, thread);
      if (latePermission) {
        observation = { kind: "permission", evidence: latePermission };
        requestedDecision = undefined;
        assessed = undefined;
      }
    }
    const checked = stage === "Review" || stage === "Verify" ? r.progress?.[stage] : undefined;
    const stalled = (stage === "Review" || stage === "Verify") && result.destination === "iterate" &&
      permitsCheckerFinding(observation) &&
      ((!!checked?.repaired && checked.fingerprint === after.full) || (checked?.rounds ?? 0) + 1 >= autoRounds);
    if (stalled) observation ??= { kind: "checker-progress", evidence: checked?.repaired && checked.fingerprint === after.full
      ? "The checker reported findings again on unchanged inputs after repair."
      : "The checker reached the limit of " + autoRounds + " rounds." };
    if (requestedDecision) observation ??= { kind: requestedDecision.planRevision ? "revision" : "decision",
      evidence: requestedDecision.evidence };
    const stopped = stalled || reviewUnavailable || result.destination === "escalate" ||
      (!!observation && (observation.kind !== "native-review" || result.destination === "next"));
    records.update(r, (v) => {
      const previous = v.acceptances ?? [];
      const acceptanceId = previous.some(entry => entry.call === call.id) ? randomUUID() : undefined;
      const key = acceptanceId ?? call.id;
      let revisionLink: Acceptance["revision"];
      if (requestedDecision) {
        const id = randomUUID();
        v.decision = { ...requestedDecision, id };
        (v.decisionSources ??= {})[id] = drift
          ? { fromBlocker: key, question: drift.question, consequence: drift.consequence }
          : { fromRequest: key };
        revisionLink = { id, source: drift ? "blocker" : "requested" };
      }
      const latest = {
        fingerprint: after.full,
        phase: stage,
        child: thread,
        call: call.id,
        ...(acceptanceId && { acceptanceId }),
        attempt: r.args.attempt,
        result,
        at: Date.now(),
        ...(observation && { blocker: observation }),
        ...(stopped && { stop: true as const }),
      };
      v.latest = latest;
      const { at: _at, ...acceptance } = {
        ...latest, run: v.workflowId!, meaning: after.meaning,
        ...(input.decision && { requested: input.decision }),
        ...(revisionLink && { revision: revisionLink }),
        ...(v.decision && observation?.kind === "decision" && { pendingDecisionId: v.decision.id }),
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
        [stage]: { attempt: r.args.attempt, call: call.id, ...(acceptanceId && { acceptanceId }),
          result, meaning: after.meaning, full: after.full },
      };
      const dedupe = (entries: ProcessEntry[]) => {
        const seen = new Map<string, ProcessEntry>();
        for (const entry of entries) seen.set(entry.pid + "\0" + (entry.label ?? ""), entry);
        return [...seen.values()];
      };
      if (input.processes?.length) {
        const writer = v.writerEvidence.grants.find(w =>
          w.run === v.workflowId && w.call === c.call && w.child === c.child);
        if (!writer) throw new Error("Missing clearance witness for process report.");
        writer.processes = dedupe([...(writer.processes ?? []), ...(c.processes ?? []), ...input.processes]);
        v.clearance!.processes = writer.processes;
      }
      if ((stage === "Apply" && result.destination === "next" && !observation) ||
          (stage === "Review" && result.destination !== "escalate" && !stopped && v.interrupted?.phase === "Review"))
        delete v.interrupted;
      if (stage === "Revise" && result.destination === "next" && !observation && v.args.revisionId)
        v.revisedDecision = v.args.revisionId;
      if (stage === "Review" && result.destination === "next" && !observation) {
        if (v.args.revisionId) v.reviewedDecision = v.args.revisionId;
        v.reviewed = after;
        delete v.applied;
      }
      if (stage === "Apply" && result.destination === "next" && !observation) v.applied = after;
      if (assessed) {
        v.verified = after;
        v.checks = result.checks;
        v.assessed = assessed;
      }
      const referenced = new Set(Object.values(v.decisionSources ?? {}).flatMap(decisionAcceptances));
      for (const entry of [...previous, acceptance]) {
        if (entry.revision?.firstBlock) referenced.add(entry.revision.firstBlock);
      }
      const kept = previous.filter(entry => entry.call !== call.id || blockedDecision || referenced.has(acceptanceKey(entry)))
        .map(entry => entry.call === call.id ? { ...entry, superseded: true as const } : entry);
      const history = [...kept, acceptance];
      const latestKeys = new Set(Object.values(v.evidence).map(acceptanceKey));
      v.acceptances = history.filter((entry, index) => index >= history.length - acceptanceKeep ||
        referenced.has(acceptanceKey(entry)) || latestKeys.has(acceptanceKey(entry)));
    });
    return { accepted: true };
  }
  return {
    start,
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
      const runId = stoppedRun(r);
      let reply: unknown;
      const onReply = (v: unknown) => { reply = v; };
      const settled = r.cancellation ? await reconcileCancellation(r, onReply) : runId ? await cancelRun(r.id, runId, r, onReply) : records.get(r.id);
      const stock = reply && typeof reply === "object" && !Array.isArray(reply) ? reply : {};
      return { ...stock, ...await report(settled) };
    },
    answer(owner: string, id: string, attempt: string, decisionId: string, answer: string) {
      const r = records.owner(owner, id);
      if (r.closed || r.outcome || r.args.attempt !== attempt || r.decision?.id !== decisionId || r.decision.answer)
        throw new Error("Stale owner decision.");
      records.update(r, (v) => {
        v.decision!.answer = answer;
        v.answers = ownerAnswers(v);
      });
      return { accepted: true };
    },
    async resolve(owner: string, id: string, intentId: string, observation: string) {
      const resolved = await exclusiveSettlement(id, async () => {
        const r = records.owner(owner, id);
        if (r.closed && r.decision?.id === intentId && r.decision.answer === observation && r.inspection?.observation === observation)
          return report(r);
        if (r.closed || r.outcome || !r.intent || r.intent.id !== intentId || !observation || r.inspection?.observation !== observation)
          throw new Error("Inspect the exact open and unconfirmed intent and disk observation first.");
        await intentProof(r, true);
        const current = await host.call("observe", { intent: r.intent }, options(r));
        if (!isDeepStrictEqual(current, r.inspection))
          throw new Error("Observed disk changed since inspection.");
        await intentProof(r, true);
        if (await ownerState(r.owner) !== "live") throw new Error("The owning parent is no longer live; the holds stay.");
        records.resolve(r, intentId, observation);
      });
      return resolved ?? status(owner, id);
    },
  };
}
