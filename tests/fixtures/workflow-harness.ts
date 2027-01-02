import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openHandoffs, type Submission } from "../../src/handoffs.ts";
import { loop, phaseInput } from "../../src/loop.ts";
import { currentExecution, workerMetadata } from "../../src/execution-record.ts";
import { phases } from "../../src/phases.ts";
import { phasePreferences, preferences } from "../../src/phase-preferences.ts";
export const fixturePin = { provider: "codex", model: "gpt-6.2-sol", reasoningLevel: "medium" };
export const fixturePhaseModels = phasePreferences.parse(Object.fromEntries(phases.map(phase => [phase, fixturePin])));
import type { Evidence } from "../../src/host-contract.ts";

export const workspace = {
  checkout: "/fixture",
  planningRoot: "/fixture",
  changeDir: "/fixture/openspec/changes/feature",
};
export const target = {
  owner: "parent",
  hostId: "host",
  projectId: "project",
  environmentId: "environment",
  workspace,
  admitted: { identity: "admitted", plan: "plan", mainSpecs: "specs" },
  skills: {},
};
export const request = { change: "feature" };
export const domainEvidence = {
  full: "input-hash",
  meaning: "plan",
  plan: "plan",
  mainSpecs: "specs",
  implementation: "code",
  gitStatus: [],
} as unknown as Evidence;
// Evidence of an accepted clean Verify.
export const verifiedEvidence = domainEvidence;
type CallState = { id: string; childThreadId: string; status: "running" | "failed" | "cancelled" | "succeeded" };
type WorkerState = { run: { id: string }; calls: CallState[] };
type WorkerMetadataRow = { threadId: string; metadata: Record<string, unknown> };

