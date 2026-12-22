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
  type MissingExitException,
  type VerifyCheckpoint,
  type Request,
  type Writer,
  type AutomaticStep,
  type Dispatch,
  type RunStep,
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
import { checkDispatches, checkRepairs, classifyFailure, failedCallTurn, failureCause, lifecycleWitnesses, recheckDeclines, Settling, settlingCause, workerEvents, workerLifecycle } from "./worker-settlement.ts";
import { workflowSource } from "./workflow.ts";
import { preferences, type PhasePreferences } from "./phase-preferences.ts";
import { phases } from "./phases.ts";
import { closeoutRows } from "./closeout.ts";
import { adviseRecovery, recoveryDelays, recoverySummary } from "./recovery-summary.ts";
import { resolveWorkerPreferences } from "./worker-preferences.ts";

const prose = z.string().regex(/\S/);
const finding = z.object({ location: prose, evidence: prose, expected: prose });
export const verdict = z.object({
  kind: z.enum(["done", "clean", "findings", "blocked"]),
  findings: z.array(finding),
  checks: z.array(z.string()),
  evidence: prose,
  retryable: z.boolean().optional(),
  scope: z.enum(["within-scope", "beyond-scope"]).optional(),
  scopeReason: prose.optional(),
});
const decision = z.object({
  kind: z.enum(["routine", "scope", "permission"]),
  question: prose,
  evidence: prose,
  consequence: prose,
  planRevision: z.boolean(),
}).refine(value => !value.planRevision || value.kind === "scope", "A plan revision requires a scope decision.");
export const phaseInput = z.object({
  action: z.enum(["begin", "opened", "result", "observe", "archive-info", "authorize"]),
  handoff: z.string(),
  attempt: z.string(),
  phase: z.enum(phases),
  roots: z.array(z.string()).optional(),
  unrestricted: z.boolean().optional(),
  result: verdict.optional(),
  processes: z.array(z.string()).optional(),
  decision: decision.optional(),
  pid: z.number().int().min(2).optional(),
});
type Input = z.infer<typeof phaseInput>;
type Verdict = z.infer<typeof verdict>;
type BackgroundActivity = { label: string; count: number; matches: (taskType: string) => boolean };
type MissingExitEvidence = Omit<MissingExitException, "riskAcceptance" | "acceptedAt">;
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
const retryWindow = 10 * 60_000;
const autoRevisionLimit = 2;
const retryStages = new Set(["Review", "Revise", "Apply", "Verify"]);
type StockCall = History["calls"][number];
type VerdictLike = {
  kind?: unknown; findings?: unknown; checks?: unknown; evidence?: unknown;
  scope?: unknown; scopeReason?: unknown; reroute?: unknown; retryable?: unknown;
};
function asVerdict(value: unknown): VerdictLike | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as VerdictLike : undefined;
}
// A step lists the run, call and worker identifiers that were observed and names the rest in `missing`.
function runStep(step: Omit<RunStep, "run" | "call" | "worker" | "missing">,
    ids: { run?: string; call?: string; worker?: string; request?: string }): RunStep {
  const missing = (["run", "call", "worker"] as const).filter(key => !ids[key]);
  return { ...step, ...(ids.run && { run: ids.run }), ...(ids.call && { call: ids.call }),
    ...(ids.worker && { worker: ids.worker }), ...(ids.request && { request: ids.request }),
    ...(missing.length && { missing }) };
}
function retryReason(r: Handoff, retry: StockCall) {
  return retry.status === "failed"
    ? "Call " + retry.id + " failed in stock: " + (retry.error ?? "no error recorded")
    : "Call " + retry.id + " reported blocked: " + String((r.latest?.result as { evidence?: string } | undefined)?.evidence);
}
// One stock call is one dispatch, so worker and request are facts a later read adds, not part of its identity.
// Only provider retries share a call, and they differ by request; one saved without a request is upgraded in place.
function sameDispatch(a: Dispatch, b: Dispatch) {
  if (a.kind !== b.kind || a.run !== b.run || a.call !== b.call) return false;
  return a.kind !== "provider-retry" || !a.request || !b.request || a.request === b.request;
}
// Every retry dispatch the bound run's history shows, from the run's calls alone. Loop's clearance is a
// separate fact, so a replacement that failed before any worker was cleared is still listed.
function observeDispatches(r: Handoff, h: History): Dispatch[] {
  const found: Dispatch[] = [];
  const cleared = (call: StockCall) => r.writerEvidence.grants.some(g => g.run === h.run.id && g.call === call.id);
  for (const [index, call] of h.calls.entries()) {
    const entry = (kind: Dispatch["kind"], failure?: string | null): Dispatch => {
      const missing = (["call", "worker", "request"] as const).filter(key => key === "request" || !(key === "call" ? call.id : call.childThreadId));
      return { kind, run: h.run.id, call: call.id, ...(call.childThreadId && { worker: call.childThreadId }),
        ...(missing.length && { missing }), ...(failure && { failure }),
        cleared: cleared(call), completed: terminal(call.status) };
    };
    const retry = retriedCall(h.calls, index, r);
    if (retry) found.push(entry(retry.status === "failed" ? "stock-replacement" : "loop-retry",
      call.status === "failed" ? call.error ?? h.run.error ?? "no error recorded" : undefined));
    if (call.providerRetryAttempts) found.push(entry("provider-retry", call.status === "failed" ? call.error : undefined));
  }
  return found;
}
// A call is a retry when the call just before it in the run has the same phase and either
// failed or carries Loop's accepted retryable block. Nothing the worker reports takes part.
function retriedCall(calls: StockCall[], index: number, r: Handoff): StockCall | undefined {
  const call = calls[index];
  const previous = calls[index - 1];
  if (!call || !previous || previous.phase !== call.phase || !retryStages.has(call.phase ?? "")) return undefined;
  if (previous.status === "failed") return previous;
  const accepted = r.latest?.call === previous.id ? r.latest : r.acceptances?.find(a => a.call === previous.id && !a.superseded);
  if (previous.status !== "succeeded" || !accepted?.retryable || !r.workflowId ||
      acceptanceMismatch(r, r.args, r.workflowId, previous, accepted))
    return undefined;
  return previous;
}
// The entry checkpoint binds until Loop grants the first clearance of this bound attempt, however many failed calls came before.
function initialVerifyGrant(r: Handoff, call: string) {
  const first = r.writerEvidence.grants.find(w => w.run === r.workflowId && w.attempt === r.args.attempt);
  return !first || first.call === call;
}
// Direct Verify attempts run Verify, then optional repair rounds, then Archive. A retry repeats a phase.
const verifyEntryNext: { [phase: string]: string[] } = {
  "": ["Verify"], Verify: ["Verify", "Apply", "Archive"], Apply: ["Apply", "Verify"], Archive: [],
};
function verifyEntryPhases(phases: (string | null)[]) {
  let last = "";
  for (const phase of phases) {
    if (!phase || !verifyEntryNext[last]?.includes(phase)) return false;
    last = phase;
  }
  return true;
}
const reconcileBatch = 10;
const reconcileTimeout = 120_000;
const reconcileRetry = 60_000;
// A failed Verify and its automatic retry count as one failed Verify disposition.
function failedVerifyTail(calls: StockCall[]) {
  const failed = (call: StockCall | undefined) => call?.phase === "Verify" && call.status === "failed";
  return failed(calls.at(-1)) && failed(calls.at(-2)) ? 2 : 1;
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
  if (result.retryable !== undefined && result.kind !== "blocked")
    throw new Error("A retry request requires a blocked verdict.");
  if (result.kind === "blocked") return;
  if (phase === "Review" || phase === "Verify") {
    if (result.kind === "findings" && result.findings.length) return;
    if (result.kind === "clean" && !result.findings.length) return;
  } else if (result.kind === "done" && !result.findings.length) return;
  throw new Error(
    "Invalid " +
      phase +
      " verdict: supply located findings or a clean checker verdict with no findings.",
  );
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
      if (result?.kind === "clean") delete open[stage];
      if (result?.kind === "findings") open[stage] = { verdict: accepted, repairs: [] };
    } else if (result?.kind === "done") open[stage === "Apply" ? "Verify" : "Review"]?.repairs.push(accepted);
  }
  return open;
}

// An automatic revision is progress Loop records. It has no answer and never waits for the owner.
const awaitingOwner = (decision: Handoff["decision"]) => !!decision && !decision.answer && !decision.automatic;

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

function exceptionForWorker(recovery: MissingExitEvidence | undefined, run: string, call: string, worker: string) {
  return recovery?.run === run && recovery.call === call && recovery.worker === worker ? recovery : undefined;
}

function settledWorker(status: string, display: string | undefined, archivedAt: number | null | undefined,
  recovery: MissingExitEvidence | undefined, failed = false) {
  if (recovery) return archivedAt === recovery.archiveTime &&
    ((status === "idle" && display === "idle") || (status === "error" && display === "error"));
  return (status === "idle" && display === "idle") || (failed && status === "error" && display === "error");
}

const activeWorker = (status: string, display: string | undefined) =>
  status === "running" || status === "active" || display === "running" || display === "active";

function workerEventDigest(events: Awaited<ReturnType<typeof workerEvents>>) {
  return createHash("sha256").update(JSON.stringify(lifecycleWitnesses(events))).digest("hex");
}

function missingExitWitness(events: Awaited<ReturnType<typeof workerEvents>>, command: string, cwd: string) {
  const completions = events.filter(event => event.type === "item/completed" &&
    event.data.item.type === "commandExecution" && event.data.item.id === command);
  const [completion] = completions;
  if (completions.length !== 1 || completion.type !== "item/completed" || completion.scope.kind !== "turn" ||
      completion.data.item.type !== "commandExecution" || completion.data.item.status !== "interrupted" ||
      completion.data.item.exitCode !== undefined || completion.data.item.cwd !== cwd ||
      !completion.data.item.command?.trim()) return;

  const session = completion.data.providerThreadId;
  const commandLine = completion.data.item.command;
  const turn = completion.scope.turnId;
  if (!session) return;
  const starts = events.filter(event => event.type === "item/started" &&
    event.data.item.type === "commandExecution" && event.data.item.id === command &&
    event.data.providerThreadId === session && event.scope.kind === "turn" && event.scope.turnId === turn);
  const [start] = starts;
  const tasks = events.filter(event => event.type === "item/backgroundTask/completed" &&
    event.data.item.type === "backgroundTask" && event.data.item.taskType === "local_bash" &&
    event.data.item.parentToolCallId === command && event.data.item.taskStatus === "stopped");
  const failedTurns = events.filter(event => event.type === "turn/completed" && event.data.status === "failed" &&
    event.data.providerThreadId === session && isDeepStrictEqual(event.scope, completion.scope));
  const [task] = tasks;
  if (starts.length !== 1 || tasks.length !== 1 || failedTurns.length !== 1 ||
      start.type !== "item/started" || start.data.item.type !== "commandExecution" ||
      start.seq >= completion.seq || start.data.item.cwd !== cwd || start.data.item.command !== commandLine ||
      task.type !== "item/backgroundTask/completed" || task.data.item.type !== "backgroundTask" ||
      task.data.providerThreadId !== session || task.seq <= completion.seq || !task.data.item.familyId?.trim()) return;

  return {
    commandSequence: completion.seq,
    execFamily: task.data.item.familyId,
    observations: {
      commandLine, cwd, providerSession: session, turn,
      commandStartSequence: start.seq, interruptedSequence: completion.seq,
      linkedTask: task.data.item.id, taskStopSequence: task.seq, failedTurnSequence: failedTurns[0].seq,
    },
  };
}

function checkExceptionHistory(r: Handoff, history: History, recovery: MissingExitEvidence) {
  const { run } = history;
  const args = historicalArgs.safeParse(run.args).data;
  const call = history.calls.at(-1);
  if (recovery.recordedExitCode !== null || (r.missingExitException && !r.missingExitException.riskAcceptance?.trim()) || !args ||
      args.handoff !== r.id || args.change !== r.request.change || args.attempt !== recovery.attempt ||
      !sameWorkspace(args.workspace, r.workspace) || run.id !== recovery.run || run.sourceHash !== recovery.sourceHash ||
      run.originThreadId !== r.owner || run.environmentId !== r.environmentId || run.projectId !== r.projectId ||
      run.status !== "failed" || run.phase !== "Verify" || (run.error ?? null) !== recovery.runError ||
      call?.id !== recovery.call || call.status !== "failed" || call.phase !== "Verify" || call.source !== "live" ||
      call.childThreadId !== recovery.worker || (call.error ?? null) !== recovery.callError)
    throw new Error("Missing-exit exception conflicts with the original failed Verify history.");
}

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
  entry: z.enum(["revise", "review", "reconcile", "verify"]),
  coordinatorVersion: z.literal(1).optional(),
  verifyCheckpoint: z.object({ fingerprint: z.string().min(1), historyDigest: z.string().min(1) }).optional(),
});
type SettlementArgs = z.infer<typeof historicalArgs>;

