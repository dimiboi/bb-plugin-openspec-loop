import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { hostContract, sameWorkspace, workspace, type Evidence } from "./host-contract.ts";
import {
  matches,
  openHandoffs,
  terminal,
  type Record as Handoff,
  type Answer,
  type Rechecks,
  type Request,
} from "./handoffs.ts";
import { phaseSkills, type Selections, type SkillPhase } from "./phase-skills.ts";
import { stockCli, type History } from "./stock.ts";
import { workerSelection, workflowSource } from "./workflow.ts";

const location = z.string().trim().min(1);
const finding = z.object({ location, evidence: location, expected: location });
export const verdict = z.object({
  kind: z.enum(["done", "clean", "findings", "blocked"]),
  findings: z.array(finding),
  checks: z.array(z.string()),
  evidence: location,
});
const decision = z.object({
  question: location,
  evidence: location,
  consequence: location,
  planRevision: z.boolean(),
});
export const phaseInput = z.object({
  action: z.enum(["begin", "opened", "created", "result", "observe", "archive-info", "authorize"]),
  handoff: z.string(),
  attempt: z.string(),
  phase: z.enum(["Propose", "Review", "Revise", "Apply", "Verify", "Archive"]),
  roots: z.array(z.string()).optional(),
  unrestricted: z.boolean().optional(),
  source: z.string().optional(),
  digest: z.string().optional(),
  result: verdict.optional(),
  processes: z.array(z.string()).optional(),
  decision: decision.optional(),
  pid: z.number().int().min(2).optional(),
});
type Input = z.infer<typeof phaseInput>;
type Verdict = z.infer<typeof verdict>;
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
  if (result.kind === "blocked") return;
  if (phase === "Review" || phase === "Verify") {
    if (result.kind === "findings" && result.findings.length) return;
    if (
      result.kind === "clean" &&
      !result.findings.length &&
      (phase !== "Verify" || result.checks.some((s) => s.trim()))
    )
      return;
  } else if (result.kind === "done" && !result.findings.length) return;
  throw new Error(
    "Invalid " +
      phase +
      " verdict: supply located findings or a clean checker verdict. Clean Verify requires a nonblank check.",
  );
}
// Stock owns the call history. Fold the accepted prefix over the evidence
// carried into this attempt, including a Loop result whose stock response was lost.
function outstandingRechecks(r: Handoff, history: History): Rechecks {
  const open = structuredClone(r.args.rechecks ?? {});
  const latest = r.latest;
  if (latest?.attempt !== r.args.attempt) return open;
  const last = history.calls.findIndex((call) => call.id === latest.call);
  if (last < 0) throw new Error("Stock history is missing the last accepted call " + latest.call);
  for (const call of history.calls.slice(0, last + 1)) {
    const stage = call.phase;
    if (stage !== "Review" && stage !== "Verify" && stage !== "Apply" && stage !== "Revise") continue;
    if (call.id !== latest.call && call.status !== "succeeded") continue;
    const parsed = verdict.safeParse(call.id === latest.call ? latest.result : call.result);
    if (!parsed.success) continue;
    const result = parsed.data;
    try {
      checkVerdict(stage, result);
    } catch {
      continue;
    }
    if (stage === "Review" || stage === "Verify") {
      if (result.kind === "clean") delete open[stage];
      if (result.kind === "findings") open[stage] = { verdict: result, repairs: [] };
    } else if (result.kind === "done") open[stage === "Apply" ? "Verify" : "Review"]?.repairs.push(result);
  }
  return open;
}