export function harness(t: Pick<TestContext, "after">, db = new Database(":memory:")) {
  const hooks: {
    [method: string]: ((input: any) => unknown) | undefined;
    workerMetadata?: (threadIds: string[]) => string[] | void | Promise<string[] | void>;
    metadataRows?: (rows: WorkerMetadataRow[]) => WorkerMetadataRow[];
    rewriteEvents?: (input: { threadId: string; rows: ReturnType<typeof lifecycleEvents> }) => ReturnType<typeof lifecycleEvents>;
  } = {};
  const published = new Map<string, WorkerState>();
  const workers = new Map<string, { callId: string; runId: string; archived?: boolean; hidden?: boolean; environmentId?: string; owner?: string; prompt?: string; execution?: { model?: string; reasoningLevel?: string; permissionMode?: string } }>();
  t.after(() => db.close());
  const reads: string[] = [];
  const terminalTimes = new Map<string, number>();
  const snapshots = { value: { ...domainEvidence } };
  const dispatches: Submission[] = [];
  type Spawn = Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0];
  const spawn = async (input: Spawn) => {
    const r = store.get(String(input.pluginMetadata?.handoffId));
    const e = currentExecution(r)!;
    await hooks.beforeSpawn?.(input);
    dispatches.push(r.args);
    const child = "child-" + e.attempt;
    workers.set(child, { callId: e.call, runId: e.id, owner: r.owner, prompt: input.prompt,
      execution: { model: input.model, reasoningLevel: input.reasoningLevel, permissionMode: input.permissionMode } });
    publish(r.id, e.phase);
    await hooks.afterSpawn?.(input);
    return mock.sdk.threads.get({ threadId: child });
  };
  // The test only controls BB lifecycle evidence. It never writes completion or attachment records.
  const workerStatus = (id: string) => {
    const w = workers.get(id);
    const state = w && published.get(w.runId)?.calls.find(c => c.childThreadId === id)?.status;
    return state === "running" ? "active" : state === "failed" ? "error" : "idle";
  };
  const meta = (id: string) => {
    const w = workers.get(id);
    const saved = w && store.execution(w.runId);
    return saved ? { ...workerMetadata(saved.handoff, saved.attempt), callId: w.callId, ownerThreadId: w.owner ?? saved.handoff.owner }
      : w ? { loopWorker: 1, runId: w.runId, callId: w.callId, ownerThreadId: w.owner ?? "parent" } : undefined;
  };
  const kv = new Map<string, unknown>();
  const invalidated: string[][] = [];
  const mock = {
    pluginId: "openspec-loop",
    log: { warn: () => {} },
    onDispose: () => {},
    rpc: { experimental_invalidate: async (tags: string[]) => {
      invalidated.push(tags);
      return hooks.invalidate?.(tags);
    } },
    storage: { database: () => db, kv: {
      get: async <T>(key: string) => kv.get(key) as T | undefined,
      set: async (key: string, value: unknown) => { kv.set(key, value); },
      delete: async (key: string) => { kv.delete(key); },
      list: async () => [...kv.keys()],
    } },
    server: { loopbackBaseUrl: "fixture" },
    sdk: {
      system: { version: async () => ({ currentVersion: hooks.version ? await hooks.version(null) : "0.52.0" }) },
      plugins: { callRpc: async ({ input }: { input: { threadId: string } }) => hooks.retryDecision ? hooks.retryDecision(input.threadId) : { requestId: "spawn", decision: { kind: "decline" } } },
      terminals: { list: async ({ scope }: { scope: { threadId: string } }) =>
        hooks.terminalInventory ? hooks.terminalInventory(scope.threadId) : { sessions: hooks.terminals?.(scope.threadId) ?? [] } },
      projects: { list: async () => hooks.projects?.(null) ?? ["proj_one", "proj_two"].map(id => ({ id, kind: "standard" })) },
      providers: {
        list: async (input: unknown) => hooks.providers?.(input) ?? ["codex", "claude-code", "acp-unknown"].map(id =>
          ({ id, available: true, capabilities: { permissionModes: ["accept-edits", "full"] } })),
        models: async (input: { selectedModel: string }) => hooks.models?.(input) ?? ({
          modelLoadError: null, models: [{ id: input.selectedModel, model: input.selectedModel,
            reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] }],
          selectedOnlyModels: [],
        }),
      },
      threads: {
        spawn,
        send: async (input: unknown) => { await hooks.send?.(input); },
        stop: async ({ threadId }: { threadId: string }) => {
          await hooks.stop?.(threadId);
          const call = published.get(workers.get(threadId)?.runId ?? "")?.calls.find(c => c.childThreadId === threadId);
          if (call?.status === "running") call.status = "cancelled";
        },
        archive: async ({ threadId }: { threadId: string }) => { await hooks.archiveWorker?.(threadId); },
        defaultExecutionOptions: async (input: { threadId: string }) => workers.get(input.threadId)?.execution ?? hooks.execution?.(input) ??
          { model: fixturePin.model, reasoningLevel: "medium", permissionMode: "accept-edits" },
        events: { list: async ({ threadId, afterSeq, beforeSeq, limit, order, types }: {
          threadId: string; afterSeq?: string; beforeSeq?: string; limit: string; order: "asc" | "desc"; types?: string[];
        }) => {
          const w = workers.get(threadId);
          const state = w && published.get(w.runId)?.calls.find(c => c.childThreadId === threadId)?.status;
          const synthesized = w ? lifecycleEvents(threadId, "spawn", state === "failed" ? "failed" : state === "cancelled" ? "interrupted" : "completed") : [];
          if (synthesized.length && w) {
            Object.assign(synthesized[0].data, { originPluginId: "openspec-loop", input: [{ type: "text", text: w.prompt, mentions: [] }], execution: w.execution });
            if (state === "running") synthesized.pop();
            else {
              if (!terminalTimes.has(threadId)) terminalTimes.set(threadId, Date.now());
              synthesized[3].createdAt = terminalTimes.get(threadId)!;
            }
          }
          const events = await hooks.lifecycle?.(threadId) as ReturnType<typeof lifecycleEvents> | undefined ?? synthesized;
          const extra = (await hooks.events?.(threadId) ?? []) as ReturnType<typeof lifecycleEvents>;
          const combined = [...events, ...extra.map(event => ({ ...event, seq: event.seq + events.length }))];
          const rows = (hooks.rewriteEvents?.({ threadId, rows: combined }) ?? combined)
            .filter(event => (!types || types.includes(event.type)) && event.seq > Number(afterSeq ?? 0) && event.seq < Number(beforeSeq ?? Infinity));
          return (order === "desc" ? rows.reverse() : rows).slice(0, Number(limit));
        } },
        list: async ({ archived, includeHidden, environmentId, projectId, originPluginId, limit, offset = 0 }: {
          archived?: boolean; includeHidden: boolean; environmentId?: string; projectId: string; originPluginId: string;
          limit: number; offset?: number;
        }) => {
          assert.equal(includeHidden, true);
          assert.equal(projectId, "project");
          assert.equal(originPluginId, "openspec-loop");
          const listed = [...workers].filter(([, w]) => archived === undefined || !!w.archived === archived)
            .filter(([, w]) => includeHidden || !w.hidden)
            .filter(([, w]) => !environmentId || environmentId === (w.environmentId ?? "environment"))
            .map(([id, w]) => ({ id, lifecycleOwnerThreadId: w.owner ?? "parent", environmentId: w.environmentId ?? "environment",
              status: workerStatus(id), runtime: { displayStatus: workerStatus(id) }, queuedWork: "none", hasPendingInteraction: false,
              archivedAt: w.archived ? 1 : null,
              activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: hooks.commands?.(id) ?? 0, activeWorkflowCount: 0 },
              ...hooks.listed?.(id) as object }));
          return hooks.page ? hooks.page({ archived, listed, limit, offset }) : listed.slice(offset, offset + limit);
        },
        experimental_listPluginMetadata: async ({ pluginId, threadIds }: {pluginId: string; threadIds: string[]}) => {
          assert.equal(pluginId, "openspec-loop");
          assert.ok(threadIds.length <= 200);
          const omitted = await hooks.workerMetadata?.(threadIds);
          const rows = threadIds.filter(threadId => !omitted?.includes(threadId)).map(threadId => ({
            threadId, metadata: meta(threadId)!
          }));
          return { threads: hooks.metadataRows?.(rows) ?? rows };
        },
        experimental_backgroundTasks: {
          list: async ({ threadId }: { threadId: string }) =>
            hooks.backgroundTasks ? hooks.backgroundTasks(threadId) : { backgroundTasks: [] },
          stop: async () => assert.fail("Settlement must not stop background tasks"),
        },
        queue: { list: async ({threadId}: {threadId: string}) => hooks.queue?.(threadId) ?? [] },
        interactions: { list: async ({ threadId }: { threadId: string }) =>
          hooks.interactions ? hooks.interactions(threadId) : [] },
        getPluginMetadata: async ({ threadId }: { threadId: string }) => meta(threadId),
        get: async ({ threadId }: { threadId: string }) => ({
          id: threadId,
          originPluginId: workers.has(threadId) ? "openspec-loop" : null,
          originKind: null, visibility: workers.has(threadId) ? "hidden" : "visible",
          lifecycleOwnerThreadId: workers.get(threadId)?.owner ?? "parent",
          runtime: { displayStatus: workerStatus(threadId) },
          queuedMessageCount: 0,
          activeBackgroundAgentCount: 0,
          environmentId: workers.get(threadId)?.environmentId ?? "environment",
          projectId: "project",
          providerId: store.execution(workers.get(threadId)?.runId ?? "")?.attempt.selection.provider ?? "codex",
          status: workerStatus(threadId),
          archivedAt: workers.get(threadId)?.archived ? 1 : null,
          ...(workers.has(threadId) ? hooks.listed?.(threadId) : undefined) as object,
          ...hooks.thread?.(threadId) as object,
        }),
      },
      environments: {
        get: async () => ({
          id: "environment",
          hostId: "host",
          path: hooks.environmentPath?.(null) as string ?? "/fixture",
          status: "ready",
          hostLifecycle: "active",
          projectId: "project",
          ...hooks.environment?.(null) as object,
        }),
      },
      skills: { list: async () => ({ skills: [] }) },
    },
    hosts: {
      experimental_client: () => ({
        call: async (method: string, input: any, options: {hostId: string}) => {
          if (method === "processes") assert.equal(options.hostId, target.hostId);
          reads.push(method);
          if (hooks[method]) return hooks[method](input);
          switch (method) {
            case "nativeSkill":
              return { name: input.name, path: "/" + input.name, digest: "abc" };
            case "skillContent":
              return { path: "/" + input.name, digest: "abc", content: "skill " + input.name };
            case "planning":
              return { workspace: hooks.preflight ? await hooks.preflight(input) : workspace, identity: null };
            case "preflight":
              return workspace;
            case "snapshot":
              return snapshots.value;
            case "intake": {
              const intake = input as { identify: boolean; change?: string };
              return {
                workspace: hooks.preflight ? await hooks.preflight(input) : workspace,
                change: intake.change ?? hooks.intakeChange?.(input) ?? "feature",
                ...(!intake.identify && { handoff: { identity: "admitted", plan: "plan", mainSpecs: "specs" } }),
              };
            }
            case "openspec":
              return { path: "/fixture/openspec" };
            case "approvedPlan":
              return [{ path: "proposal.md", content: "approved proposal" }];
            case "identity":
              return "admitted";
            case "review":
              return { findings: [], requirements: [] };
            case "processes":
            case "detached":
              return [];
            case "processIdentity":
              return {};
            case "writable":
              return true;
            case "prepare":
              return {
                id: input.id, change: input.change, workspace: input.workspace,
                destination: "/archive/" + input.change, timeZone: "UTC",
                checks: input.checks, verified: input.verified,
                baseline: [], expected: [],
                invocation: ["openspec", "archive", input.change, "--yes", "--json"],
                lastAction: "Native Archive invocation authorized",
              };
            case "gate":
              return true;
            case "observe":
              return {
                kind: "success", change: input.intent.change, intentId: input.intent.id,
                checks: input.intent.checks ?? [], active: input.intent.workspace.changeDir,
                archive: input.intent.destination, specRoot: "/specs", differences: [],
                lastAction: input.intent.lastAction ?? "observed", gitStatus: [], observation: "disk",
              };
            default:
              throw Error(method);
          }
        },
      }),
    },
  };
  const reload = () => loop(mock as unknown as BbPluginApi);
  const api = reload();
  const durable = openHandoffs(db);
  // Test-only: every stored handoff, closed or not, newest first.
  const rows = () => (db.prepare("SELECT body FROM workflow_handoffs ORDER BY rowid DESC").all() as { body: string }[])
    .map((row) => JSON.parse(row.body));
  const store = { ...durable, rows, create: (record: Parameters<typeof durable.create>[0], input: Parameters<typeof durable.create>[1]) =>
    durable.create(record, input, fixturePhaseModels) };
  function publish(id: string, _phase: string) {
    const e = currentExecution(store.get(id))!;
    const previous = published.get(e.id);
    if (previous) return previous;
    const state: WorkerState = {
      run: { id: e.id },
      calls: [{ id: e.call, status: "running", childThreadId: "child-" + e.attempt }],
    };
    published.set(e.id, state);
    return state;
  }
  // Ends the reserving invocation's lease, as if its time had passed.
  const expireLease = (id: string) => db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.submission.leaseUntil',0) WHERE id=?").run(id);
  return { bb: mock as unknown as BbPluginApi, expireLease, api, kv, preferences: preferences(mock.storage.kv, mock.sdk as never), reload, store, db, reads, publish, snapshots, hooks, workers, dispatches, invalidated };
}