function evidenceDigest(value: unknown) {
  const json = JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]]))
    : item);
  return createHash("sha256").update(json).digest("hex");
}

type AcceptedPhase = NonNullable<Handoff["latest"]>;
type TransportArgs = Pick<Submission, "handoff" | "attempt">;
// Only these fields route a full run. They are derived from the saved acceptance, never from worker text.
function routingFields(accepted: AcceptedPhase) {
  const result = accepted.result as { kind: string };
  return { kind: result.kind, ...(accepted.retryable && { retryable: true as const }),
    ...(accepted.reroute && { reroute: accepted.reroute }), ...(accepted.stop && { stop: true as const }) };
}
// The receipt covers the whole saved acceptance and the call's identity. It transports identity, never authority:
// only an already saved acceptance can produce or validate it.
function phaseReceipt(r: Pick<Handoff, "id">, args: TransportArgs, run: string, accepted: AcceptedPhase) {
  const route = routingFields(accepted);
  const digest = evidenceDigest({ version: 3, handoff: r.id, attempt: args.attempt, run,
    call: accepted.call, worker: accepted.child, phase: accepted.phase,
    fingerprint: accepted.fingerprint, result: accepted.result, blocker: accepted.blocker, requested: accepted.requested, route });
  // One opaque token: kind, routing flags (t retry, r revise, s stop) and the digest. Stock decodes the route from it only.
  const flags = (route.retryable ? "t" : "") + (route.reroute ? "r" : "") + (route.stop ? "s" : "");
  return { receipt: "loop-rc-v2:" + route.kind + ":" + flags + ":" + digest };
}
function acceptanceMismatch(r: Pick<Handoff, "id">, args: TransportArgs, run: string,
  call: StockCall, accepted: AcceptedPhase): string | undefined {
  if (args.handoff !== r.id || args.attempt !== accepted.attempt || call.id !== accepted.call ||
      call.childThreadId !== accepted.child || call.phase !== accepted.phase || call.source !== "live" ||
      (call.runId !== undefined && call.runId !== run)) return "identity";
  if (accepted.phase !== "Archive")
    return isDeepStrictEqual(call.result, phaseReceipt(r, args, run, accepted)) ? undefined : "receipt";
  // Archive forwards Loop's workflowResult unchanged.
  return isDeepStrictEqual(call.result, accepted.result) ? undefined : "result";
}