function ownerAnswers(r: Handoff): Answer[] {
  // Older submissions stored only their latest scoped answer.
  const answers = [...(r.answers ?? r.args.answers ?? (r.args.decision ? [r.args.decision] : []))];
  if (r.decision?.answer && !answers.some((a) => a.id === r.decision!.id))
    answers.push({ ...r.decision, answer: r.decision.answer });
  return answers;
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

// Stock's output schema accepts whitespace. workflowSource.valid checks its meaning before routing.
const stockText = z.string().min(1);
const stockVerdict = z.strictObject({
  ...verdict.shape,
  evidence: stockText,
  checks: z.array(stockText),
  findings: z.array(z.strictObject({ location: stockText, evidence: stockText, expected: stockText })),
});
const historicalArgs = z.object({
  handoff: z.string(),
  attempt: z.string().min(1),
  change: z.string(),
  workspace,
  entry: z.enum(["propose", "revise", "review", "reconcile"]),
  prior: z.unknown().optional(),
  decision: z.unknown().optional(),
});
type SettlementArgs = z.infer<typeof historicalArgs>;

// Check the observed phase trace against workflowSource, including the exact terminal return value.
function checkCallOrder(args: SettlementArgs, h: History) {
  let expected: string | null = { propose: "Propose", revise: "Revise", review: "Review", reconcile: "Archive" }[args.entry];
  let previous = "entry " + args.entry;
  let prior: unknown = { decision: args.decision ?? null, prior: args.prior ?? null };
  let output: unknown;
  let round = 0;
  let previousFindings = "";
  let repairInput: unknown;
  for (const call of h.calls) {
    if (!expected || call.phase !== expected)
      throw new Error("Conflicting call " + call.id + " (" + call.phase + ") after " + previous +
        ": expected " + (expected ?? "workflow end"));
    previous = "call " + call.id;
    if (call.status !== "succeeded" && call.result == null) break;
    const parsed = stockVerdict.safeParse(call.result);
    if (!parsed.success) throw new Error("Missing or invalid stock verdict for call " + call.id);
    if (call.status !== "succeeded") break;
    // Keep the original JSON for stock's progress key and returned evidence.
    const result = call.result as Verdict;
    const validEvidence = !!result.evidence.trim();
    if (call.phase === "Archive") {
      output = result;
      expected = null;
    } else if (call.phase === "Review" || call.phase === "Verify") {
      round++;
      if (validEvidence && result.kind === "blocked") {
        output = result;
        expected = null;
      } else if (validEvidence && result.kind === "clean" && !result.findings.length &&
          (call.phase === "Review" || result.checks.some(c => c.trim()))) {
        expected = call.phase === "Review" ? "Apply" : "Archive";
        round = 0;
        previousFindings = "";
      } else if (validEvidence && result.kind === "findings" && result.findings.length && verdict.safeParse(result).success) {
        const key = JSON.stringify([result.evidence.split(" ")[0], result.findings]);
        if (round === 8 || key === previousFindings) {
          output = { kind: "blocked", reason: "Review or repair made insufficient progress", verdict: result };
          expected = null;
        } else {
          expected = call.phase === "Review" ? "Revise" : "Apply";
          repairInput = result;
          previousFindings = key;
        }
      } else if (round === 8) {
        const correction = "Invalid checker verdict. Repeat the full check with located findings or a valid clean result.";
        output = { kind: "blocked", reason: "Checker did not produce a valid verdict in eight rounds",
          prior: { prior, correction, verdict: result } };
        expected = null;
      }
    } else if (validEvidence && result.kind === "done" && !result.findings.length) {
      prior = round ? { verdict: repairInput, repair: result } : result;
      expected = call.phase === "Apply" ? "Verify" : "Review";
    } else {
      const field = round ? "repair" : call.phase === "Apply" ? "applied" : "prior";
      output = { kind: "blocked", [field]: result };
      expected = null;
    }
  }
  const last = h.calls.at(-1);
  if (!last && h.run.phase !== null && h.run.phase !== expected)
    throw new Error("Missing calls for run " + h.run.id + " to reach phase " + h.run.phase + " from " + previous);
  if (h.run.status === "succeeded" && (expected || h.run.phase !== last?.phase || !isDeepStrictEqual(h.run.result, output)))
    throw new Error("Conflicting result for run " + h.run.id + " and final " + previous);
  if (last && h.run.phase !== last.phase && (expected === null || h.run.phase !== expected))
    throw new Error("Conflicting phase " + h.run.phase + " for run " + h.run.id + " after " + previous);
}

function checkTerminalError(row: History["run"] | History["calls"][number]) {
  if (row.status === "succeeded" && row.error != null)
    throw new Error("Conflicting error for succeeded " + row.type + " " + row.id);
  if (row.type === "run" && !row.error?.trim()) {
    if (row.status === "failed") throw new Error("Missing failure evidence for run " + row.id);
    if (row.status === "cancelled") throw new Error("Missing cancellation reason for run " + row.id);
  }
}

function checkSettlementHistory(args: SettlementArgs, h: History, inventory: Map<string, string>,
  predecessor: History | undefined, bound?: Handoff) {
  const calls = new Map(h.calls.map(call => [call.id, call]));
  const latest = bound?.latest?.attempt === args.attempt ? bound?.latest : undefined;
  const witnesses = [...(bound?.priorWorkers ?? []), bound?.clearance, latest];
  for (const witness of witnesses) {
    if (!witness) continue;
    const call = calls.get(witness.call);
    if (!call || call.phase !== witness.phase ||
        (witness === latest && call.result != null && !isDeepStrictEqual(call.result, latest.result)))
      throw new Error("Missing or conflicting stock evidence for recorded call " + witness.call);
    if (inventory.get(witness.child) !== witness.call)
      throw new Error("Missing or conflicting worker " + witness.child + " for recorded call " + witness.call);
  }
  const workerCounts = new Map<string, number>();
  for (const [threadId, callId] of inventory) {
    if (!calls.has(callId)) throw new Error("Missing call " + callId + " for worker " + threadId + " in run " + h.run.id);
    workerCounts.set(callId, (workerCounts.get(callId) ?? 0) + 1);
  }
  if (h.run.status === "succeeded" && !h.calls.length) throw new Error("Missing calls for " + h.run.id);
  const last = h.calls.at(-1);
  if (h.run.status !== "succeeded" && h.run.result != null)
    throw new Error("Conflicting result for " + h.run.status + " run " + h.run.id);
  checkTerminalError(h.run);
  let firstLive: string | undefined;
  for (const [index, call] of h.calls.entries()) {
    if (!terminal(call.status)) throw new Error("Call " + call.id + " is " + call.status);
    checkTerminalError(call);
    if (call.status !== "succeeded" && (h.run.status === "succeeded" || call !== last))
      throw new Error("Conflicting history: run " + h.run.id + " is " + h.run.status + ", call " + call.id + " is " + call.status);
    if (call.status === "succeeded" && call.result == null)
      throw new Error("Missing settled result for call " + call.id);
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
      checkTerminalError(run);
      if (run.replaySafetyVersion !== 1)
        throw new Error("Conflicting predecessor run " + run.id + " for cached call " + call.id);
      const origin = predecessor.calls[index];
      if (origin) checkTerminalError(origin);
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
  checkCallOrder(args, h);
}

export function loop(bb: BbPluginApi, stock = stockCli) {
  const records = openHandoffs(bb.storage.database());
  const host = bb.hosts.experimental_client({ contract: hostContract });
  const options = (r: Handoff) => ({ hostId: r.hostId });
  const stockFor = (r: Handoff) => stock(bb.server.loopbackBaseUrl, r.projectId, r.owner);
  async function selections(
    projectId: string,
    environmentId: string,
    hostId: string,
    checkout: string,
    existing: boolean,
  ) {
    const { provider } = workerSelection;
    const workspace = { projectId, environmentId };
    const { skills } = await bb.sdk.skills.list(workspace);
    const selected: Selections = {};
    for (const [phase, name] of Object.entries(phaseSkills)) {
      if (phase === "Propose" && existing) continue;
      const native = await host.call("nativeSkill", { checkout, provider, name }, { hostId });
      if (native) {
        selected[phase as SkillPhase] = native;
        continue;
      }
      const candidates = skills.filter(
        (s) => s.name === name && (s.provider === null || s.provider === provider),
      );
      const skill = candidates[0];
      if (!skill || candidates.length !== 1)
        throw new Error(phase + " requires one resolvable installed skill named " + name);
      const { content } = await bb.sdk.skills.getContent({
        ...workspace,
        skillId: skill.id,
        path: "SKILL.md",
      });
      selected[phase as SkillPhase] = {
        name,
        path: skill.filePath,
        skillId: skill.id,
        digest: createHash("sha256").update(content).digest("hex"),
      };
    }
    return selected;
  }
  async function bind(r: Handoff, hint?: string) {
    if (r.workflowId) return r;
    const client = stockFor(r);
    const recent = await client.list();
    // Stock exposes at most 50 runs. Leave an older submission pending when
    // this page can no longer establish that its match is unique.
    if (
      recent.length === 50 &&
      !recent.some((run) => run.createdAt !== undefined && run.createdAt < r.reservedAt)
    ) {
      throw new Error(
        "Stock history no longer covers the submission at " +
          r.workspace.changeDir +
          ". Inspect the pending handoff " +
          r.id,
      );
    }
    const candidates = recent.filter(
      (s) => s.originThreadId === r.owner && s.environmentId === r.environmentId,
    );
    const ids = new Set(candidates.map((c) => c.id));
    if (hint) ids.add(hint);
    const found: string[] = [];
    for (const id of ids) if (matches(r, (await client.history(id)).run)) found.push(id);
    if (found.length > 1)
      throw new Error("Conflicting stock submissions for " + r.id + ": " + found.join(", "));
    if (found.length === 1) {
      const latest = records.get(r.id);
      if (latest.args.attempt !== r.args.attempt) throw new Error("Submission changed while binding.");
      if (!latest.workflowId)
        records.update(latest, (v) => {
          v.workflowId = found[0];
        });
      else if (latest.workflowId !== found[0]) throw new Error("Another workflow is already bound.");
    }
    return records.get(r.id);
  }
  const submission = (r: Handoff) => ({
    handoff: r.id,
    submit: true,
    script: workflowSource,
    args: r.args,
    ...(r.predecessor && { resumeRunId: r.predecessor }),
  });
  async function start(owner: string, request: Request) {
    const existing = records.existing(owner, request);
    if (existing) return status(owner, existing.id);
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
    await stock(bb.server.loopbackBaseUrl, parent.projectId, owner).validate(workflowSource);
    const skills = await selections(
      parent.projectId,
      env.id,
      env.hostId,
      env.path,
      !!request.fromExistingPlan,
    );
    const input = { cwd: env.path, change: request.change, checkout: request.checkout, store: request.store };
    const target = request.fromExistingPlan
      ? await host.call("admit", input, { hostId: env.hostId })
      : { workspace: await host.call("preflight", input, { hostId: env.hostId }), handoff: undefined };
    const created = records.create(
      {
        owner,
        projectId: parent.projectId,
        environmentId: env.id,
        hostId: env.hostId,
        workspace: target.workspace,
        admitted: target.handoff,
        skills,
        skillProvider: workerSelection.provider,
      },
      request,
    );
    return created.submit ? submission(created.record) : status(owner, created.record.id);
  }
  async function status(owner: string, id?: string, hint?: string) {
    const r = id ? records.owner(owner, id) : records.rows().find((item) => item.owner === owner);
    if (!r) return null;
    return report(r.closed ? r : await bind(r, hint));
  }
  async function report(r: Handoff, unsettled?: Handoff["inspection"]) {
    const h = r.workflowId ? await stockFor(r).history(r.workflowId).catch(() => undefined) : undefined;
    // Include closeout recorded during the history read only for the same bound attempt.
    const latest = records.get(r.id);
    if (latest.args.attempt === r.args.attempt && latest.workflowId === r.workflowId) r = latest;
    const call = h?.calls.at(-1);
    const stockStatus = h?.run.status ?? (r.workflowId ? "unavailable" : "submission-pending");
    const inspection = r.closed ? r.inspection : (unsettled ?? r.inspection);
    const disposition = r.outcome ? "confirmed-archive"
      : r.ownerClosure ? "owner-closed"
      : r.closed ? "owner-resolved"
      : inspection ? "inspection"
      : "pending";
    return {
      disposition,
      inspectionReason: r.outcome ? undefined : inspection?.differences[0],
      stockStatus,
      handoff: r.id,
      workflowId: r.workflowId,
      change: r.request.change,
      attempt: r.args.attempt,
      submit: false,
      state: r.ownerClosure ? "owner-closed" : r.closed ? (r.outcome ? "archived" : "resolved") : stockStatus,
      phase: r.ownerClosure ? r.ownerClosure.phase : call?.phase,
      child: r.ownerClosure ? r.ownerClosure.child : call?.childThreadId,
      stockResult: r.ownerClosure ? r.ownerClosure.stockResult : h?.run.result ?? call?.result,
      ...(r.ownerClosure && { ownerClosure: r.ownerClosure }),
      latest: r.latest,
      decision: r.decision,
      outcome: r.outcome,
      inspection,
      active: r.workspace.changeDir,
      archive: r.intent?.destination,
      lastAction: r.intent?.lastAction,
      processes: [
        ...(r.clearance?.processes ?? []),
        ...(r.nativePid && !r.closed ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : []),
      ],
    };
  }
  async function settled(r: Handoff) {
    if (!r.workflowId) throw new Error("Stock submission is still pending.");
    const h = await stockFor(r).history(r.workflowId);
    if (!terminal(h.run.status)) throw new Error("The bound stock workflow must be terminal.");
    const children = new Set(h.calls.flatMap((c) => (c.childThreadId ? [c.childThreadId] : [])));
    for (const threadId of children) {
      const child = await bb.sdk.threads.get({ threadId });
      if (child.status === "active") throw new Error("Worker still active: " + threadId);
    }
    await checkProcesses(r);
    return h;
  }
  async function settlementChain(r: Handoff, boundId: string) {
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
      const history: History = await stock.history(runId, true).catch(error => {
        throw new Error("Cannot verify stock history for " + runId + ": " + error);
      });
      const { run } = history;
      let args: SettlementArgs;
      if (runId === boundId) {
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
  // Restart recovery can replace the stock call's child without counting a provider retry.
  // Stock seeds each worker with its run and call at spawn, before attaching it to the call.
  async function workerInventory(r: Handoff, inventories: Map<string, Map<string, string>>,
    callRuns: Map<string, string>, childCalls: Map<string, string>) {
    const seen = new Set<string>();
    // One listing includes both live and archived threads even as stock cleans them up.
    const listed = await bb.sdk.threads.list({
      projectId: r.projectId, originPluginId: "workflows", includeHidden: true,
    });
    for (let offset = 0; offset < listed.length; offset += 200) {
      const batch = listed.slice(offset, offset + 200);
      const threadIds = batch.map(t => t.id);
      const { threads } = await bb.sdk.threads.experimental_listPluginMetadata({ pluginId: "workflows", threadIds });
      const byId = new Map(threads.map(t => [t.threadId, t.metadata]));
      if (byId.size !== threads.length)
        throw new Error("Conflicting stock worker metadata for threads " + threadIds.join(", "));
      for (const worker of batch) {
        const { id, environmentId, status, runtime, queuedWork, activity, hasPendingInteraction } = worker;
        const m = byId.get(id);
        const recordedCall = childCalls.get(id);
        const runId = typeof m?.runId === "string" ? m.runId : "";
        const callRun = typeof m?.callId === "string" ? callRuns.get(m.callId) : undefined;
        if (callRun && callRun !== runId)
          throw new Error("Conflicting run for worker " + id + " in call " + m?.callId +
            ": expected " + callRun + ", found " + (runId || "(unknown)"));
        const workers = inventories.get(runId);
        if (!workers && !recordedCall && worker.lifecycleOwnerThreadId !== r.owner) continue;
        if (m?.workflowWorker !== 1 || m.originThreadId !== r.owner || !runId ||
            typeof m.callId !== "string" || !m.callId ||
            (recordedCall && recordedCall !== m.callId))
          throw new Error("Missing or conflicting stock identity for worker " + id +
            " in run " + ((recordedCall && callRuns.get(recordedCall)) || runId || "(unknown)") +
            " for call " + (recordedCall ?? m?.callId ?? "(unknown)"));
        if (!workers) continue;
        try {
          if (worker.lifecycleOwnerThreadId !== r.owner)
            throw new Error("Conflicting lifecycle owner for worker " + id + " in call " + m.callId);
          if (seen.has(id)) throw new Error("Conflicting inventory for worker " + id + " in call " + m.callId);
          seen.add(id);
          if (environmentId !== r.environmentId)
            throw new Error("Worker " + id + " for call " + m.callId + " is in environment " +
              environmentId + ", expected " + r.environmentId);
          if (status !== "idle" || runtime?.displayStatus !== "idle")
            throw new Error("Worker " + id + " for call " + m.callId + " is not settled (" + status + "/" + runtime?.displayStatus + ")");
          if (hasPendingInteraction !== false)
            throw new Error("Worker " + id + " for call " + m.callId + " has pending interaction status " +
              (hasPendingInteraction ?? "unknown"));
          if (queuedWork !== "none" || activity?.activeBackgroundAgentCount !== 0)
            throw new Error("Worker " + id + " for call " + m.callId + " has queue state " + queuedWork +
              " and background agent count " + activity?.activeBackgroundAgentCount);
          if (activity?.activeBackgroundCommandCount !== 0)
            throw new Error("Unsettled background commands for worker " + id + " in call " + m.callId);
          if (activity?.activeWorkflowCount !== 0)
            throw new Error("Worker " + id + " for call " + m.callId + " has active workflow count " +
              (activity?.activeWorkflowCount ?? "unknown"));
          workers.set(id, m.callId);
        } catch (error) {
          throw new Error("Cannot verify worker inventory for run " + runId + ": " + error);
        }
      }
    }
  }
  async function checkWorkers(r: Handoff, runId: string, inventory: Map<string, string>) {
    for (const [threadId, callId] of inventory) {
      try {
        const child = await bb.sdk.threads.get({ threadId });
        if (child.id !== threadId || child.projectId !== r.projectId || child.environmentId !== r.environmentId ||
            child.originPluginId !== "workflows" || child.lifecycleOwnerThreadId !== r.owner)
          throw new Error("worker identity differs from stock run");
        if (child.status !== "idle" || child.runtime?.displayStatus !== "idle" || child.activeBackgroundAgentCount !== 0)
          throw new Error("worker is not settled (" + child.status + "/" + child.runtime?.displayStatus +
            ", background agents " + child.activeBackgroundAgentCount + ")");
        if (child.queuedMessageCount !== 0 || (await bb.sdk.threads.queue.list({ threadId })).length !== 0)
          throw new Error("queued work or retry");
        // The summary flag only counts pending interactions. The list also includes resolving ones.
        const interactions = await bb.sdk.threads.interactions.list({ threadId }).catch(error => {
          throw new Error("interaction lookup failed: " + error);
        });
        if (!Array.isArray(interactions)) throw new Error("interaction status unavailable");
        if (interactions.length) throw new Error("pending or resolving interaction");
      } catch (error) {
        throw new Error("Cannot close run " + runId + " while checking worker " + threadId + " for call " + callId + ": " + error);
      }
    }
  }
  async function close(owner: string, id: string) {
    const r = records.owner(owner, id);
    if (r.closed) return report(r);
    if (r.intent) throw new Error("Inspect unresolved archive intent " + r.intent.id + " at " + r.workspace.planningRoot);
    if (!r.workflowId) throw new Error("Unbound " + (r.predecessor ? "resume" : "submission") + " for " + r.id);
    const { chain, callRuns, childCalls } = await settlementChain(r, r.workflowId);
    const inventories = new Map(chain.map(({ history }) => [history.run.id, new Map<string, string>()]));
    await workerInventory(r, inventories, callRuns, childCalls).catch(error => {
      throw new Error("Cannot verify workers for handoff " + r.id + ": " + error);
    });
    for (const [index, { history, args }] of chain.entries()) {
      const runId = history.run.id;
      const inventory = inventories.get(runId)!;
      try {
        checkSettlementHistory(args, history, inventory, chain[index + 1]?.history, index === 0 ? r : undefined);
      } catch (error) {
        throw new Error("Cannot verify settlement history for run " + runId + ": " + error);
      }
      await checkWorkers(r, runId, inventory);
    }
    await checkProcesses(r);
    const h = chain[0].history;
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
  async function checkProcesses(r: Handoff) {
    if (r.intent && !r.nativePid)
      throw new Error("Native process identity missing for " + r.intent.destination);
    const reports = [
      ...(r.clearance?.processes ?? []),
      ...(r.nativePid ? ["pid:" + r.nativePid + " native OpenSpec Archive"] : []),
    ];
    const pids = reports.map((s) => Number(/^pid:(\d+)(?:\s|$)/.exec(s)?.[1]));
    if (pids.some((p) => !Number.isSafeInteger(p) || p < 2))
      throw new Error("Unparseable process evidence on " + r.hostId + ": " + reports.join(", "));
    if (pids.length) {
      let live: number[];
      try {
        live = await host.call("processes", pids, options(r));
      } catch (error) {
        throw new Error("Cannot verify processes " + pids.join(", ") + " on " + r.hostId + ": " + error);
      }
      if (live.length) throw new Error("Earlier process requires settlement on " + r.hostId + ": " + live.join(", "));
    }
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
  function requireScopeAnswer(r: Handoff, current: Evidence, revisionAllowed: boolean) {
    const revision = pendingRevision(r);
    if (revision) {
      if (revisionAllowed && revision.answer) return;
      throw new Error("Owner decision and independent plan review required: " + revision.id);
    }
    const changed = scopeChange(r, current);
    if (changed) {
      const id = randomUUID();
      records.update(r, (v) => {
        v.decision = { ...changed, id };
      });
      throw new Error("Answer the pending owner decision " + id + ". " + changed.evidence);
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
        allowExisting: true,
      },
      options(r),
    );
    if (!sameWorkspace(current, r.workspace))
      throw new Error(
        "OpenSpec planning root changed from " + r.workspace.planningRoot + " to " + current.planningRoot,
      );
  }
  async function resume(owner: string, id: string) {
    const r = records.owner(owner, id);
    if (!r.workflowId || r.closed) return status(owner, id);
    let history: History;
    try {
      history = await settled(r);
    } catch (error) {
      if (!r.intent) throw error;
      const inspection = await host.call("observe", { intent: r.intent, settled: false }, options(r));
      return { ...(await report(r, inspection)), settlement: String(error), submit: false as const };
    }
    if (r.decision && !r.decision.answer) throw new Error("Answer the pending decision " + r.decision.id);
    const identity = r.intent ? null : await host.call("identity", r.workspace, options(r));
    if (!r.intent && identity && !r.admitted && r.proposed !== identity)
      throw new Error("Uncertain proposal ownership at " + r.workspace.changeDir);
    if (r.intent) {
      const observation = await host.call("observe", { intent: r.intent, settled: true }, options(r));
      if (observation.kind === "inspection") {
        records.finish(r, observation);
        return status(owner, id);
      }
    }
    if (r.started && !r.intent)
      requireScopeAnswer(r, await host.call("snapshot", r.workspace, options(r)), true);
    await stockFor(r).validate(workflowSource);
    const refreshedSkills = !r.intent && r.skillProvider !== workerSelection.provider
      ? await selections(r.projectId, r.environmentId, r.hostId, r.workspace.checkout, !!r.request.fromExistingPlan)
      : undefined;
    const answers = ownerAnswers(r);
    const revision = pendingRevision(r);
    const rechecks = r.intent ? undefined : outstandingRechecks(r, history);
    const next = records.update(r, (v) => {
      v.reservedAt = Date.now();
      v.sourceHash = createHash("sha256").update(workflowSource).digest("hex");
      v.predecessor = v.workflowId!;
      delete v.workflowId;
      delete v.clearance;
      delete v.priorWorkers;
      if (refreshedSkills) {
        v.skills = refreshedSkills;
        v.skillProvider = workerSelection.provider;
      }
      v.args = {
        ...v.args,
        skills: v.skills,
        attempt: randomUUID(),
        entry: v.intent
          ? "reconcile"
          : revision && v.revisedDecision !== revision.id
            ? "revise"
            : identity && (v.proposalComplete || v.reviewed || v.admitted)
              ? "review"
              : "propose",
        existingProposal: !!v.proposed && !v.proposalComplete,
        intent: v.intent?.id,
        prior: v.latest?.result,
        decision: answers.at(-1),
        answers,
        revisionId: revision?.id,
        rechecks,
      };
      if (!v.intent) {
        delete v.verified;
        delete v.assessed;
      }
      return v;
    });
    return submission(next);
  }
  async function live(r: Handoff, thread: string, input: Input) {
    if (r.args.attempt !== input.attempt || !r.workflowId || r.closed)
      throw new Error("Wait read-only for a current, bound Loop submission.");
    const h = await stockFor(r).history(r.workflowId);
    const call = assertLive(r, h, thread, input.phase);
    const index = h.calls.findIndex((c) => c.id === call.id);
    if (index > 0 && input.action === "begin") {
      const previous = h.calls[index - 1];
      let correction = false;
      if (
        (input.phase === "Verify" || input.phase === "Review") &&
        previous.phase === input.phase &&
        previous.childThreadId !== thread &&
        previous.status === "succeeded"
      ) {
        try {
          checkVerdict(input.phase, verdict.parse(previous.result));
        } catch {
          correction = true;
        }
      }
      if (!correction && (previous.phase === "Review" || previous.phase === "Verify"))
        checkVerdict(previous.phase, verdict.parse(previous.result));
      if (
        !correction &&
        (previous.status !== "succeeded" ||
          previous.id !== r.latest?.call ||
          !isDeepStrictEqual(previous.result, r.latest.result))
      )
        throw new Error("Stock result differs from the independently recorded phase evidence.");
    }
    return call;
  }
  async function phase(thread: string, input: Input) {
    const { action, phase: stage } = input;
    const r = records.get(input.handoff);
    const call = await live(r, thread, input);
    const opts = options(r);
    const source = r.skills[stage as SkillPhase];
    if (stage in phaseSkills && !source) throw new Error("Missing installed skill selection for " + stage);
    if (action === "begin") {
      await checkProcesses(r);
      const before = await host.call("snapshot", r.workspace, opts);
      if (
        stage === "Review" &&
        r.admitted &&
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
          r.args.revisionId === revision?.id &&
            (stage === "Revise" || (stage === "Review" && r.revisedDecision === revision?.id)),
        );
      const repairing =
        (stage === "Revise" && r.latest?.phase === "Review") ||
        (stage === "Apply" && r.latest?.phase === "Verify");
      if (repairing && r.latest?.attempt === r.args.attempt && r.latest.fingerprint !== before.full) {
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
      const pinnedIdentity = r.admitted?.identity ?? r.proposed;
      if (
        pinnedIdentity &&
        !r.intent &&
        (await host.call("identity", r.workspace, opts)) !== pinnedIdentity
      ) {
        throw new Error("The pinned change directory changed at " + r.workspace.changeDir);
      }
      if (stage === "Propose") {
        const identity = await host.call("identity", r.workspace, opts);
        if (identity && identity !== r.proposed)
          throw new Error("Uncertain proposal ownership at " + r.workspace.changeDir);
      }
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
      const checks =
        stage === "Review"
          ? await host.call(
              "review",
              { workspace: r.workspace, change: r.request.change, unstarted: !r.started },
              opts,
            )
          : [];
      await live(r, thread, input);
      if (r.clearance?.call === call.id && r.clearance.child === thread) {
        records.current(r);
        if (before.full !== r.clearance.before.full && !r.intent)
          throw new Error("Inputs changed after clearance. Inspect this call before retrying.");
      } else {
        records.update(r, (v) => {
          if (v.clearance) {
            const { call, child, phase } = v.clearance;
            (v.priorWorkers ??= []).push({ call, child, phase });
          }
          v.clearance = { child: thread, phase: stage, call: call.id, before };
        });
      }
      return {
        clearance: true,
        phase: stage,
        skill: source,
        findings: checks,
        workspace: r.workspace,
        ...(stage === "Archive" && { nextAction: archiveNextAction(r) }),
      };
    }
    const c = r.clearance;
    if (!c || c.call !== call.id || c.child !== thread || c.phase !== stage)
      throw new Error("Begin this live call before continuing.");
    if (action === "opened") {
      if (!source || input.source !== source.path || input.digest !== source.digest)
        throw new Error("Opened skill source differs from the selected installation.");
      if ((await host.call("snapshot", r.workspace, opts)).full !== c.before.full)
        throw new Error("Inputs changed before phase work. Repeat the independent check.");
      await checkPlanningRoot(r);
      records.update(r, (v) => {
        v.clearance!.opened = true;
        if (stage === "Apply") v.started = true;
      });
      return { accepted: true };
    }
    if (source && !c.opened && !(action === "result" && input.result?.kind === "blocked"))
      throw new Error("Open the selected installed skill before phase work.");
    if (action === "created" && stage === "Propose") {
      const identity = await host.call("identity", r.workspace, opts);
      if (!identity || (r.proposed && r.proposed !== identity))
        throw new Error("Uncertain proposal identity at " + r.workspace.changeDir);
      records.update(r, (v) => {
        v.proposed = identity;
      });
      return { accepted: true };
    }
    if (stage === "Archive") {
      if (action === "observe" && r.intent) {
        await checkProcesses(r);
        return records.finish(r, await host.call("observe", { intent: r.intent, settled: true }, opts));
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
          workspace: r.workspace,
          change: r.request.change,
          destination: r.assessed.destination,
          timeZone: r.assessed.timeZone,
        };
      if (action === "authorize" && input.pid) {
        records.peer(r);
        const generation = records.rootGeneration(r);
        await host.call("gate", r.assessed, opts);
        await live(r, thread, input);
        records.reserve(r, r.assessed, input.pid, generation);
        return { invocation: r.assessed.invocation };
      }
    }
    if (action !== "result" || !input.result) throw new Error("Unexpected phase operation.");
    let result = input.result;
    checkVerdict(stage, result);
    if (
      stage === "Propose" &&
      result.kind === "done" &&
      (!r.proposed || (await host.call("identity", r.workspace, opts)) !== r.proposed)
    ) {
      throw new Error(
        "Record the created proposal at " + r.workspace.changeDir + " before completing Propose.",
      );
    }
    const after = await host.call("snapshot", r.workspace, opts);
    if ((stage === "Verify" || stage === "Review") && c.before.full !== after.full)
      throw new Error("The checked inputs changed during " + stage);
    if (stage === "Review" && result.kind !== "blocked") {
      const issues = await host.call(
        "review",
        { workspace: r.workspace, change: r.request.change, unstarted: !r.started },
        opts,
      );
      if (issues.length) result = { ...result, kind: "findings", findings: [...result.findings, ...issues] };
    }
    if ((input.processes?.length || input.decision) && result.kind !== "blocked")
      throw new Error("Record pending processes or a scope decision in a blocked result.");
    let requestedDecision = input.decision;
    const drift = stage === "Apply" && scopeChange(r, after);
    if (drift) {
      requestedDecision = drift;
      result = { kind: "blocked", findings: [], checks: result.checks, evidence: drift.evidence };
    }
    if (
      ["Propose", "Revise"].includes(stage) &&
      (after.implementation !== c.before.implementation || after.mainSpecs !== c.before.mainSpecs)
    )
      throw new Error("Planning changed the implementation or canonical specs.");
    let assessed: Handoff["assessed"];
    if (stage === "Verify" && result.kind === "clean") {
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
        const reason = String(error);
        result = reason.includes("tracked work is incomplete")
          ? {
              ...result,
              kind: "findings",
              findings: [
                {
                  location: r.workspace.changeDir + "/tasks.md",
                  evidence: reason,
                  expected: "Complete every tracked task and rerun independent Verify.",
                },
              ],
            }
          : {
              ...result,
              kind: "blocked",
              evidence: "Native closeout assessment at " + r.workspace.changeDir + " failed. " + reason,
            };
      }
    }
    if (stage === "Archive" && result.kind !== "blocked")
      throw new Error("Archive success requires confirmed disk evidence.");
    if ((await host.call("snapshot", r.workspace, opts)).full !== after.full)
      throw new Error("Inputs changed while recording phase evidence.");
    await live(r, thread, input);
    const accepted = { ...result, evidence: after.full + " " + result.evidence };
    records.update(r, (v) => {
      v.latest = {
        fingerprint: after.full,
        phase: stage,
        child: thread,
        call: call.id,
        attempt: r.args.attempt,
        result: accepted,
      };
      if (input.processes?.length)
        v.clearance!.processes = [...new Set([...(c.processes ?? []), ...input.processes])];
      if (requestedDecision) v.decision = { ...requestedDecision, id: randomUUID() };
      if (stage === "Propose" && result.kind === "done") v.proposalComplete = true;
      if (stage === "Revise" && result.kind === "done" && v.args.revisionId)
        v.revisedDecision = v.args.revisionId;
      if (stage === "Review" && result.kind === "clean") {
        if (v.args.revisionId) v.reviewedDecision = v.args.revisionId;
        v.reviewed = after;
        delete v.applied;
      }
      if (stage === "Apply" && result.kind === "done") v.applied = after;
      if (assessed) {
        v.verified = after;
        v.checks = result.checks;
        v.assessed = assessed;
      }
    });
    return accepted;
  }
  return {
    start,
    status,
    resume,
    close,
    phase,
    legacy: records.legacy,
    async stop(owner: string, id: string) {
      const r = records.owner(owner, id);
      if (!r.workflowId) throw new Error("Submission pending.");
      return stockFor(r).stop(r.workflowId);
    },
    answer(owner: string, id: string, attempt: string, decisionId: string, answer: string) {
      const r = records.owner(owner, id);
      if (r.closed || r.args.attempt !== attempt || r.decision?.id !== decisionId || r.decision.answer)
        throw new Error("Stale owner decision.");
      records.update(r, (v) => {
        v.decision!.answer = answer;
        v.answers = ownerAnswers(v);
      });
      return { accepted: true };
    },
    async resolve(owner: string, id: string, intentId: string, observation: string) {
      const r = records.owner(owner, id);
      await settled(r);
      if (!r.intent || r.intent.id !== intentId || !observation || r.inspection?.observation !== observation)
        throw new Error("Inspect the exact intent and disk observation first.");
      const current = await host.call("observe", { intent: r.intent, settled: true }, options(r));
      if (!isDeepStrictEqual(current, r.inspection))
        throw new Error("Observed disk changed since inspection.");
      records.resolve(r, intentId, observation);
      return status(owner, id);
    },
  };
}