export function lifecycleEvents(threadId: string, requestId = "spawn", status = "completed", offset = 0) {
  const scope = { kind: "turn", turnId: requestId + "-turn" };
  const providerThreadId = threadId + "-session";
  return [
    { type: "client/turn/requested", scope: { kind: "thread" }, data: requestId === "spawn"
      ? { requestId, source: "spawn", originPluginId: "workflows", target: { kind: "thread-start" }, input: [] }
      : { requestId, source: "tell", target: { kind: "thread" }, input: [] } },
    { type: "turn/started", scope, data: { providerThreadId } },
    { type: "turn/input/accepted", scope, data: { clientRequestId: requestId, providerThreadId } },
    { type: "turn/completed", scope, data: { providerThreadId, status } },
  ].map((event, index) => ({ ...event, threadId, seq: index + 1 + offset,
    createdAt: index + 1 + offset, id: requestId + "-" + index }));
}

const stages = { review: "Review", revise: "Revise", apply: "Apply", verify: "Verify", archive: "Archive" } as const;

type Fixture = ReturnType<typeof harness>;

export async function phaseCall(f: Fixture, thread: string, input: unknown) {
  return f.api.phase(thread, phaseInput.parse(input));
}

export function current(f: Fixture, id: string) {
  return f.store.get(id);
}

export async function runPhase(f: Fixture, id: string, result?: unknown, decision?: unknown) {
  const r = current(f, id);
  const stage = stages[r.args.entry as keyof typeof stages];
  const h = f.publish(id, stage);
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: stage });
  if (r.skills[stage as keyof typeof r.skills])
    await phaseCall(f, thread, { action: "opened", handoff: id, attempt: r.args.attempt, phase: stage });
  const response = result === undefined ? undefined
    : await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: stage, result, decision });
  if (result !== undefined) {
    h.calls[0].status = "succeeded";
    await f.api.execution.settled({ outcome: "completed", thread: await f.bb.sdk.threads.get({ threadId: thread }), lastAssistantText: null });
  }
  return { h, r, stage, thread, response };
}

export async function advanceTo(f: Fixture, id: string, expected: string) {
  const before = current(f, id);
  const dispatched = f.dispatches.length;
  await f.api.advance("parent", before.boundRunId!);
  const after = current(f, id);
  assert.equal(after.args.entry, expected);
  assert.notEqual(after.args.attempt, before.args.attempt);
  assert.equal(f.dispatches.length, dispatched + 1);
  return after;
}