function verifyRetryCheckpoint(r: Handoff, chain: { history: History; args: SettlementArgs }[]): VerifyCheckpoint {
  const accepted = r.latest;
  if (!accepted || accepted.phase !== "Apply" || accepted.fingerprint !== r.applied?.full ||
      verdict.safeParse(accepted.result).data?.kind !== "done")
    throw new Error("Verify-only resume requires an accepted Apply checkpoint and no later accepted verdict.");
  const appliedIndex = chain.findIndex(({ args }) => args.attempt === accepted.attempt);
  if (appliedIndex < 0) throw new Error("The accepted Apply checkpoint is missing from stock history.");
  const appliedCalls = chain[appliedIndex].history.calls;
  const apply = appliedCalls.at(-1 - failedVerifyTail(appliedCalls));
  if (apply?.id !== accepted.call || apply.phase !== "Apply" || apply.source !== "live" ||
      apply.status !== "succeeded" || apply.childThreadId !== accepted.child ||
      (!!acceptanceMismatch(r, chain[appliedIndex].args, chain[appliedIndex].history.run.id, apply, accepted)))
    throw new Error("The prior stock Apply call differs from the accepted Apply checkpoint.");
  // Each successor binds the settled history it inherited from its predecessor.
  let historyDigest = evidenceDigest(accepted);
  for (let index = chain.length - 1; index >= 0; index--) {
    const { history, args } = chain[index];
    if (index > appliedIndex) {
      historyDigest = evidenceDigest([historyDigest, history]);
      continue;
    }
    const last = history.calls.at(-1);
    const submitted = history.run.args as Handoff["args"];
    if (!isDeepStrictEqual(submitted.answers ?? [], ownerAnswers(r)))
      throw new Error("Owner decisions changed. Use ordinary resume to deliver them.");
    // A confirmed deferral ends its stock run succeeded with a blocked result, so its failed Verify call qualifies too.
    if (history.run.status !== "failed" || history.run.phase !== "Verify" || last?.phase !== "Verify" ||
        last.status !== "failed" || last.source !== "live" || !last.childThreadId || last.result != null)
      throw new Error("Verify-only resume requires a failed live Verify call.");
    if (index === appliedIndex && (args.entry === "verify" || args.entry === "reconcile"))
      throw new Error("The accepted Apply is outside the stock implementation entry.");
    if (index < appliedIndex && (args.entry !== "verify" ||
        history.calls.length !== failedVerifyTail(history.calls) || !isDeepStrictEqual(submitted.prior, accepted.result) ||
        !isDeepStrictEqual(args.verifyCheckpoint, { fingerprint: accepted.fingerprint, historyDigest })))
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
  const firstPhase = { revise: "Revise", review: "Review", reconcile: "Archive", verify: "Verify" }[args.entry];
  if (args.entry === "verify" && !verifyEntryPhases(h.calls.map(call => call.phase)))
    throw new Error("Stock calls are outside the Verify-only phase sequence in run " + h.run.id);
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
    // A recovery reservation is rechecked just before the dispatch transaction. The expired path rechecked in completeUnbound.
    if (!expired && r.submission?.reason === "recovery" && r.submission.state === "reserved") {
      const why = await recoveryRefusal(r);
      if (why) return { ...await report(refuseRecovery(r), undefined, true), submissionDiagnostic: why };
    }
    // Every trigger passes this gate immediately before the dispatch transaction, so a refusal sends nothing and charges no slot.
    if (r.submission) {
      const why = await launchGate(r);
      if (why) {
        if (r.submission.reason === "recovery") return { ...await report(refuseRecovery(r), undefined, true), submissionDiagnostic: why };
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
      // A dispatched recovery slot is never refunded: the restored record keeps the current budget.
      if (rejection && predecessor) return {
        ...predecessor, missingExitException: r.missingExitException, rejectedResume: { attempt: r.args.attempt, diagnostic: rejection },
        ...(r.recoveryBudget && { recoveryBudget: r.recoveryBudget }),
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
  // The shared dispatch-time recheck of a recovery reservation: fresh eligibility of the retained predecessor, and the
  // inputs the reservation recorded. Undefined means the dispatch may proceed.
  async function recoveryRefusal(r: Handoff) {
    const before = r.submission?.predecessor;
    if (r.submission?.reason !== "recovery" || !before?.workflowId) return "A recovery reservation has no predecessor run.";
    try {
      const prior = await stockFor(r).history(before.workflowId, true);
      const now = await recoveryEligibility(before, prior, Date.now());
      if (now.kind !== "eligible")
        return "Recovery is no longer eligible: " + (now.kind === "ineligible" ? now.reason : "it is " + now.kind) + ".";
      const current = await host.call("snapshot", r.workspace, options(r));
      if (r.args.entry === "verify") verifyRetryInputs(r, current, r.args.verifyCheckpoint?.fingerprint);
      else if (r.submission.inputs && current.full !== r.submission.inputs.full)
        return "Inputs changed after the recovery was reserved.";
    } catch (error) {
      return "Recovery cannot be rechecked: " + String(error instanceof Error ? error.message : error);
    }
  }
  // Before the dispatch transaction a refusal restores the predecessor exactly, without the claimed budget slot.
  const refuseRecovery = (r: Handoff) => records.submission(r, v => ({ ...v.submission!.predecessor! }));
  // The one eligibility decision, always evaluated fresh from the exact worker, call and failed turn.
  async function recoveryEligibility(r: Handoff, h: History, now: number): Promise<
      { kind: "ineligible"; reason: string } | { kind: "scheduled"; dueAt: number } | { kind: "exhausted" } | { kind: "eligible"; dueAt: number }> {
    const no = (reason: string) => ({ kind: "ineligible" as const, reason });
    if (!r.args.recovery) return no("The handoff has no recovery policy");
    if (r.closed || r.staleRelease || r.ownerStopped || r.intent || r.outcome) return no("The handoff is closed, stopped or archiving");
    if (r.quarantine) return no("The handoff is quarantined (" + r.quarantine.reason + ")");
    if (awaitingOwner(r.decision)) return no("A decision is pending");
    if (!r.workflowId || h.run.id !== r.workflowId || !matches(r, h.run) || h.run.status !== "failed")
      return no("The bound run is not a completed run of this reservation");
    // A dispatched slot naming the bound run is only left there by stock's definitive rejection of its successor.
    if (r.recoveryBudget?.slots.some(s => s.dispatchedAt && s.run === h.run.id))
      return no("Stock rejected the automatic recovery of this run" +
        (r.rejectedResume?.diagnostic ? " (" + r.rejectedResume.diagnostic + ")" : ""));
    const call = recoverableFailure(r, h);
    const step = r.automatic?.find(s => s.kind === "deferral" && s.run === h.run.id);
    if (!step || call?.status !== "failed" || call.runId !== h.run.id || call.source !== "live" || !call.childThreadId ||
        call.finishedAt == null || step.call !== call.id || step.worker !== call.childThreadId)
      return no("No deferral matches the failed live call");
    const used = r.recoveryBudget?.used ?? 0;
    if (!supportedBbVersion(await detectedVersion())) return no("The BB version does not support worker attribution");
    const evidence = await callWorkerEvidence(r, h.run.id, call, call.childThreadId);
    if (evidence.unavailable !== undefined) return no(evidence.unavailable);
    if (evidence.permission) return no("Native BB permission controls the failed call");
    const terminal = terminalCallEvidence(evidence.events, call);
    if (terminal.unavailable !== undefined) return no(terminal.unavailable);
    const fresh = recoveryFailure(terminal.turn, used);
    if (!fresh || fresh.signal !== step.signal || !isDeepStrictEqual(fresh.deferredFailure, step.deferredFailure) ||
        fresh.dueAt !== step.dueAt)
      return no("The terminal failure or backoff evidence no longer matches the recorded deferral");
    const { dueAt } = fresh;
    if (dueAt === undefined) return { kind: "exhausted" };
    if (now < dueAt) return { kind: "scheduled", dueAt };
    try { await releaseProof(r); } catch (error) {
      return no("Settlement is not proven: " + String(error instanceof Error ? error.message : error).slice(0, 300));
    }
    return { kind: "eligible", dueAt };
  }
  // A due recovery reserves one successor through resume's shared transition, then dispatches it once.
  async function recover(owner: string, r: Handoff, history: History) {
    r = await syncDeferral(r, history);
    const decision = await recoveryEligibility(r, history, Date.now());
    if (decision.kind === "scheduled" || decision.kind === "exhausted") return report(r, undefined, true);
    if (decision.kind !== "eligible") return undefined;
    return resume(owner, r.id, false, undefined, true);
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
  async function completeUnbound(r: Handoff, verifyOnly: boolean) {
    const j = r.submission;
    if (!j || r.workflowId || r.closed || r.intent) return;
    // A recovery reservation completes by plain resume, or by --verify-only when it entered at Verify.
    if (j.reason === "recovery") {
      if (verifyOnly && r.args.entry !== "verify") {
        if (j.state === "reserved" && j.leaseUntil <= Date.now())
          throw new Error("Cannot complete the recovery reservation for handoff " + r.id + " with --verify-only: it enters at Apply. Use plain resume." + heldClaims(r));
        return;
      }
    } else if ((j.reason === "verify-only") !== verifyOnly) return;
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
      try { await releaseProof(r, r.missingExitException, before.workflowId); }
      catch (error) { throw fail(String(error instanceof Error ? error.message : error)); }
    }
    // Re-run the input gate of the operation that reserved: advance compares the accepted fingerprint, a Verify checkpoint its own.
    const current = await host.call("snapshot", r.workspace, options(r));
    if (j.reason === "advance" && current.full !== r.latest?.fingerprint)
      throw fail("inputs changed after the accepted phase.");
    // A recovery reservation leaves its Verify checkpoint to recoveryRefusal, which restores the predecessor on refusal.
    if (r.args.verifyCheckpoint && j.reason !== "recovery")
      try { verifyRetryInputs(r, current, r.args.verifyCheckpoint.fingerprint); }
      catch (error) { throw fail(String(error instanceof Error ? error.message : error)); }
    // The shared recheck of a recovery reservation. A refusal restores the predecessor and resume continues from it.
    if (j.reason === "recovery" && await recoveryRefusal(r)) { refuseRecovery(r); return; }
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
      1,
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
      return /thread[_ ]not[_ ]found/i.test(String(error)) ? "deleted" : "unknown";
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
      await releaseProof(b, undefined, b.workflowId, scope);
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
    r = await recordFailedRetry(r);
    r = await reconcileCancellation(r);
    return report(r, undefined, true);
  }
  // The retry of a retryable block can fail in stock with no verdict for Loop to accept. Loop then records
  // the first block's requested decision itself, once, from the saved first report and before any settlement proof.
  async function recordFailedRetry(r: Handoff) {
    const first = r.latest;
    if (!first?.retryable || !first.requested || pendingPhaseDecision(r) ||
        !r.workflowId || r.closed || first.attempt !== r.args.attempt) return r;
    const h = await stockFor(r).history(r.workflowId);
    const last = h.calls.length - 1;
    const retry = h.calls[last];
    if (!matches(r, h.run) || !["failed", "succeeded"].includes(h.run.status) || !retry || !["failed", "succeeded"].includes(retry.status) || retry.phase !== first.phase ||
        h.calls[last - 1]?.id !== first.call || retriedCall(h.calls, last, r)?.id !== first.call) return r;
    if (retry.childThreadId) {
      const evidence = await callWorkerEvidence(r, h.run.id, retry, retry.childThreadId);
      if ("unavailable" in evidence || evidence.permission) return r;
    }
    const requested = first.requested;
    try {
      return records.update(r, (v) => {
        const report = (first.result as { evidence: string }).evidence;
        const id = randomUUID();
        const evidence = "Retry stock error: " + (retry.error ?? h.run.error ??
          (retry.result ? JSON.stringify(retry.result) : "no Loop-accepted verdict"));
        v.decision = { ...requested, id,
          evidence: requested.evidence + "\nFirst blocked report: " + report + "\n" + evidence };
        (v.decisionSources ??= {})[id] = { fromRequest: acceptanceKey(first), firstBlock: acceptanceKey(first), evidence };
        return v;
      });
    } catch (error) {
      if (!(error instanceof EvidenceConflict)) throw error;
      return records.get(r.id);
    }
  }
  // Targeted inspection only: when the run's history expired and the owner is live, the history-free proof stands in for the
  // missing part. Any other failure, a timeout included, keeps the holds. Only named-handoff status and exact resolve opt in.
  async function intentProof(r: Handoff, owner: boolean) {
    try { return await releaseProof(r); } catch (error) {
      if (!owner || !isUnknownRun(error) || await ownerState(r.owner) !== "live") throw error;
      try { return await releaseProof(r, undefined, r.workflowId, "partial"); } catch (failed) {
        throw new Error("archive run " + r.workflowId + " expired from Workflows; history-free proof failed: " +
          (failed instanceof Error ? failed.message : failed), { cause: failed });
      }
    }
  }
  // One archive settlement per handoff at a time in this process. The parent's advance and status, the background
  // reconcile and resolve all settle through here, so none of them races another over the same intent.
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

  // The provider-retry requests a worker's lifecycle shows, by request ID, where its events are readable.
  async function retryRequests(worker: string) {
    const events = await workerEvents(bb.sdk, worker).catch(() => []);
    return [...workerLifecycle(events).values()].map(({ event }) => event.data)
      .filter(data => data.retryOfRequestId).map(data => data.requestId);
  }
  // Merges the dispatches the bound run's history shows into the record, and backfills the automatic step of a
  // logical retry, once. A saved entry only gains facts, so a repeat read, a duplicate event or a reload changes nothing.
  async function syncDispatches(r: Handoff, h: History) {
    if (r.closed || r.staleRelease || h.run.id !== r.workflowId || !matches(r, h.run)) return r;
    const observed: Dispatch[] = [];
    for (const entry of observeDispatches(r, h)) {
      const requests = entry.kind === "provider-retry" && entry.worker ? await retryRequests(entry.worker) : [];
      if (!requests.length) observed.push(entry);
      else for (const request of requests) {
        const { missing, ...rest } = entry;
        const left = missing?.filter(key => key !== "request") ?? [];
        observed.push({ ...rest, request, ...(left.length && { missing: left }) });
      }
    }
    const saved = r.dispatches ?? [];
    const merged = saved.map(entry => ({ ...entry }));
    for (const entry of observed) {
      const known = merged.find(item => sameDispatch(item, entry) && item.request === entry.request) ??
        merged.find(item => sameDispatch(item, entry) && !(entry.request && item.request));
      if (!known) merged.push(entry);
      else {
        // Assign only a learned fact: an own `undefined` property would differ from the saved row, which has no such key.
        if (!known.worker && entry.worker) known.worker = entry.worker;
        if (!known.request && entry.request) known.request = entry.request;
        const missing = (["call", "worker", "request"] as const).filter(key => !known[key]);
        if (missing.length) known.missing = missing;
        else delete known.missing;
        known.cleared ||= entry.cleared;
        known.completed ||= entry.completed;
        if (entry.failure) known.failure = entry.failure;
      }
    }
    // A backfilled step learns the worker its dispatch later shows.
    const automatic = r.automatic?.map(step => ({ ...step }));
    for (const step of automatic ?? []) {
      const entry = step.worker || !["failed-call-retry", "blocked-retry"].includes(step.kind) ? undefined :
        merged.find(item => item.kind !== "provider-retry" && item.run === step.run && item.call === step.call && item.worker);
      if (!entry) continue;
      step.worker = entry.worker;
      const left = step.missing?.filter(key => key !== "worker");
      if (left?.length) step.missing = left;
      else delete step.missing;
    }
    const steps = merged.filter(entry => entry.kind !== "provider-retry" && entry.call &&
      !r.automatic?.some(step => step.call === entry.call))
      .map(entry => {
        const retry = h.calls.find(call => call.id === entry.call);
        const previous = retry && h.calls[h.calls.indexOf(retry) - 1];
        return runStep({ at: Date.now(), kind: entry.kind === "stock-replacement" ? "failed-call-retry" : "blocked-retry",
          reason: previous ? retryReason(r, previous) : "Retry dispatched for call " + entry.call },
        { run: entry.run, call: entry.call, worker: entry.worker, request: entry.request });
      });
    const stepsLearned = !isDeepStrictEqual(automatic, r.automatic);
    if (isDeepStrictEqual(merged, saved) && !steps.length && !stepsLearned) return r;
    try {
      return records.update(r, v => {
        v.dispatches = merged;
        if (stepsLearned) v.automatic = automatic;
        if (steps.length) (v.automatic ??= []).push(...steps);
        return v;
      });
    } catch (error) {
      if (!(error instanceof EvidenceConflict)) throw error;
      return records.get(r.id);
    }
  }
  function recoverableFailure(r: Handoff, h: History) {
    const call = failedLiveCall(r, h);
    const previous = h.calls.at(-2);
    if (!call || call.phase === "Archive" || call.result != null || r.beginRefusal?.call === call.id ||
        r.latest?.call === call.id || r.acceptances?.some(a => a.run === h.run.id && a.call === call.id) ||
        previous?.phase === call.phase)
      return undefined;
    return call;
  }
  function terminalCallEvidence(events: Awaited<ReturnType<typeof workerEvents>>, call: StockCall) {
    try {
      return { turn: failedCallTurn(events, call) } as const;
    } catch (error) {
      return { unavailable: "The terminal failed turn could not be established: " + String(error).slice(0, 300) } as const;
    }
  }
  function recoveryFailure(failed: ReturnType<typeof failedCallTurn>, used: number) {
    const classified = classifyFailure(failed);
    if (!failed || classified.kind !== "infrastructure") return;
    const { signal, delayMs: providerDelayMs = 0 } = classified;
    const { finishedAt, outcome } = failed;
    const delay = recoveryDelays[used];
    return {
      signal,
      deferredFailure: { eventId: outcome.id, finishedAt, providerDelayMs },
      ...(delay !== undefined && { dueAt: finishedAt + Math.max(delay, providerDelayMs) }),
    };
  }
  // Only an exactly attributed initial failure can reserve delayed infrastructure recovery.
  async function syncDeferral(r: Handoff, h: History) {
    if (r.closed || r.staleRelease || r.ownerStopped || r.quarantine || r.intent || awaitingOwner(r.decision) ||
        !r.args.recovery || r.automatic?.some(step => step.kind === "deferral" && step.run === h.run.id)) return r;
    const call = recoverableFailure(r, h);
    if (!call || call.finishedAt == null || !supportedBbVersion(await detectedVersion())) return r;
    const evidence = await callWorkerEvidence(r, h.run.id, call, call.childThreadId);
    if ("unavailable" in evidence || evidence.permission) return r;
    const failure = recoveryFailure(terminalCallEvidence(evidence.events, call).turn, r.recoveryBudget?.used ?? 0);
    if (!failure) return r;
    const step = runStep({ at: Date.now(), kind: "deferral", ...failure, confirmed: true,
      reason: "Retry deferred for " + failure.signal + (call.error ? ". Stock error: " + call.error : "") },
    { run: h.run.id, call: call.id, worker: call.childThreadId });
    try {
      return records.update(r, v => {
        (v.automatic ??= []).push(step);
        return v;
      });
    } catch (error) {
      if (!(error instanceof EvidenceConflict)) throw error;
      return records.get(r.id);
    }
  }
  async function report(r: Handoff, failure?: unknown, inspectSettlement = false) {
    let settlement = failure === undefined ? undefined : String(failure);
    let settling: { run: string; call?: string; worker?: string; since: number } | undefined;
    // A stale-released handoff's runs may be gone and its owner deleted, so status keeps the recorded summary.
    const h = r.workflowId && !r.staleRelease ? await stockFor(r).history(r.workflowId).catch(() => undefined) : undefined;
    if (h) r = await syncDispatches(r, h);
    if (h) r = await syncDeferral(r, h);
    let recovery: Awaited<ReturnType<typeof assessVerifyRecovery>> | { kind: "resume" | "advance" | "scheduled"; command: string; instruction: string; dueAt?: number } | undefined;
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
      if (eligible && !settlingOf(failure, h)) recovery = await assessVerifyRecovery(r, h, failed, chain, settlement);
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
    if (!unchanged) recovery = undefined;
    // Include closeout recorded during inspection only for the same bound attempt.
    if (latest.args.attempt === r.args.attempt && latest.workflowId === r.workflowId) r = latest;
    // A stop on an automatic plan revision needs no owner answer: after settlement the successor starts at Revise.
    if (h && terminal(h.run.status) && h.run.status !== "cancelled" && !r.closed && !r.ownerStopped && !r.intent && reroutedStop(r))
      recovery = { kind: "advance", command: "bb openspec-loop advance " + h.run.id + " --json",
        instruction: "Plan revision recorded automatically. After its workers settle, advance starts a successor that runs Revise, Review, Apply and Verify. There is no decision to answer." };
    if (!recovery && inspectSettlement && !r.closed && r.args.recovery) {
      const resumeCommand = "bb openspec-loop resume " + r.id + " --json";
      if (!r.workflowId && r.submission?.reason === "recovery" && r.submission.state === "reserved")
        recovery = { kind: "resume", command: resumeCommand,
          instruction: "A recovery reservation was never dispatched. Plain resume completes it after its lease, or ordinary routing continues if the recheck refuses." };
      else if (h && r.workflowId === h.run.id && r.automatic?.some(step => step.kind === "deferral" && step.confirmed && step.run === h.run.id)) {
        const advice = await recoveryEligibility(r, h, Date.now());
        const command = "bb openspec-loop advance " + h.run.id + " --json";
        if (advice.kind === "scheduled")
          recovery = { kind: "scheduled", dueAt: advice.dueAt, command,
            instruction: "Automatic recovery is scheduled for " + new Date(advice.dueAt).toISOString() + ". Background reconciliation starts it once due; the owning parent may also run this command then. No owner action is required before then." };
        else if (advice.kind === "eligible")
          recovery = { kind: "advance", command, instruction: "Automatic recovery is due. The owning parent runs this command to start the successor." };
        else recovery = { kind: "resume", command: resumeCommand, instruction: advice.kind === "exhausted"
          ? "Automatic recovery is exhausted after " + recoveryDelays.length + " successors. Resume explicitly once the cause is fixed."
          : "Automatic recovery does not apply (" + advice.reason + "). Resume explicitly when the cause is fixed." };
      }
    }
    if (!recovery && inspectSettlement && failed && failed.phase !== "Verify" && !failedPermission && !settlement && !settling &&
        !r.closed && !r.ownerStopped && !r.intent && !awaitingOwner(r.decision) && !r.quarantine)
      recovery = { kind: "resume", command: "bb openspec-loop resume " + r.id + " --json",
        instruction: "Explicitly resume after resolving the failed call." };
    const nativeBlocker = r.latest?.attempt === r.args.attempt && r.latest.stop &&
      (r.latest.blocker?.kind === "native-review" || r.latest.blocker?.kind === "native-archive");
    if (!recovery && inspectSettlement && h && terminal(h.run.status) && nativeBlocker &&
        !settlement && !settling && !r.closed && !r.intent && !r.ownerStopped && !awaitingOwner(r.decision) && !r.quarantine)
      recovery = { kind: "resume", command: "bb openspec-loop resume " + r.id + " --json",
        instruction: "Resolve the native prerequisite and explicitly resume for an independent check." };
    // Use the same complete history that proved settlement to identify the terminal acceptance.
    const finalCall = settled?.calls.at(-1);
    const accepted = r.latest;
    const acceptedKind = asVerdict(accepted?.result)?.kind;
    const checkerStop = acceptedKind === "findings" && accepted?.stop && accepted.blocker?.kind === "checker-progress";
    const revision = pendingRevision(r);
    if (!recovery && unchanged && settled?.run.status === "succeeded" && asVerdict(settled.run.result)?.kind === "blocked" &&
        finalCall?.status === "succeeded" && finalCall.phase === settled.run.phase &&
        accepted && !accepted.retryable && !accepted.reroute &&
        (checkerStop || (acceptedKind === "blocked" && !accepted.blocker)) &&
        !acceptanceMismatch(r, r.args, settled.run.id, finalCall, accepted) &&
        !r.intent && !r.ownerStopped && !r.quarantine && !awaitingOwner(r.decision) &&
        (!revision || (checkerStop && (revision.automatic || revision.answer))))
      recovery = { kind: "resume", command: "bb openspec-loop resume " + r.id + " --json",
        instruction: checkerStop ? "Review the outstanding findings before explicitly resuming." : "Resolve the block, then resume explicitly." };
    if (failedPermission) recovery = undefined;
    const stale = r.staleRelease;
    const execution = r.ownerClosure ?? (stale && {
      phase: stale.phase ?? null,
      stockResult: r.latest?.result,
      stockError: undefined,
      callId: r.latest?.call,
      callPhase: r.latest?.phase,
      child: r.latest?.child,
      callResult: r.latest?.result,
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
    // The summary reads the quarantine as this read computed it, including an expired dispatch lease.
    const permissionStop = failedPermission || (r.latest?.attempt === r.args.attempt && r.latest.blocker?.kind === "permission");
    const summary = adviseRecovery(recoverySummary({ ...r, ...(quarantined && { quarantine: quarantined }) }),
      recovery ?? (permissionStop ? { kind: "permission" } : undefined));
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
      return { phase, attempt, worker: child, call, ...(acceptanceId && { acceptanceId }), kind: result?.kind,
        findingLocations: findings.success ? findings.data.findings.map(item => item.location) : [],
        sameWorkspace: previous === undefined ? null : previous === fingerprint,
        ...(blocker && { stopReason: blocker }) };
    });
    return {
      disposition,
      checkoutReleased: r.closed === true,
      settlement: r.closed ? undefined : settlement,
      ...(settling && !r.closed && { settling }),
      automaticSteps: r.automatic ?? [],
      recoverySummary: summary,
      dispatches: r.dispatches ?? [],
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
      ...(r.reconciliation && !r.closed && { reconciliation: r.reconciliation }),
      ...(quarantined && !r.closed && { quarantine: quarantined }),
      ...(r.cancellation && { cancellation: { ...r.cancellation,
        state: r.cancellation.state ?? "pending",
        ...(cancellationRetryable(r.cancellation) && { retry: "bb openspec-loop stop " + r.id + " --json" }) } }),
      ...(held && { submissionHold: held }),
      missingExitException: r.missingExitException,
      ...(recovery && { recovery }),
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
        : r.latest?.attempt === r.args.attempt && asVerdict(r.latest.result)?.kind === "blocked"
          ? { kind: "blocked", evidence: asVerdict(r.latest.result)?.evidence } : undefined,
      failedDispatch,
      ...(r.ownerClosure && { ownerClosure: r.ownerClosure }),
      ...(stale && { staleRelease: stale }),
      latest: r.latest,
      decision: r.decision?.automatic ? undefined : r.decision,
      outcome: r.outcome,
      inspection,
      active: r.workspace.changeDir,
      archive: r.intent?.destination,
      lastAction: r.intent?.lastAction,
      processes: [
        ...reportedProcesses(r),
        ...(r.nativePid && !r.closed ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : []),
      ],
    };
  }
  // A worker still finishing its reporting turn is progress for 10 minutes after the run ended.
  function settlingOf(failure: unknown, h: History) {
    const cause = settlingCause(failure);
    const since = h.run.finishedAt;
    if (!cause || !terminal(h.run.status) || typeof since !== "number" || Date.now() - since > retryWindow) return undefined;
    return { call: cause.detail?.call, worker: cause.detail?.worker, since };
  }
  // The SDK takes a boolean `archived` filter and has no include-archived option (checked against its types).
  // On the BB version checked, omitting it still returned archived threads, but coverage must not depend on
  // that default, so live and archived threads are each listed and proven complete on their own.
  async function listWorkers(r: Handoff) {
    const pageSize = 200;
    const detected = await detectedVersion();
    // Supported SDK routes apply the requested limit without a cap.
    const proveShort = () => {
      if (!supportedBbVersion(detected))
        throw new Error("Worker inventory coverage unavailable: effective thread list limit is unknown. " +
          versionMismatch(detected) + heldClaims(r));
    };
    const page = (archived: boolean, limit: number, offset: number) => bb.sdk.threads.list({
      projectId: r.projectId, originPluginId: "workflows", includeHidden: true, archived, limit, offset,
    }).catch(error => {
      throw new Error("Worker inventory coverage unavailable: thread list at offset " + offset + ", limit " + limit + ": " + error);
    });
    const side = async (archived: boolean) => {
      const first = await page(archived, pageSize, 0);
      const ids = new Set(first.map(worker => worker.id));
      if (first.length > pageSize || ids.size !== first.length)
        throw new Error("Worker inventory coverage unavailable: conflicting thread list at offset 0");
      let last = first.length;
      for (let offset = pageSize; last === pageSize; offset += pageSize) {
        const batch = await page(archived, pageSize, offset);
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
        const rest = await page(archived, pageSize, ids.size);
        if (rest.length) throw new Error("Worker inventory coverage unavailable: more threads follow offset " + ids.size);
      }
      if (ids.size >= pageSize) {
        const witness = await page(archived, ids.size + 1, 0);
        if (witness.length !== ids.size || new Set(witness.map(worker => worker.id)).size !== ids.size ||
            witness.some(worker => !ids.has(worker.id)))
          throw new Error("Worker inventory coverage unavailable: membership witness differs from paged discovery");
        return witness;
      }
      return first;
    };
    const listed = [...await side(false), ...await side(true)];
    if (new Set(listed.map(worker => worker.id)).size !== listed.length)
      throw new Error("Worker inventory coverage unavailable: a thread is listed as both live and archived");
    proveShort();
    return listed;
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
  async function checkListedWorker(r: Handoff, worker: ListedWorker, call: string, acceptError: () => Promise<boolean>,
    exception?: MissingExitEvidence) {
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
    if (!settledWorker(status, runtime?.displayStatus, archivedAt, exception, failed)) {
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
    callRuns: Map<string, string>, childCalls: Map<string, string>, failedCalls: Map<string, StockCall>, recovery?: MissingExitEvidence,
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
            !!(await terminalWorkerFailure(r, failedCalls.get(callId), id, status, runtime?.displayStatus)),
            exceptionForWorker(recovery, runId, callId, id));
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
  async function checkCommands(r: Handoff, threadId: string, call: History["calls"][number] | undefined,
    recovery?: MissingExitEvidence) {
    await checkTerminals(threadId);
    const pending = new Map<string, { id: string; seq: number }>();
    const background = new Map<string, string>();
    const events = await workerEvents(bb.sdk, threadId);
    const witness = recovery && missingExitWitness(events, recovery.command, r.workspace.checkout);
    if (recovery) {
      if (!witness || witness.commandSequence !== recovery.commandSequence || witness.execFamily !== recovery.execFamily ||
          !call || failedCallTurn(events, call)?.outcome.seq !== witness.observations.failedTurnSequence ||
          workerEventDigest(events) !== recovery.eventDigest ||
          evidenceDigest(lifecycleWitnesses(events, true)) !== recovery.materialEventDigest ||
          !isDeepStrictEqual(witness.observations, recovery.observations))
        throw new Error("Archived worker history changed since the missing-exit exception was recorded.");
    }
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
      if (witness && event.seq === witness.commandSequence) {
        if (pending.get(key)?.seq !== witness.observations.commandStartSequence)
          throw new Error("Interrupted command differs from the accepted missing-exit exception.");
        pending.delete(key);
        continue;
      }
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
    if (r.args.coordinatorVersion !== 1 || status !== "error" || display !== "error" || call?.status !== "failed" ||
        call.source !== "live" || call.childThreadId !== threadId || call.result != null)
      return false;
    return !!failedCallTurn(await workerEvents(bb.sdk, threadId), call);
  }
  async function checkWorkers(r: Handoff, history: History, inventory: Map<string, string>, recovery?: MissingExitEvidence) {
    const runId = history.run.id;
    const repairs = new Map<string, Set<number>>();
    const singleTurns = new Map<string, Awaited<ReturnType<typeof checkDispatches>>["singleTurn"]>();
    let restartBlocker: string | undefined;
    for (const [threadId, callId] of inventory) {
      try {
        const exception = exceptionForWorker(recovery, runId, callId, threadId);
        const child = await getStockWorker(r, threadId);
        await checkBackgroundTasks(threadId, child.activeBackgroundAgentCount > 0
          ? [{ label: "Unsettled background agents, count ", count: child.activeBackgroundAgentCount, matches: isBackgroundAgentTaskType }]
          : []);
        if (child.activeBackgroundAgentCount !== 0)
          throw new Error("Background agent count unavailable");
        const failed = await terminalWorkerFailure(r, history.calls.find(call => call.id === callId), threadId,
          child.status, child.runtime?.displayStatus);
        if (!settledWorker(child.status, child.runtime?.displayStatus, child.archivedAt, exception, failed))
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
        const events = await checkCommands(r, threadId, exception ? history.calls.at(-1) : undefined, exception);
        const archived = typeof child.archivedAt === "number" && child.archivedAt > 0;
        const dispatch = await checkDispatches(bb.sdk, threadId, events, archived);
        singleTurns.set(threadId, dispatch.singleTurn);
        if (dispatch.restartUnproven)
          restartBlocker ??= "Cannot verify run " + runId + " while checking worker " + threadId +
            " for call " + callId + ": Unresolved host-daemon restart continuation";
        const ordinals = repairs.get(callId) ?? new Set<number>();
        for (const ordinal of dispatch.repairOrdinals) {
          if (ordinals.has(ordinal)) throw new Error("Conflicting corrective send for repair " + ordinal);
          ordinals.add(ordinal);
        }
        repairs.set(callId, ordinals);
        if ((await bb.sdk.threads.queue.list({ threadId })).length !== 0)
          throw new Error("queued work or retry appeared during the worker recheck");
        await checkBackgroundTasks(threadId);
        if (archived || failed) {
          const current = await bb.sdk.threads.get({ threadId });
          if (current.archivedAt !== child.archivedAt ||
              !settledWorker(current.status, current.runtime?.displayStatus, current.archivedAt, exception, failed) ||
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
      if (!call.childThreadId) continue;
      const callWorkers = [...inventory].filter(([, callId]) => callId === call.id).map(([id]) => id);
      try {
        checkRepairs(call, repairs.get(call.id) ?? new Set(),
          callWorkers.length === 1 ? singleTurns.get(call.childThreadId) : undefined);
      } catch (error) {
        throw new Error("Cannot verify run " + runId + " for call " + call.id + " on workers " +
          callWorkers.join(", ") + ": " + error);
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
      await releaseProof(r, undefined, r.workflowId, "partial");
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
  async function checkExceptionHost(r: Handoff, recovery: MissingExitEvidence) {
    const env = await bb.sdk.environments.get({ environmentId: r.environmentId });
    if (env.id !== r.environmentId || env.hostId !== r.hostId || recovery.host !== r.hostId ||
        recovery.owner !== r.owner || env.hostLifecycle !== "active")
      throw new Error("Missing-exit exception requires the original owner, active BB host and environment.");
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
  async function releaseProof(r: Handoff, recovery: MissingExitEvidence | undefined = r.missingExitException, boundId = r.workflowId,
    scope: "full" | "partial" | "deleted" = "full") {
    if (!boundId && scope !== "deleted") throw new Error("Unbound " + (r.predecessor ? "resume" : "submission") + " for " + r.id);
    if (scope !== "full") recovery = undefined;
    if (recovery) await checkExceptionHost(r, recovery);
    const { chain, callRuns, childCalls } = scope === "deleted"
      ? { chain: [], callRuns: new Map<string, string>(), childCalls: new Map<string, string>() }
      : await settlementChain(r, boundId!, scope === "partial");
    if (recovery) {
      const historical = chain.find(({ history }) => history.run.id === recovery.run)?.history;
      if (!historical) throw new Error("Missing-exit exception is outside this handoff's stock history.");
      checkExceptionHistory(r, historical, recovery);
    }
    const inventories = new Map(chain.map(({ history }) => [history.run.id, new Map<string, string>()]));
    const failedCalls = new Map(chain.flatMap(({ history }) => history.calls.filter(call => call.status === "failed").map(call => [call.id, call] as const)));
    const owned: string[] | undefined = scope === "full" ? undefined : [];
    await workerInventory(r, inventories, callRuns, childCalls, failedCalls, recovery, owned).catch(error => {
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
      await checkWorkers(r, history, inventory, recovery);
    }
    await checkProcesses(r);
    for (const inventory of inventories.values())
      for (const threadId of inventory.keys()) await checkTerminals(threadId);
    for (const threadId of owned ?? []) await checkTerminals(threadId);
    return chain;
  }
  function reportedProcesses(r: Handoff) {
    return [...new Set([...(r.clearance?.processes ?? []), ...r.writerEvidence.grants.flatMap(w => w.processes ?? [])])];
  }
  async function checkProcesses(r: Handoff) {
    if (r.intent && !r.nativePid)
      throw new Error("Native process identity missing for " + r.intent.destination);
    const reports = [
      ...reportedProcesses(r),
      ...(r.nativePid ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : []),
    ];
    const pids = reports.map((s) => Number(/^pid:(\d+)(?:\s|$)/.exec(s)?.[1]));
    const describe = (ids: number[]) => reports.flatMap((report, index) => {
      if (!ids.includes(pids[index])) return [];
      const writers = r.writerEvidence.grants.filter(writer => writer.processes?.includes(report));
      return writers.length ? writers.map(writer => report + " in run " + writer.run +
        " for call " + writer.call + " on worker " + writer.child) : [report];
    }).join(", ");
    if (pids.some((p) => !Number.isSafeInteger(p) || p < 2))
      throw new Error("Unparseable process evidence on " + r.hostId + ": " +
        describe(pids.filter(p => !Number.isSafeInteger(p) || p < 2)));
    // The recorded native process also carries the identity it had at authorization.
    const probes = pids.map(pid => pid === r.nativePid && r.nativeProcess ? { pid, ...r.nativeProcess } : pid);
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
  // The run stopped at an accepted Apply or Repair block whose plan revision Loop recorded as automatic.
  function reroutedStop(r: Handoff) {
    const accepted = r.latest;
    return !!pendingRevision(r)?.automatic && !awaitingOwner(r.decision) && accepted?.attempt === r.args.attempt &&
      accepted.phase === "Apply" && (accepted.blocker?.kind === "revision" || asVerdict(accepted.result)?.kind === "blocked");
  }
  function pendingPhaseDecision(r: Handoff) {
    // The owner can answer during a live call, but only resume delivers that answer.
    const { decision } = r;
    const answers = r.args.answers ?? [];
    // An automatic revision is never among the attempt's answers. It is resolved once Review cleared it.
    if (decision && !answers.some((answer) => answer.id === decision.id) &&
        !(decision.automatic && decision.id === r.reviewedDecision)) return decision;
    return pendingRevision(r);
  }
  // Record a plan-revision decision. With automatic revisions left Loop records it as automatic progress with no answer.
  // Past the limit it stays an owner decision that lists the earlier automatic revisions.
  function recordRevision(v: Handoff, found: Pick<OwnerDecision, "question" | "evidence" | "consequence">,
    at?: { call: string; worker: string }, source?: DecisionSource) {
    const id = randomUUID();
    const { question, evidence, consequence } = found;
    const sources = v.decisionSources ??= {};
    sources[id] = source ?? { finding: { question, evidence, consequence } };
    const used = v.autoRevisions ?? 0;
    if (used >= autoRevisionLimit) {
      const earlier = (v.automatic ?? []).filter((step): step is RunStep => step.kind === "plan-revision");
      const review = v.evidence?.Review;
      const verdictText = (review?.result as { evidence?: string } | undefined)?.evidence;
      v.decision = { ...found, planRevision: true, id, evidence: found.evidence + (earlier.length
        ? "\nEarlier automatic revisions: " + earlier.map(step => step.reason + (step.verdict ? " [Review verdict: " + step.verdict + "]" : "")).join(" | ") +
          (verdictText ? "\nLatest Review verdict: " + verdictText : "") : "") };
      if (earlier.length) {
        sources[id].priorRevisions = earlier.flatMap(step => step.revisionId ? [step.revisionId] : []);
        if (review && verdictText) sources[id].fromReview = acceptanceKey(review);
      }
      return false;
    }
    v.autoRevisions = used + 1;
    v.decision = { ...found, planRevision: true, id, automatic: true };
    (v.automatic ??= []).push(runStep({ kind: "plan-revision", revisionId: id, reason: found.question + " " + found.evidence, at: Date.now() },
      { run: v.workflowId, call: at?.call, worker: at?.worker }));
    return true;
  }
  // Clearance passes the live call. Resume passes none: an automatic revision records and resume carries on.
  function requireScopeAnswer(r: Handoff, current: Evidence, revisionAllowed: boolean, at?: { call: string; worker: string }) {
    const revision = pendingRevision(r);
    if (revision) {
      if (revisionAllowed && (revision.answer || revision.automatic)) return;
      throw new Error("Owner decision and independent plan review required: " + revision.id);
    }
    const changed = scopeChange(r, current);
    if (changed) {
      let automatic = false;
      records.update(r, (v) => {
        automatic = recordRevision(v, changed, at);
      });
      if (automatic && !at) return records.get(r.id);
      const id = records.get(r.id).decision!.id;
      throw new Error(automatic
        ? "Plan revision " + id + " recorded automatically. Report a blocked result with reroute set to \"revise\" and this evidence: " + changed.evidence
        : "Answer the pending owner decision " + id + ". " + changed.evidence);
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
  async function missingExitEvidence(r: Handoff, run: string, requestedCommand?: string) {
    const history = await stockFor(r).history(run, true);
    const call = failedLiveCall(r, history);
    if (call?.phase !== "Verify")
      throw new Error("A missing-exit exception requires a bound failed live Verify call.");
    const worker = await getStockWorker(r, call.childThreadId);
    if (!worker.archivedAt || worker.status !== "error" || worker.runtime?.displayStatus !== "error")
      throw new Error("The failed Verify worker must remain archived in error status.");
    const events = await workerEvents(bb.sdk, worker.id);
    const commands = requestedCommand !== undefined ? [requestedCommand] : [...new Set(events.flatMap(event => {
      if (event.type !== "item/completed") return [];
      const { item } = event.data;
      return item.type === "commandExecution" && item.status === "interrupted" && item.exitCode === undefined ? [item.id] : [];
    }))];
    const failedTurnSequence = failedCallTurn(events, call)?.outcome.seq;
    const candidates = commands.flatMap(command => {
      const witness = missingExitWitness(events, command, r.workspace.checkout);
      return witness && witness.observations.failedTurnSequence === failedTurnSequence ? [{ command, ...witness }] : [];
    });
    const [witness] = candidates;
    if (candidates.length !== 1 || !r.applied?.full)
      throw new Error(requestedCommand !== undefined
        ? "The requested command has no exact interrupted local execution record in the pinned checkout."
        : "Exactly one interrupted local command with a missing exit must be established in the pinned checkout.");
    return {
      run, ...witness, owner: r.owner, host: r.hostId, attempt: r.args.attempt,
      call: call.id, worker: worker.id, archiveTime: worker.archivedAt, eventDigest: workerEventDigest(events),
      recordedExitCode: null, materialEventDigest: evidenceDigest(lifecycleWitnesses(events, true)),
      limits: "Applies only to this command's missing exit. The observations do not establish termination of the full process family or the end of write activity.",
      sourceHash: history.run.sourceHash, applyFingerprint: r.applied.full,
      runError: history.run.error ?? null, callError: call.error ?? null,
    } satisfies MissingExitEvidence;
  }
  async function recordableMissingExit(r: Handoff,
    approval: Pick<MissingExitException, "run" | "command" | "riskAcceptance">): Promise<MissingExitException> {
    if (r.workflowId !== approval.run || r.closed || r.intent || r.outcome || !approval.riskAcceptance.trim() ||
        approval.riskAcceptance.length > 4000)
      throw new Error("The owner must name the current failed run and record a bounded risk acceptance.");
    return { ...await missingExitEvidence(r, approval.run, approval.command),
      riskAcceptance: approval.riskAcceptance, acceptedAt: Date.now() };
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
    let evidence: Awaited<ReturnType<typeof missingExitEvidence>> | undefined;
    try {
      await qualifySubmission(r);
      if (!chain) {
        if (r.missingExitException) throw settlement;
        evidence = await missingExitEvidence(r, history.run.id);
        chain = await releaseProof(r, evidence);
      }
      const checkpoint = await strictVerifyCheckpoint(r, chain, await resumeIdentity(r),
        outstandingRechecks(r, chain[0].history));
      const command = "bb openspec-loop resume " + r.id + " --verify-only --json";
      if (!evidence) return { kind: "verify-only" as const, command, apply: r.latest!, checkpoint };

      const quote = (arg: string) => "'" + arg.replaceAll("'", "'\\''") + "'";
      return {
        kind: "missing-exit" as const,
        command: command + " --failed-run " + evidence.run + " --accept-missing-exit " + quote(evidence.command) +
          " --risk-acceptance ''",
        witness: evidence,
        instruction: "Supply your own explicit risk-acceptance rationale before running the command.",
      };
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
    approval?: Pick<MissingExitException, "run" | "command" | "riskAcceptance">, recovering = false, advancing?: string) {
    let r = await reconcileCancellation(records.owner(owner, id));
    if (r.quarantine && !r.closed) {
      if (!r.quarantine.restored) throw new Error("Cannot resume handoff " + r.id + ":" + quarantineNote(r) + heldClaims(r));
      const rival = competing(r);
      if (rival) throw new Error("Cannot resume handoff " + r.id + ": the parent has active " + rival + ". Close it first.");
    }
    if (approval && !verifyOnly) throw new Error("A missing-exit exception requires Verify-only resume.");
    if (approval && r.missingExitException) {
      const recorded = r.missingExitException;
      if (recorded.run !== approval.run || recorded.command !== approval.command ||
          recorded.riskAcceptance !== approval.riskAcceptance)
        throw new Error("A missing-exit exception already exists. Only the exact request may be replayed.");
      return report(r);
    }
    if (!approval && !r.workflowId) {
      const completed = await completeUnbound(r, verifyOnly);
      if (completed) return completed;
      // A refused recovery reservation restored the bound predecessor: ordinary routing continues from it.
      r = records.owner(owner, id);
    }
    if (!r.workflowId || r.closed || r.intent) {
      if (approval) throw new Error("A missing-exit exception requires an open bound handoff before archive.");
      if (verifyOnly) throw new Error("Verify-only resume requires an open bound handoff without an archive intent.");
      return status(owner, id);
    }
    await host.call("openspec", {}, options(r));
    r = await recordFailedRetry(r);
    await qualifySubmission(r);
    const recovery = approval ? await recordableMissingExit(r, approval) : r.missingExitException;
    const chain = await releaseProof(r, recovery).catch(async error => {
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
    if (verifyOnly || (history.run.status === "failed" && history.run.phase === "Verify" && r.latest?.phase === "Apply") ||
        (recovering && history.calls.at(-1)?.phase === "Verify" && r.latest?.phase === "Apply")) {
      try {
        checkpoint = await strictVerifyCheckpoint(r, chain, identity, rechecks);
      } catch (error) {
        if (verifyOnly) throw error;
      }
    }
    if (!checkpoint && r.started)
      r = requireScopeAnswer(r, await host.call("snapshot", r.workspace, options(r)), true) ?? r;
    const answers = ownerAnswers(r);
    const revision = pendingRevision(r);
    // The bound run's last call ended without an accepted result: its partial work stays untrusted until a writer clears it.
    const lastCall = history.calls.at(-1);
    // A read-only Review interrupted again must not replace an open writer interruption. The same call twice is one interruption.
    const open = r.interrupted;
    const fresh = !!lastCall && lastCall.id !== r.latest?.call && lastCall.id !== open?.call &&
      (lastCall.phase === "Revise" || lastCall.phase === "Apply" ||
        (lastCall.phase === "Review" && open?.phase !== "Revise" && open?.phase !== "Apply"));
    let interrupted: Interrupted | undefined = open;
    let hold: { question: string; evidence: string } | undefined;
    const liveInputs = () => host.call("snapshot", r.workspace, options(r));
    if (fresh && lastCall) {
      const phase = lastCall.phase as Interrupted["phase"];
      // Clearance is deleted below, so read the writer's own inputs from before its first write now.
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
      // A Review writes nothing, so only a writer without any trusted inputs is held.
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
      // The owner answered the hold, so the inputs as they stand now are the accepted baseline, taken once.
      if (!ownerAnswers(r).some(a => a.id === open.hold)) throw new Error("Answer the pending decision " + open.hold);
      const live = await liveInputs();
      const { hold: _answered, ...rest } = open;
      interrupted = { ...rest, trusted: rest.trusted ?? live, ...(rest.phase === "Revise" && { before: live }) };
    }
    if (hold) {
      const id = interrupted!.hold!;
      // A pending plan revision stays pending: the answer to this hold carries it forward.
      const revision = pendingRevision(r);
      records.update(r, v => {
        v.interrupted = interrupted;
        v.decision = { id, question: hold!.question, planRevision: !!revision,
          evidence: hold!.evidence + (revision ? "\nPending plan revision: " + revision.question + " " + revision.evidence : ""),
          consequence: "Answering continues from the inputs as they stand: the next resume records them as the accepted baseline " +
            "for this interruption. Revert the edits first to decline. Fresh independent Review and Verify stay mandatory." };
      });
      throw new Error("Answer the pending owner decision " + id + ". " + hold.question + " " + hold.evidence);
    }
    const entry = checkpoint ? "verify" : revision && r.revisedDecision !== revision.id
      ? "revise" : identity && identity === r.admitted.identity ? "review" : undefined;
    if (!entry) throw new Error("Cannot resume handoff " + r.id + ": The pinned change directory is missing or changed. " +
      "Close it with bb openspec-loop close " + r.id + " and start again once the change exists.");
    // A direct Verify can send findings to repair, so it needs the Apply skill and model too.
    const applicable = entry === "verify" ? phases.slice(2) : phases;
    const phaseModels = await resolveWorkerPreferences(bb.sdk, stockFor(r), owner, r.projectId, r.environmentId,
      applicable, r.args.phaseModels, "frozen");
    const skills = await selections(r.projectId, r.environmentId, r.hostId, r.workspace.checkout, phaseModels,
      applicable, r);
    let next: Handoff;
    const attempt = randomUUID(), completedRun = advancing ?? r.workflowId!;
    const inputs = recovering ? await liveInputs() : undefined;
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
        if (recovering) {
          (v.recoveryBudget ??= { used: 0, slots: [] }).slots.push({ attempt, run: completedRun, reservedAt: Date.now() });
        }
        // A consumed completion notice stays recognizable after binding a successor or reloading.
        if (advancing) (v.continuation ??= { version: 1, runs: [] }).runs.push(completedRun);
        else if (recovering) v.continuation?.runs.push(completedRun);
        if (recovery) v.missingExitException = recovery;
        v.reservedAt = Date.now();
        v.sourceHash = createHash("sha256").update(workflowSource).digest("hex");
        v.predecessor = v.workflowId!;
        delete v.workflowId;
        // A background reason belongs to the attempt it was recorded for.
        delete v.reconciliation;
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
          revision: revision?.automatic
            ? { id: revision.id, finding: { question: revision.question, evidence: revision.evidence, consequence: revision.consequence } }
            : undefined,
          rechecks,
          interrupted,
          evidence: v.evidence,
          verifyCheckpoint: checkpoint,
        };
        // Ordinary resume starts new rounds. Direct Verify and an advancing Revise successor continue each checker's progress.
        if (entry !== "verify" && !advancing) delete v.progress;
        delete v.verified;
        delete v.assessed;
        v.submission = recovering ? { ...reservation(v, "recovery", r), inputs } : reservation(v, verifyOnly ? "verify-only" : advancing ? "advance" : "resume", r);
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
    let next: string | null | undefined = r.predecessor;
    for (let hops = 0; next && hops < 32; hops++) {
      if (next === runId) return true;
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
    const submitted = historicalArgs.parse(history.run.args);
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
    if (r.closed || r.ownerStopped || r.quarantine || history.run.status === "cancelled")
      return report(r);
    // A deferred infrastructure failure may be due for an automatic successor. It needs no continuation or accepted result.
    if (r.args.recovery && r.workflowId === runId) {
      const recovered = await recover(owner, r, history);
      if (recovered) return recovered;
      r = records.get(r.id);
    }
    // Advance never takes the expired-history fallback, which only a status that names the handoff takes.
    if (r.intent && r.workflowId) return reconcileIntent(r);
    if (!reroutedStop(r) || r.workflowId !== runId) return (await status(owner, r.id))!;
    const accepted = r.latest!;
    const at = history.calls.findIndex(call => call.id === accepted.call);
    const call = history.calls[at];
    if (!call || call.phase !== "Apply" || call.source !== "live" || call.childThreadId !== accepted.child || !terminal(call.status) ||
        history.calls.slice(at + 1).some(later => later.phase !== "Apply" || later.source !== "live") ||
        (call.status === "succeeded" && acceptanceMismatch(r, r.args, runId, call, accepted)))
      throw new Error("Saved phase acceptance conflicts with the completed stock run.");
    // Nothing starts until every predecessor settled. An unsettled writer is reported, never launched over.
    try { await releaseProof(r); } catch (error) { return report(records.get(r.id), error); }
    const current = records.get(r.id);
    if (current.ownerStopped || current.closed || supersedes(current, runId) || current.workflowId !== runId) return report(current);
    // The saved revision request continues through Revise in one successor, exactly as an ordinary resume would.
    if ((await host.call("snapshot", r.workspace, options(r))).full !== r.latest?.fingerprint)
      throw new Error("Inputs changed after the accepted phase. Use ordinary resume for a fresh independent check.");
    try { return (await resume(owner, r.id, false, undefined, false, runId))!; } catch (error) {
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
    if (r.args.entry === "verify" && !verifyEntryPhases(h.calls.slice(0, index + 1).map(c => c.phase)))
      throw new Error("The stock call is outside the Verify-only phase sequence.");
    const retry = retriedCall(h.calls, index, r);
    // An Apply result supersedes the predecessor already checked at this call's clearance.
    const retryingApply = input.phase === "Apply" && r.latest?.call === call.id;
    // A full receipt run keeps its proof across a failed call: the retried step's own predecessor is checked, never the failed call.
    let at = index - 1;
    const failedRetry = retry?.status === "failed";
    let acceptedBeforeLoss = false;
    if (failedRetry)
      while (at >= 0 && h.calls[at].phase === input.phase && h.calls[at].status === "failed") {
        // A result Loop accepted before its return was lost was already checked at its own clearance.
        if (h.calls[at].id === r.latest?.call && h.calls[at].childThreadId === r.latest?.child) { at = -1; acceptedBeforeLoss = true; break; }
        at--;
      }
    // A shortened list cannot prove a first call. A result from this same call is not a predecessor.
    const newClearance = !r.intent && (r.clearance?.call !== call.id || r.clearance.child !== thread);
    if (input.action === "begin" && at < 0 && !acceptedBeforeLoss && r.latest?.attempt === r.args.attempt &&
        (failedRetry || (newClearance && r.latest.call !== call.id)))
      throw new Error("Stock history is missing the accepted predecessor of the " +
        (failedRetry ? "retried " : "") + input.phase + " call (call " + r.latest.call + ").");
    if (index > 0 && input.action === "begin" && !retryingApply && (!failedRetry || at >= 0)) {
      const previous = h.calls[at];
      // The predecessor's stock result must be exactly the receipt Loop issued for it.
      const mismatch = previous.status === "succeeded" && previous.id === r.latest?.call
        ? acceptanceMismatch(r, r.args, h.run.id, previous, r.latest!) : "result";
      if (mismatch)
        throw new Error("Stock result differs from the independently recorded phase evidence at " + mismatch +
          " (call " + previous.id + ").");
      if (r.latest?.stop && r.latest.blocker && !(r.latest.reroute && input.phase === "Revise"))
        throw new Error("Phase gate: " + r.latest.blocker.evidence);
      if (previous.phase === input.phase && !retry && asVerdict(r.latest?.result)?.kind === "blocked")
        throw new Error("The earlier block did not authorize a retry.");
    }
    return { call, index, retry, calls: h.calls, run: h.run };
  }
  // No replacement can write until every worker of the accepted block is proven settled.
  async function retryGate(r: Handoff, history: Pick<History, "run" | "calls">, earlier: StockCall) {
    const anchor = r.latest?.at;
    const inWindow = () => typeof anchor === "number" && Date.now() - anchor <= retryWindow;
    try {
      if (!earlier.childThreadId) throw new Error("Earlier call " + earlier.id + " has no recorded worker");
      // A restart can replace the call's worker, so every worker stock attributes to the call must be settled.
      const inventory = new Map([[earlier.childThreadId, earlier.id]]);
      const listed = await listWorkers(r);
      for (let offset = 0; offset < listed.length; offset += 200) {
        const threadIds = listed.slice(offset, offset + 200).map(t => t.id);
        const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: "workflows", threadIds });
        if (new Set(threads.map(t => t.threadId)).size !== threads.length)
          throw new Error("Conflicting stock worker metadata for threads " + threadIds.join(", "));
        for (const { threadId, metadata: m } of threads)
          if (m?.callId === earlier.id) {
            if (m.runId !== history.run.id || m.workflowWorker !== 1 || m.originThreadId !== r.owner)
              throw new Error("Missing or conflicting stock identity for worker " + threadId + " in call " + earlier.id);
            inventory.set(threadId, earlier.id);
          }
      }
      await checkWorkers(r, { run: history.run, calls: [earlier] }, inventory);
      await checkProcesses(r);
      if (!inWindow()) throw new Error("The settlement deadline has passed.");
      return undefined;
    } catch (error) {
      if (inWindow())
        return { pending: true as const, reason: "Workers of earlier call " + earlier.id + " are not yet proven settled: " + error };
      throw new Error("Retry clearance denied. Workers of run " + history.run.id + ", earlier call " + earlier.id +
        " were not proven settled within 10 minutes of block acceptance: " + error);
    }
  }
  function clearanceEvidence(r: Handoff, current: Evidence, open?: Rechecks, revision?: OwnerDecision) {
    const latest = Object.entries(r.evidence ?? {});
    const recent = open ? (r.acceptances ?? []).slice(-acceptanceWindow) : [];
    // Keep every referenced result even if it has aged out of the recent history.
    const entries = new Map<string, Pick<Acceptance, "phase" | "attempt" | "call" | "acceptanceId" | "fingerprint" |
      "meaning" | "result" | "requested" | "blocker" | "revision" | "pendingDecisionId">>();
    for (const [phase, { full, ...entry }] of latest)
      entries.set(acceptanceKey(entry), { ...entry, phase, fingerprint: full });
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
    const automatic = revision?.automatic && { id: revision.id, ...r.decisionSources?.[revision.id] };
    if (automatic) includeDecisionAcceptances(automatic.id, automatic);
    const priorRevisions = new Map<string, DecisionSource>();
    const answers = open && ownerAnswers(r).map(answer => {
      const source = r.decisionSources?.[answer.id];
      if (!source) return answer;
      includeDecisionAcceptances(answer.id, source);
      for (const id of source.priorRevisions ?? []) {
        if (priorRevisions.has(id)) continue;
        const prior = r.decisionSources?.[id];
        if (!prior) throw new Error("Missing automatic revision " + id + " for owner decision " + answer.id);
        includeDecisionAcceptances(id, prior);
        priorRevisions.set(id, prior);
      }
      return { id: answer.id, answer: answer.answer, kind: answer.kind, planRevision: answer.planRevision, ...source };
    });
    for (const { revision: link } of entries.values()) {
      if (link?.firstBlock && !entries.has(link.firstBlock))
        includeDecisionAcceptances(link.id, { firstBlock: link.firstBlock });
    }
    return {
      accepted: Array.from(entries, ([key, { phase, attempt, call, acceptanceId, fingerprint, meaning,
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
          context = { kind: "decision", decisionId: pendingDecisionId };
        return { phase, attempt, call, ...(acceptanceId && { acceptanceId }), fingerprint, result,
          match: { meaning: meaning !== undefined && meaning === current.meaning, full: fingerprint === current.full },
          ...(requested && { requested }), ...(context && { blocker: context }) };
      }),
      evidence: Object.fromEntries(latest.map(([phase, entry]) => [phase, acceptanceKey(entry)] as const)),
      ...(open && { rechecks, answers }),
      ...(automatic && { revision: automatic }),
      ...(priorRevisions.size && { priorRevisions: Object.fromEntries(priorRevisions) }),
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
    const { call, index, retry, calls, run } = await live(r, thread, input, bound);
    if (r.missingExitException &&
        ((stage === "Verify" && action === "begin" && r.args.entry !== "verify") ||
          (stage === "Archive" && (action === "begin" || action === "authorize")))) {
      if (!r.predecessor) throw new Error("Missing bound predecessor for the recorded missing-exit exception.");
      await releaseProof(r, r.missingExitException, r.predecessor);
    }
    const opts = options(r);
    const source = r.skills[stage as SkillPhase];
    if (stage in phaseSkills && !source) throw new Error("Missing installed skill selection for " + stage);
    const pending = stage === "Apply" || stage === "Verify" ? pendingPhaseDecision(r) : undefined;
    if (pending && (action === "begin" || action === "opened"))
      throw new Error("Owner decision or independent plan review pending: " + pending.id + ". " + pending.evidence);
    if (action === "begin") {
      const firstDirectVerify = stage === "Verify" && r.args.entry === "verify" && initialVerifyGrant(r, call.id);
      if (firstDirectVerify) {
        if (!r.predecessor) throw new Error("Missing bound predecessor for Verify-only clearance.");
        const chain = await releaseProof(r, r.missingExitException, r.predecessor);
        const checkpoint = verifyRetryCheckpoint(r, chain);
        if (!isDeepStrictEqual(checkpoint, r.args.verifyCheckpoint))
          throw new Error("Stock predecessor history differs from the reserved Verify checkpoint.");
        if (pendingRevision(r) || r.args.rechecks?.Review || !r.admitted.identity)
          throw new Error("Verify-only clearance requires the pinned change directory and an independently cleared Review.");
      }
      if (retry?.status === "failed")
        throw new Error("Failed call has no machine proof of an information-free repeat on unchanged inputs.");
      if (retry && !(r.clearance?.call === call.id && r.clearance.child === thread)) {
        const waiting = await retryGate(r, { run, calls }, retry);
        if (waiting) return waiting;
      }
      await checkProcesses(r);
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
      if (!r.intent)
        requireScopeAnswer(
          r,
          before,
          (revision?.automatic || r.args.revisionId === revision?.id) &&
            (stage === "Revise" || (stage === "Review" && r.revisedDecision === revision?.id)),
          { call: call.id, worker: thread },
        );
      const repairing =
        (stage === "Revise" && r.latest?.phase === "Review") ||
        (stage === "Apply" && r.latest?.phase === "Verify");
      if (repairing && !retry && r.latest?.attempt === r.args.attempt && r.latest.fingerprint !== before.full) {
        throw new Error(
          "Inputs changed after the independent finding. Resume for a fresh independent check.",
        );
      }
      if (
        stage === "Verify" &&
        (!r.applied || before.meaning !== r.reviewed?.meaning || before.mainSpecs !== r.reviewed.mainSpecs)
      ) {
        throw new Error("Reviewed plan or main specs changed before Verify. Resume for independent Review.");
      }
      if (
        !r.intent &&
        (await host.call("identity", r.workspace, opts)) !== r.admitted.identity
      ) {
        throw new Error("The pinned change directory changed at " + r.workspace.changeDir);
      }
      if (stage === "Apply") {
        if (
          !r.reviewed ||
          (r.applied || retry
            ? before.meaning !== r.reviewed.meaning || before.mainSpecs !== r.reviewed.mainSpecs
            : before.full !== r.reviewed.full)
        )
          throw new Error("Reviewed inputs changed. Resume for independent Review.");
      }
      if (stage === "Archive" && !r.intent && (!r.assessed || before.full !== r.verified?.full))
        throw new Error("Fresh clean Verify is required.");
      if (stage !== "Review" && stage !== "Verify" && !(stage === "Archive" && r.intent)) {
        await host.call(
          "writable",
          { workspace: r.workspace, roots: input.roots ?? [], unrestricted: input.unrestricted === true },
          opts,
        );
      }
      if (
        r.clearance &&
        r.clearance.call !== call.id &&
        r.latest?.call !== r.clearance.call &&
        retry?.id !== r.clearance.call &&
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
      // The plan as first admitted. Review compares a revision with it, since the live plan may already be edited.
      const approved = stage === "Review" && !r.latest && !r.approved
        ? await host.call("approvedPlan", r.workspace, opts) : undefined;
      if (review && (await host.call("snapshot", r.workspace, opts)).full !== before.full)
        throw new Error("Inputs changed during Review clearance.");
      const final = await live(r, thread, input);
      // Everything that can fail is prepared from the final live read before the handoff changes.
      const evidence = stage === "Archive" ? clearanceEvidence(r, before)
        : clearanceEvidence(r, before, outstandingRechecks(r, { calls: final.calls }), revision ?? r.decision);
      if (r.clearance?.call === call.id && r.clearance.child === thread) {
        records.current(r);
        if (before.full !== r.clearance.before.full && !r.intent)
          throw new Error("Inputs changed after clearance. Inspect this call before retrying.");
      } else {
        const step = automaticStep(r, final.calls, final.index, final.retry, call.id, thread);
        records.update(r, (v) => {
          const grants = v.writerEvidence.grants;
          if (!grants.some(w => w.run === v.workflowId && w.call === call.id && w.child === thread))
            grants.push({ run: v.workflowId!, attempt: v.args.attempt, call: call.id, child: thread, phase: stage });
          const prior = v.clearance;
          const original = retry && prior?.call === retry.id && prior.phase === stage ? prior.original ?? prior.before : undefined;
          v.clearance = { child: thread, phase: stage, call: call.id, before, ...(original && { original }) };
          delete v.beginRefusal;
          if (step && !v.automatic?.some(item => item.call === step.call)) (v.automatic ??= []).push(step);
          if (approved) v.approved ??= approved;
        });
      }
      const current = records.get(r.id);
      return {
        clearance: true,
        phase: stage,
        ...evidence,
        instruction: "The accepted list contains the original verdicts. The evidence map identifies the latest verdict per phase. Resolve verdict references to acceptanceId when present, otherwise to call." +
          (stage === "Archive" ? "" : " Rechecks identify outstanding checker findings and repairs. For decisions and revisions, fromRequest points to an accepted request, fromBlocker points to an observed blocker, and fromReview points to an accepted Review verdict. firstBlock and retryBlock identify the original or replacement accepted reports. A linked answer can carry an independent stock error directly. A finding records drift observed outside an accepted verdict. An answer's priorRevisions identifies entries in the priorRevisions map. A blocker's decisionId identifies the related owner decision, and revisionId identifies the revision that was already pending. Use the recorded owner answers in order."),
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
      // A worker digest cannot prove reading. Loop checks the installed bytes against the pin and supplies them.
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
    if (source && !c.opened && !(action === "result" && input.result?.kind === "blocked"))
      throw new Error("Open the selected installed skill before phase work.");
    if (stage === "Archive") {
      if (action === "observe" && r.intent) {
        records.current(r);
        return {
          workflowResult: {
            kind: "awaiting-writer-settlement" as const,
            findings: [],
            checks: [],
            evidence: "Archive is pending full writer settlement. The owning parent can run bb openspec-loop status " + r.id + " --json.",
          },
        };
      }
      if (r.intent) throw new Error("Recorded intent requires read-only observation.");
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
          // The date moved while the call slept. Repeat the native assessment on the same verified inputs.
          // Only the destination and assessment ID may differ, and no intent exists yet to retarget.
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
        // Read the helper's identity before the reservation commits, so a restart cannot leave a bare ID.
        const identity = await host.call("processIdentity", input.pid, opts);
        records.reserve(r, assessed, input.pid, generation, identity);
        return { invocation: assessed.invocation };
      }
    }
    if (action !== "result" || !input.result) throw new Error("Unexpected phase operation.");
    // A worker that reports while its own background work runs would record a verdict on unfinished checks.
    // A failed listing is accepted here: writer settlement still fails closed on it before release.
    const running = await listBackgroundTasks(thread).catch(() => []);
    if (running.length) {
      records.current(r);
      return { accepted: false, correction: {
        action: "result" as const,
        tasks: running.map(({ itemId, description }) => ({ id: itemId, description })),
        instruction: "Your background tasks are still running, so no result was recorded. Wait for them to exit inside this call, or stop them, then submit action result again in this same worker and call. If you stopped a task you could not wait for, report blocked and name it.",
      } };
    }
    const result = input.result;
    checkVerdict(stage, result);
    const after = await host.call("snapshot", r.workspace, opts);
    // A pending decision already fences continuation. Keep the verdict on the inputs checked at clearance.
    if (stage === "Verify" && !pending && r.args.entry === "verify" && initialVerifyGrant(r, call.id))
      verifyRetryInputs(r, after, r.args.verifyCheckpoint?.fingerprint);
    if ((stage === "Verify" || stage === "Review") && c.before.full !== after.full)
      throw new Error("The checked inputs changed during " + stage);
    let observation: Acceptance["blocker"];
    if (stage === "Review" && result.kind !== "blocked") {
      try {
        const { findings: issues } = await host.call(
          "review",
          { workspace: r.workspace, change: r.request.change, unstarted: !r.started },
          opts,
        );
        if (issues.length)
          observation = { kind: "native-review", evidence: issues.map(issue => issue.evidence).join("\n") };
      } catch (error) {
        observation = { kind: "native-review", evidence: "Native Review reassessment failed. " + String(error) };
      }
    }
    // A clean Review of a revised plan classifies the revision. An automatic revision ruled beyond scope goes to the owner.
    const revising = pendingRevision(r);
    let beyond: Pick<OwnerDecision, "question" | "evidence" | "consequence" | "planRevision"> | undefined;
    if (stage === "Review" && result.kind === "clean" && revising && r.revisedDecision === revising.id) {
      if (!result.scope || !result.scopeReason)
        throw new Error("Invalid Review verdict: a Review after a plan revision requires scope (within-scope or beyond-scope) and scopeReason.");
      if (revising.automatic && result.scope === "beyond-scope") {
        beyond = {
          planRevision: true,
          question: "Review ruled the automatic plan revision beyond the approved scope: " + result.scopeReason +
            " Should the revision go ahead?",
          evidence: "Proposed revision: " + revising.question + " " + revising.evidence + "\nReview reason: " + result.scopeReason,
          consequence: "Revise receives the answer, then an independent Review judges the plan against the approved scope and your answer.",
        };
      }
    }
    // After an interrupted writer, only a within-scope Review clears the partial work. An unclassified effect is uncertain, so it is held.
    const interruptedWriter = r.interrupted?.phase === "Review" ? undefined : r.interrupted;
    if (stage === "Review" && result.kind !== "blocked" && interruptedWriter && !beyond && result.scope !== "within-scope") {
      const why = result.scopeReason ?? "Review did not classify the scope.";
      beyond = {
        planRevision: false,
        question: "Review could not clear the work left by the interrupted " + interruptedWriter.phase + " writer: " + why +
          " Should the change continue?",
        evidence: "Interrupted " + interruptedWriter.phase + " call " + interruptedWriter.call + ". Review " +
          (result.scope ? "ruled " + result.scope : "gave no scope") + ": " + why,
        consequence: "Review runs again with your answer before any writer edits, and Apply then inspects the partial work first.",
      };
    }
    if ((input.processes?.length || input.decision) && result.kind !== "blocked")
      throw new Error("Record pending processes or a scope decision in a blocked result.");
    const drift = stage === "Apply" && !pending ? scopeChange(r, after) : undefined;
    const permission = result.kind === "blocked" ? await nativePermission(call, thread) : undefined;
    let requestedDecision = pending || permission || input.decision?.kind === "permission" ? undefined : drift ?? input.decision;
    const blocker = pending ?? drift ?? permission;
    const retryable = result.kind === "blocked" && result.retryable === true &&
      (stage === "Apply" || stage === "Verify") && !retry && !blocker &&
      (!input.decision || input.decision.kind === "routine");
    const first = retry?.status === "succeeded"
      ? r.acceptances?.find(entry => entry.call === retry.id && !entry.superseded) : undefined;
    if (retryable) requestedDecision = undefined;
    else if (retry && result.kind === "blocked" && !blocker) {
      const base = requestedDecision ?? (!input.decision ? first?.requested : undefined);
      if (base) requestedDecision = { ...base, evidence: base.evidence + (first
        ? "\nFirst blocked report: " + (first.result as { evidence: string }).evidence : "") + "\nRetry blocked report: " + result.evidence };
    }
    if (beyond || pending) observation ??= { kind: pending?.planRevision ? "revision" : "decision",
      evidence: (beyond ?? pending)!.evidence };
    if (requestedDecision?.planRevision && stage === "Apply")
      observation = { kind: "revision", evidence: requestedDecision.evidence };
    if (permission || input.decision?.kind === "permission")
      observation = { kind: "permission", evidence: permission ?? input.decision!.evidence };
    // Both observed drift and a validated request use the same revision budget.
    const automatic = stage === "Apply" && !!requestedDecision?.planRevision &&
      (r.autoRevisions ?? 0) < autoRevisionLimit;
    // Under an open Revise interruption the retry's own clearance already contains the interrupted edits.
    const guard = r.interrupted?.phase === "Revise" ? r.interrupted.before ?? r.interrupted.trusted ?? c.before : c.original ?? c.before;
    if (
      stage === "Revise" &&
      (after.implementation !== guard.implementation || after.mainSpecs !== guard.mainSpecs)
    )
      throw new Error("Planning changed the implementation or canonical specs.");
    let assessed: Handoff["assessed"];
    if (stage === "Verify" && result.kind === "clean" && !pending) {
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
    if (stage === "Archive" && result.kind !== "blocked")
      throw new Error("Archive success requires confirmed disk evidence.");
    if ((await host.call("snapshot", r.workspace, opts)).full !== after.full)
      throw new Error("Inputs changed while recording phase evidence.");
    await live(r, thread, input);
    // A direct Verify attempt has no Revise or Review calls, so it stops and resume carries the revision.
    // A repeated result under the still-unreviewed automatic revision keeps the reroute.
    const rerouting = !permission && r.args.entry !== "verify" && stage === "Apply" &&
      (automatic || pending?.automatic === true);
    // A checker that reports findings again on the workspace it checked last time, after a repair was accepted, made
    // no progress however it words them. The existing round limit still applies.
    const checked = stage === "Review" || stage === "Verify" ? r.progress?.[stage] : undefined;
    const stalled = result.kind === "findings" && (stage === "Review" || stage === "Verify") &&
      ((!!checked?.repaired && checked.fingerprint === after.full) || (checked?.rounds ?? 0) + 1 >= autoRounds);
    if (stalled) observation ??= { kind: "checker-progress", evidence: checked?.repaired && checked.fingerprint === after.full
      ? "The checker reported findings again on unchanged inputs after repair."
      : "The checker reached the limit of " + autoRounds + " rounds." };
    const stopped = stalled || (observation && !rerouting &&
      (observation.kind !== "native-review" || result.kind === "clean"));
    records.update(r, (v) => {
      const previous = v.acceptances ?? [];
      const acceptanceId = previous.some(entry => entry.call === call.id) ? randomUUID() : undefined;
      const key = acceptanceId ?? call.id;
      // Revise and Review resolve against the current automatic revision, whose ID the attempt's args never carry.
      const pendingNow = pendingRevision(v);
      const revisionId = pendingNow?.automatic ? pendingNow.id : v.args.revisionId;
      let revision: Acceptance["revision"];
      if (pending?.planRevision && observation?.kind === "revision") revision = { id: pending.id };
      if (beyond) {
        const id = randomUUID();
        v.decision = { ...beyond, id };
        (v.decisionSources ??= {})[id] = {
          fromReview: key,
          ...(beyond.planRevision
            ? { priorRevisions: [revising!.id] }
            : { interruptedWriter: { phase: interruptedWriter!.phase, call: interruptedWriter!.call } }),
        };
        revision = { id, source: "review" };
      }
      else if (requestedDecision) {
        // Past the limit recordRevision keeps the decision with the owner and lists the earlier automatic revisions.
        if (stage === "Apply" && requestedDecision.planRevision) {
          const source = drift ? { fromBlocker: key, question: drift.question, consequence: drift.consequence }
            : { fromRequest: key };
          recordRevision(v, requestedDecision, { call: call.id, worker: thread }, source);
          revision = { id: v.decision!.id, source: drift ? "blocker" : "requested",
            ...(first && { firstBlock: acceptanceKey(first) }) };
        } else {
          const id = randomUUID();
          v.decision = { ...requestedDecision, id };
          (v.decisionSources ??= {})[id] = {
            fromRequest: input.decision ? key : acceptanceKey(first!),
            ...(first && { firstBlock: acceptanceKey(first) }),
            ...(retry && { retryBlock: key }),
          };
        }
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
        ...(input.decision && { requested: input.decision }),
        ...(retryable && { retryable: true as const }),
        ...(rerouting && { reroute: "revise" as const }),
        ...(observation && { blocker: observation }),
        ...(stopped && { stop: true as const }),
      };
      v.latest = latest;
      const { at: _at, ...acceptance } = {
        ...latest, run: v.workflowId!, meaning: after.meaning, ...(revision && { revision }),
        ...(pending && observation?.kind === "decision" && { pendingDecisionId: pending.id }),
      };
      if (stage === "Review" || stage === "Verify") {
        if (result.kind === "clean") delete v.progress?.[stage];
        else if (result.kind === "findings")
          (v.progress ??= {})[stage] = { rounds: (checked?.rounds ?? 0) + 1, fingerprint: after.full, repaired: false };
      } else if (result.kind === "done" && !observation && v.progress) {
        const open = v.progress[stage === "Revise" ? "Review" : "Verify"];
        if (open && (stage === "Revise" || stage === "Apply")) open.repaired = true;
      }
      v.evidence = {
        ...v.evidence,
        [stage]: { attempt: r.args.attempt, call: call.id, ...(acceptanceId && { acceptanceId }),
          result, meaning: after.meaning, full: after.full },
      };
      if (input.processes?.length) {
        const writer = v.writerEvidence.grants.find(w =>
          w.run === v.workflowId && w.call === c.call && w.child === c.child);
        if (!writer) throw new Error("Missing clearance witness for process report.");
        writer.processes = [...new Set([...(writer.processes ?? []), ...(c.processes ?? []), ...input.processes])];
        v.clearance!.processes = writer.processes;
      }
      // The writer that accounted for the partial work, or the Review of an interrupted Review, ends the interruption.
      if ((stage === "Apply" && result.kind === "done" && !observation) ||
          (stage === "Review" && result.kind !== "blocked" && !stopped && v.interrupted?.phase === "Review"))
        delete v.interrupted;
      if (stage === "Revise" && result.kind === "done" && revisionId)
        v.revisedDecision = revisionId;
      if (stage === "Review" && result.kind === "clean" && !observation) {
        if (revisionId) v.reviewedDecision = revisionId;
        // Keep this revision's own verdict: the evidence record holds only the latest Review.
        if (revising?.automatic && result.scopeReason) {
          const step = v.automatic?.find(s => s.kind === "plan-revision" && s.revisionId === revising.id);
          if (step) {
            step.verdict = result.scope + ": " + result.scopeReason + " (" + result.evidence + ")";
            v.decisionSources![revising.id].fromReview = key;
          }
        }
        v.reviewed = after;
        delete v.applied;
      }
      if (stage === "Apply" && result.kind === "done" && !observation) v.applied = after;
      if (assessed) {
        v.verified = after;
        v.checks = result.checks;
        v.assessed = assessed;
      }
      // A new submission replaces the current verdict for its call. Keep earlier verdicts that decisions still cite.
      const referenced = new Set(Object.values(v.decisionSources ?? {}).flatMap(decisionAcceptances));
      for (const entry of [...previous, acceptance]) {
        if (entry.revision?.firstBlock) referenced.add(entry.revision.firstBlock);
      }
      const kept = previous.filter(entry => entry.call !== call.id || referenced.has(acceptanceKey(entry)))
        .map(entry => entry.call === call.id ? { ...entry, superseded: true as const } : entry);
      const history = [...kept, acceptance];
      const latestKeys = new Set(Object.values(v.evidence).map(acceptanceKey));
      v.acceptances = history.filter((entry, index) => index >= history.length - acceptanceKeep ||
        referenced.has(acceptanceKey(entry)) || latestKeys.has(acceptanceKey(entry)));
    });
    const saved = records.get(r.id);
    if (stage !== "Archive") return { workflowResult: phaseReceipt(saved, r.args, run.id, saved.latest!) };
    return result;
  }
  function automaticStep(r: Handoff, calls: StockCall[], index: number, retry: StockCall | undefined,
    call: string, worker: string): AutomaticStep | undefined {
    const ids = { run: r.workflowId, call, worker };
    if (retry) {
      const failed = retry.status === "failed";
      return runStep({ at: Date.now(), kind: failed ? "failed-call-retry" : "blocked-retry", reason: retryReason(r, retry) }, ids);
    }
    if (r.args.entry === "verify" && calls[index]?.phase === "Apply" && !calls.slice(0, index).some(c => c.phase === "Apply"))
      return runStep({ at: Date.now(), kind: "verify-repair",
        reason: "Direct Verify findings were routed to repair and an independent re-Verify" }, ids);
    return undefined;
  }
  // Background coordinator: one single-flight pass over open handoffs with the recovery policy. It runs the same
  // advance and status transitions the owning parent uses and never submits for a handoff those guards refuse.
  const unsettled = new Map<string, Promise<unknown>>();
  let pass: Promise<void> | undefined;
  let rerun = false;
  function reconcile(): Promise<void> {
    if (pass) { rerun = true; return pass; }
    pass = (async () => {
      try { do { rerun = false; await reconcilePass(); } while (rerun); } finally { pass = undefined; }
    })();
    return pass;
  }
  const reconcileDue = (r: Handoff, now: number) => r.reconciliation?.nextCheckAt
    ?? r.automatic?.find(s => s.kind === "deferral" && s.run === r.workflowId)?.dueAt ?? now;
  // When each handoff was last attempted. Lost on reload, which only restarts the rotation.
  const lastChecked = new Map<string, number>();
  async function reconcilePass() {
    const now = Date.now();
    const open = records.open();
    for (const id of lastChecked.keys()) if (!open.some(r => r.id === id)) lastChecked.delete(id);
    // Handoffs not yet due are skipped, and the rest go least recently checked first, so more than a batch cannot starve.
    const selected = open
      .filter(r => r.args.recovery && !r.staleRelease && !unsettled.has(r.id) && reconcileDue(r, now) <= now &&
        !(awaitingOwner(r.decision) && !r.ownerStopped))
      .sort((a, b) => (lastChecked.get(a.id) ?? 0) - (lastChecked.get(b.id) ?? 0) || reconcileDue(a, now) - reconcileDue(b, now))
      .slice(0, reconcileBatch);
    for (const r of selected) { lastChecked.set(r.id, now); await reconcileOne(r); }
  }
  function noteReconciliation(r: Handoff, reason: string) {
    try {
      records.reconciliation(r.id, { at: Date.now(), reason: reason.slice(0, 300), nextCheckAt: Date.now() + reconcileRetry },
        { attempt: r.args.attempt, run: r.workflowId });
    } catch { /* the handoff is gone */ }
  }
  async function reconcileOne(r: Handoff) {
    const operation = (async () => {
      const owner = await ownerState(r.owner);
      if (owner !== "live") return { reason: "The owning parent thread is " + owner + ". Nothing is submitted in the background." };
      if (r.workflowId && !r.ownerStopped) {
        const h = await stockFor(r).history(r.workflowId);
        return terminal(h.run.status) ? { result: await advance(r.owner, r.workflowId) } : {};
      }
      return { result: await status(r.owner, r.id) };
    })();
    const settled = operation.finally(() => { unsettled.delete(r.id); });
    unsettled.set(r.id, settled);
    settled.catch(() => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">(resolve => { timer = setTimeout(() => resolve("timeout"), reconcileTimeout); });
    try {
      const outcome = await Promise.race([settled, timeout]);
      if (outcome === "timeout") return noteReconciliation(r, "The background operation exceeded " + reconcileTimeout / 1000 + " seconds.");
      if (outcome.reason) return noteReconciliation(r, outcome.reason);
      // A settlement blocker is neither error nor success: claims and any record stay, and status shows it live.
      const result = outcome.result as { settlement?: unknown; settling?: unknown } | null | undefined;
      if (result && (result.settlement || result.settling)) return;
      if (records.get(r.id).reconciliation) records.reconciliation(r.id, undefined, { attempt: r.args.attempt, run: r.workflowId });
    } catch (error) {
      noteReconciliation(r, String(error instanceof Error ? error.message : error));
    } finally { clearTimeout(timer); }
  }
  return {
    reconcile,
    // True when a thread is the owning parent of an open recovery handoff, or a worker that parent owns.
    involves: (...threads: (string | null | undefined)[]) =>
      records.open().some(r => r.args.recovery && threads.includes(r.owner)),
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
      // A repeated stop rechecks the run in stock like status does; the first stop sends directly so its error is recorded.
      let reply: unknown;
      const onReply = (v: unknown) => { reply = v; };
      const settled = r.cancellation ? await reconcileCancellation(r, onReply) : runId ? await cancelRun(r.id, runId, r, onReply) : records.get(r.id);
      // The stock reply of this invocation's own request comes first; Loop's report fields win any overlap.
      const stock = reply && typeof reply === "object" && !Array.isArray(reply) ? reply : {};
      return { ...stock, ...await report(settled) };
    },
    answer(owner: string, id: string, attempt: string, decisionId: string, answer: string) {
      const r = records.owner(owner, id);
      if (r.closed || r.outcome || r.args.attempt !== attempt || r.decision?.id !== decisionId || r.decision.answer || r.decision.automatic)
        throw new Error("Stale owner decision.");
      records.update(r, (v) => {
        v.decision!.answer = answer;
        v.answers = ownerAnswers(v);
      });
      return { accepted: true };
    },
    async resolve(owner: string, id: string, intentId: string, observation: string) {
      // The row is read once any other settlement of this handoff has ended. Status runs after, since it settles too.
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
        // A deleted owner or new activity after the re-observation must keep the holds.
        await intentProof(r, true);
        if (await ownerState(r.owner) !== "live") throw new Error("The owning parent is no longer live; the holds stay.");
        records.resolve(r, intentId, observation);
      });
      return resolved ?? status(owner, id);
    },
  };
}
