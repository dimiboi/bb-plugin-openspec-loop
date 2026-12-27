import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import Database from "better-sqlite3";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { openHandoffs, type Submission } from "../../src/handoffs.ts";
import { loop, phaseInput } from "../../src/loop.ts";
import { stockRun, type History } from "../../src/stock.ts";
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
type WorkerMetadataRow = { threadId: string; metadata: Record<string, unknown> };

export function harness(t: Pick<TestContext, "after">, db = new Database(":memory:")) {
  const hooks: {
    [method: string]: ((input: any) => unknown) | undefined;
    workerMetadata?: (threadIds: string[]) => string[] | void;
    metadataRows?: (rows: WorkerMetadataRow[]) => WorkerMetadataRow[];
  } = {};
  const published = new Map<string, History>();
  const workers = new Map<string, { callId: string; runId: string; archived?: boolean; hidden?: boolean; environmentId?: string }>();
  t.after(() => db.close());
  let history: History | undefined;
  const reads: string[] = [];
  const snapshots = { value: { ...domainEvidence } };
  const dispatches: Submission[] = [];
  const stock = {
    launch: async (_script: string, input: unknown, predecessor: string | null): Promise<{ runId: string } | { rejectedResume: string }> => {
      const args = input as Submission;
      dispatches.push(args);
      const r = store.get(args.handoff);
      const run = stockRun.parse({
        type: "run", id: "stock-" + args.attempt, originThreadId: r.owner, projectId: r.projectId,
        environmentId: r.environmentId, args: JSON.parse(JSON.stringify(args)), sourceHash: r.sourceHash,
        resumedFromRunId: predecessor, status: "running", phase: null,
      });
      published.set(run.id, { run, calls: [] });
      return { runId: run.id };
    },
    validate: async (_script: string) => ({ valid: true as const }),
    history: async (id: string, _complete?: boolean) => {
      if (published.has(id)) return published.get(id)!;
      if (!history) throw Error("missing stock history");
      return history;
    },
    stop: async (_id: string) => ({}),
  };
  const kv = new Map<string, unknown>();
  const invalidated: string[][] = [];
  const mock = {
    pluginId: "openspec-loop",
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
      plugins: { callRpc: async ({ input }: { input: { threadId: string } }) => hooks.retryDecision?.(input.threadId) ?? null },
      terminals: { list: async ({ scope }: { scope: { threadId: string } }) =>
        hooks.terminalInventory ? hooks.terminalInventory(scope.threadId) : { sessions: hooks.terminals?.(scope.threadId) ?? [] } },
      projects: { list: async () => hooks.projects?.(null) ?? ["proj_one", "proj_two"].map(id => ({ id, kind: "standard" })) },
      providers: {
        list: async (input: unknown) => hooks.providers?.(input) ?? ["codex", "claude-code", "acp-unknown"].map(id =>
          ({ id, available: true, capabilities: { permissionModes: ["workspace-write", "full-access"] } })),
        models: async (input: { selectedModel: string }) => hooks.models?.(input) ?? ({
          modelLoadError: null, models: [{ id: input.selectedModel, model: input.selectedModel,
            reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] }],
          selectedOnlyModels: [],
        }),
      },
      threads: {
        defaultExecutionOptions: async (input: unknown) => hooks.execution?.(input) ??
          { model: fixturePin.model, reasoningLevel: "medium", permissionMode: "workspace-write" },
        events: { list: async ({ threadId, afterSeq, beforeSeq, limit, order }: {
          threadId: string; afterSeq?: string; beforeSeq?: string; limit: string; order: "asc" | "desc";
        }) => {
          const events = await hooks.lifecycle?.(threadId) as ReturnType<typeof lifecycleEvents> | undefined ??
            (workers.has(threadId) ? lifecycleEvents(threadId) : []);
          const extra = (await hooks.events?.(threadId) ?? []) as ReturnType<typeof lifecycleEvents>;
          const rows = [...events, ...extra.map(event => ({ ...event, seq: event.seq + events.length }))]
            .filter(event => event.seq > Number(afterSeq ?? 0) && event.seq < Number(beforeSeq ?? Infinity));
          return (order === "desc" ? rows.reverse() : rows).slice(0, Number(limit));
        } },
        list: async ({ archived, includeHidden, environmentId, projectId, originPluginId, limit, offset = 0 }: {
          archived?: boolean; includeHidden: boolean; environmentId?: string; projectId: string; originPluginId: string;
          limit: number; offset?: number;
        }) => {
          assert.equal(includeHidden, true);
          assert.equal(projectId, "project");
          assert.equal(originPluginId, "workflows");
          const listed = [...workers].filter(([, w]) => archived === undefined || !!w.archived === archived)
            .filter(([, w]) => includeHidden || !w.hidden)
            .filter(([, w]) => !environmentId || environmentId === (w.environmentId ?? "environment"))
            .map(([id, w]) => ({ id, lifecycleOwnerThreadId: "parent", environmentId: w.environmentId ?? "environment",
              status: "idle", runtime: { displayStatus: "idle" }, queuedWork: "none", hasPendingInteraction: false,
              archivedAt: w.archived ? 1 : null,
              activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: hooks.commands?.(id) ?? 0, activeWorkflowCount: 0 },
              ...hooks.listed?.(id) as object }));
          return hooks.page ? hooks.page({ archived, listed, limit, offset }) : listed.slice(offset, offset + limit);
        },
        experimental_listPluginMetadata: async ({ pluginId, threadIds }: {pluginId: string; threadIds: string[]}) => {
          assert.equal(pluginId, "workflows");
          assert.ok(threadIds.length <= 200);
          const omitted = await hooks.workerMetadata?.(threadIds);
          const rows = threadIds.filter(threadId => !omitted?.includes(threadId)).map(threadId => ({
            threadId, metadata: { workflowWorker: 1, originThreadId: "parent", ...workers.get(threadId) }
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
        get: async ({ threadId }: { threadId: string }) => ({
          id: threadId,
          originPluginId: workers.has(threadId) ? "workflows" : null,
          lifecycleOwnerThreadId: "parent",
          runtime: { displayStatus: "idle" },
          queuedMessageCount: 0,
          activeBackgroundAgentCount: 0,
          environmentId: workers.get(threadId)?.environmentId ?? "environment",
          projectId: "project",
          providerId: "codex",
          status: "idle",
          archivedAt: workers.get(threadId)?.archived ? 1 : null,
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
  const reload = () => loop(mock as unknown as BbPluginApi, () => { hooks.stockAccess?.(null); return stock; }, undefined);
  const api = reload();
  const durable = openHandoffs(db);
  // Test-only: every stored handoff, closed or not, newest first.
  const rows = () => (db.prepare("SELECT body FROM workflow_handoffs ORDER BY rowid DESC").all() as { body: string }[])
    .map((row) => JSON.parse(row.body));
  const store = { ...durable, rows, create: (record: Parameters<typeof durable.create>[0], input: Parameters<typeof durable.create>[1]) =>
    durable.create(record, input, fixturePhaseModels) };
  function publish(id: string, phase: string) {
    const r = store.get(id);
    const callId = "call-" + r.args.attempt;
    const childThreadId = "child-" + r.args.attempt;
    history = {
      run: stockRun.parse({
        type: "run",
        id: "stock-" + r.args.attempt,
        originThreadId: r.owner,
        projectId: "project",
        environmentId: "environment",
        args: JSON.parse(JSON.stringify(r.args)),
        sourceHash: r.sourceHash,
        resumedFromRunId: r.predecessor,
        status: "running",
        phase,
      }),
      calls: [
        {
          type: "call",
          id: callId,
          providerRetryAttempts: 0,
          repairAttempts: 0,
          runId: "stock-" + r.args.attempt,
          phase,
          source: "live",
          status: "running",
          childThreadId,
          result: null,
        },
      ],
    };
    published.set(history.run.id, history);
    workers.set(childThreadId, { callId, runId: history.run.id });
    return history;
  }
  function bindFixture(id: string) {
    const row = store.get(id);
    if (!row.workflowId) {
      assert.equal(history?.run.args && (history.run.args as Submission).handoff, id);
      store.submission(row, (r) => { r.workflowId = history!.run.id; });
    }
  }
  // Simulates a process death at a named point of one launch: the invocation never continues, and the
  // test reloads the store from the same database to repeat the operation. Reserved rows are read from the store.
  const never = () => new Promise<never>(() => {});
  function injectCrash(point: "before dispatch" | "after dispatch" | "after launch" | "after acknowledge") {
    const { launch, history: read } = stock;
    let reach!: () => void;
    const reached = new Promise<void>(resolve => { reach = resolve; });
    if (point === "before dispatch") hooks.stockAccess = () => {
      if (rows().some(row => row.submission?.state === "reserved" && !row.workflowId)) { reach(); throw new Error("crash before dispatch"); }
    };
    if (point === "after dispatch") stock.launch = async () => { reach(); return never(); };
    if (point === "after launch") stock.launch = async (...args) => { await launch(...args); reach(); return never(); };
    if (point === "after acknowledge") stock.history = async (...args) => {
      if (!rows().some(row => row.submission?.state === "acknowledged" && !row.workflowId)) return read(...args);
      reach();
      return never();
    };
    return { reached, restore() { Object.assign(stock, { launch, history: read }); delete hooks.stockAccess; } };
  }
  // Ends the reserving invocation's lease, as if its time had passed.
  const expireLease = (id: string) => db.prepare("UPDATE workflow_handoffs SET body=json_set(body,'$.submission.leaseUntil',0) WHERE id=?").run(id);
  return { injectCrash, expireLease, api, kv, preferences: preferences(mock.storage.kv, mock.sdk as never), reload, store, db, reads, publish, bindFixture, snapshots, stock, hooks, workers, dispatches, invalidated };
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

export async function runPhase(f: Fixture, id: string, result?: unknown) {
  const r = current(f, id);
  const stage = stages[r.args.entry as keyof typeof stages];
  const h = f.publish(id, stage);
  const thread = h.calls[0].childThreadId!;
  await phaseCall(f, thread, { action: "begin", handoff: id, attempt: r.args.attempt, phase: stage });
  if (r.skills[stage as keyof typeof r.skills])
    await phaseCall(f, thread, { action: "opened", handoff: id, attempt: r.args.attempt, phase: stage });
  const response = result === undefined ? undefined
    : await phaseCall(f, thread, { action: "result", handoff: id, attempt: r.args.attempt, phase: stage, result });
  h.run.status = "succeeded";
  h.calls[0].status = "succeeded";
  return { h, r, stage, thread, response };
}

export async function advanceTo(f: Fixture, id: string, expected: string) {
  const before = current(f, id);
  const dispatched = f.dispatches.length;
  await f.api.advance("parent", before.workflowId!);
  const after = current(f, id);
  assert.equal(after.args.entry, expected);
  assert.notEqual(after.args.attempt, before.args.attempt);
  assert.equal(f.dispatches.length, dispatched + 1);
  return after;
}
