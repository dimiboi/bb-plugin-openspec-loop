import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { promises as fs } from "node:fs";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { release, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, posix, relative, sep, win32 } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout } from "node:timers/promises";
import { test, type TestContext } from "node:test";
import type { BbPluginApi, MessageDispatchHookContext, MessageDispatchHookDecision, PluginAgentToolContext, PluginAgentToolResult } from "@get-bb/plugin-sdk";
import { experimental_createHostEntryHarness, type ExperimentalHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import Database from "better-sqlite3";
import type { z } from "zod";
import { runStagedCommand } from "./fixtures/staged-command.ts";
import { archiveIdentity } from "../src/worker-helpers.ts";
import { checkArchiveActive, confirmArchive, prepareArchiveSetup, readArchiveBinding, readArchiveSource, retireArchivePermit } from "../src/archive-host.ts";
import { archiveProgram, archiveSetupProgram } from "../src/archive-launch.ts";
import { posixWorkerCommand } from "../src/worker-transport.ts";
import { stageWorkerPayload, cleanWorkerPayload } from "../src/host-payload.ts";
import { checkArchiveV3, readOriginalVerifyTree } from "../src/archive-v3.ts";
import { assignmentMatches } from "../src/thread-evidence.ts";
import { phaseSkills } from "../src/phase-skills.ts";
import { assignment, assignmentInput, workerParameters } from "../src/assignment.ts";
import { coordinate } from "../src/coordinator.ts";
import { hostContract, type Evidence, type SyncPlan, type SyncStage, type Workspace } from "../src/host-contract.ts";
import { digest, evidenceVersion, implementationScope, planningArtifacts, snapshot } from "../src/host-evidence.ts";
import { archiveDestination, checkArchiveCalendar, checkSync, checkSyncBaseline, findArchive, prepareSync, syncStageName } from "../src/host-closeout.ts";
import { command, resolveWorkspace } from "../src/host-workspace.ts";
import { openRuns, peerSyncWait, type Attempt, type Phase, type Run } from "../src/runs.ts";
import { syncFileProgram } from "../src/sync-write.ts";

const archiveCommand = (...args: Parameters<typeof archiveProgram>) => posixWorkerCommand(archiveProgram(...args));
const archiveSetupCommand = (...args: Parameters<typeof archiveSetupProgram>) => posixWorkerCommand(archiveSetupProgram(...args));

const base: Evidence = {
  version: evidenceVersion, full: "base", implementation: "checkout", plan: "plan", artifacts: "artifacts", meaning: "meaning", mainSpecs: "specs",
  mainSpecsIndex: "spec-index", changeIndex: null, gitStatus: [], authorScope: { paths: [], indexPaths: [], excluded: [] },
};

const mockWaitMs = 5_000;
// One reconciliation can run several Git and OpenSpec commands before saving state.
const hostWaitMs = 60_000;

async function until(predicate: () => boolean, timeoutMs = mockWaitMs, observe?: () => unknown) {
  const deadline = performance.now() + timeoutMs;
  while (!predicate()) {
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      const observed = observe ? `\nLast observed state:\n${JSON.stringify(observe(), null, 2)}` : "";
      assert.fail(`Coordinator condition not met within ${timeoutMs} ms: ${predicate}${observed}`);
    }
    await setTimeout(Math.min(20, remaining));
  }
}

function barrier() {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => { enter = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  return {
    release,
    async wait() { enter(); await released; },
    async reached() {
      const timer = new AbortController();
      try {
        await Promise.race([entered, setTimeout(mockWaitMs, undefined, { signal: timer.signal })
          .then(() => assert.fail("The coordinator did not reach the test barrier."))]);
      } finally {
        timer.abort();
      }
    },
  };
}

type QueueRow = {
  id: string;
  originPluginId?: string | null;
  content: { type: string; text: string }[];
  payload: { kind: string; retryOfTurnRequestId?: string };
  senderThreadId: string | null;
  waitingOn?: { kind: "plugin"; pluginId: string; reason: string } | null;
};

function fixture(t: TestContext, phase: Phase = "apply", bound = true,
  workspace: Workspace = { checkout: "/work", planningRoot: "/work", changeDir: "/work/openspec/changes/fixture" }, before = base, change = "fixture",
  persisted?: { db: Database.Database; id: string }) {
  const db = persisted?.db ?? new Database(":memory:");
  const runs = openRuns(db);
  let controller = new AbortController();
  const created = persisted ? runs.get(persisted.id)! : runs.start({ parentId: "parent", projectId: "project", environmentId: "env",
    hostId: "host", providerId: "codex", workspace }, { change, brief: "Fixture behavior" });
  const run = persisted ? created : { ...created, phase, reviewed: before };
  const attempt = persisted ? runs.getAttempt(run.attemptId)! : assignment(run, before);
  if (!persisted) {
    attempt.state = "acknowledged";
    attempt.requestId = "request";
    runs.saveAttempt(attempt);
    runs.save({ ...run, attemptId: attempt.id });
    if (bound) runs.bindWorker(run.id, attempt.role, "worker");
  }

  let execute!: (params: Record<string, unknown>, ctx: PluginAgentToolContext) => Promise<PluginAgentToolResult>;
  let admit!: (ctx: MessageDispatchHookContext) => MessageDispatchHookDecision;
  const eventHandlers = new Map<string, (event: { entry: QueueRow & { threadId: string } }) => void>();
  let startService!: (signal: AbortSignal) => Promise<void>;
  let service: Promise<void> | undefined;
  const state = {
    displayStatus: "active", background: false, evidence: before, retry: false, knownLineage: true, sent: 0,
    completedRequest: false,
    catalog: Object.values(phaseSkills).filter((name) => name !== null).map((name) =>
      ({ name: name as string, source: "skill", origin: "user", argumentHint: null as string | null })),
    selections: [] as { threadId: string; input: ReturnType<typeof assignmentInput>; providerId?: string }[],
    nativeOrigin: null as "project" | "user" | null,
    distinctRequests: false, liveRequest: "replacement", allowSpawn: false, workerConfig: "",
    liveInput: undefined as ReturnType<typeof assignmentInput> | undefined,

    spawnedWorkers: [] as { role: string; title: string }[], simulateWorkers: false,
    acceptAssignments: false, liveAssignment: null as string | null, assignmentSends: 0,
    workerListed: true, workerHistory: undefined as object[] | undefined,
    archiveEvents: [] as (Record<string, unknown> & { seq: number; type: string })[],
    otherWorker: undefined as { id: string; parentId: string; attempt: Attempt; displayStatus: string } | undefined,
    remaining: 0, queue: [] as QueueRow[], onStop: null as null | QueueRow, livePids: new Set<number>(),
    rechecks: 0, onRecheck: undefined as (() => void) | undefined,
    syncPending: [] as string[], syncDrift: false, destinationOccupied: false,
    onSyncCheck: undefined as ((validate: boolean) => void | Promise<void>) | undefined,
    syncRecoveryBaseline: undefined as string | undefined, archiveRecoveryDestination: undefined as string | undefined,
    prepareSync: null as null | ((verified: Pick<Evidence, "plan" | "mainSpecs">) => SyncPlan | null), cleanedStages: [] as SyncStage[],
    reviewSync: null as null | ((reviewed: Pick<Evidence, "plan" | "mainSpecs">, unstarted?: boolean) => boolean | { line: number; description: string }[]),
    tasks: [{ line: 3, description: "Review one task", done: true }],
    proposal: null as string | null, creationCommand: null as string | null, archive: null as string | null,
    onSnapshot: undefined as ((input: z.infer<typeof hostContract.snapshot.input>) => Promise<Evidence | void>) | undefined,
    onPreflight: undefined as ((input: { change: string }) => Workspace) | undefined,
    onImplementationScope: undefined as ((workspace: Workspace) => Promise<string>) | undefined,
    realCloseout: false, systemCmd: null as string | null, systemCmdLookups: 0,
    payloadFiles: [] as string[],
    payloadHost: undefined as ExperimentalHostEntryHarness<typeof hostContract, {}> | undefined,
    onPayloadStaged: undefined as ((file: string) => Promise<void>) | undefined,
    onTurnEvidence: undefined as (() => Promise<void>) | undefined,
    onQueueList: undefined as (() => Promise<void>) | undefined,
    onProcessProbe: undefined as (() => Promise<void>) | undefined,
    processProbes: [] as number[][],
    retireError: "",
    onRetire: undefined as (() => Promise<"retired" | "started">) | undefined,
    onArchiveV3: undefined as ((validate: boolean) => void | Promise<void>) | undefined,
    onVerifyTree: undefined as (() => Promise<void>) | undefined,
    interaction: null as null | { id: string; status: string; payload: { kind: string }; resolution: object | null },
    interactionReads: [] as { threadId: string; interactionId: string }[],
  };
  const requestRows = (): object[] => state.liveAssignment ? [
    { type: "turn/input/accepted", seq: 6, data: { clientRequestId: state.liveRequest } },
    { type: "client/turn/requested", seq: 5, data: {
      requestId: state.liveRequest, originPluginId: "openspec-loop", senderThreadId: null,
      input: state.liveInput ?? [{ type: "text", text: state.liveAssignment }], execution: { permissionMode: "auto" },
    } },
  ] : [
    ...(state.completedRequest ? [{ type: "turn/completed", seq: 8, data: {} }] : []),
    { type: "turn/input/accepted", seq: state.retry ? 4 : 2, data: { clientRequestId: state.retry ? "retry" : "request" } },
    ...(state.retry ? [{
      type: "client/turn/requested", seq: 3, data: {
        requestId: "retry", retryOfRequestId: state.knownLineage ? "request" : undefined,
        input: [{ type: "text", text: "Continue the prior turn." }], senderThreadId: null, execution: { permissionMode: "auto" },
      },
    }] : []),
    { type: "client/turn/requested", seq: 1, data: {
      requestId: "request", originPluginId: "openspec-loop", senderThreadId: null,
      input: [{ type: "text", text: attempt.input }], execution: { permissionMode: "auto" },
    } },
  ];
  const bb = {
    pluginId: "openspec-loop",
    log: { warn() {} },
    agents: { registerTool(tool: { execute: typeof execute }) { execute = tool.execute; }, configure(config: Parameters<BbPluginApi["agents"]["configure"]>[0]) {
      const context = { pluginMetadata: { runId: run.id }, origin: { pluginId: "openspec-loop" } };
      const value = config(context as unknown as Parameters<typeof config>[0]);
      if (value && "instructions" in value) state.workerConfig = String(value.instructions);
    } },
    experimental_hooks: {
      on(_: string, handler: typeof admit) { admit = handler; },
      async recheck(hook: string) {
        assert.equal(hook, "message.dispatch");
        state.rechecks++;
        state.onRecheck?.();
      },
    },
    events: { on(name: string, handler: (event: { entry: QueueRow & { threadId: string } }) => void) { eventHandlers.set(name, handler); } },
    background: { service(_: string, options: { start: typeof startService }) { startService = options.start; } },
    hosts: { experimental_client: () => ({ async call(method: string, input: unknown, options?: { hostId?: string }) {
      if (method === "systemCommandProcessor") {
        assert.equal(options?.hostId, run.hostId);
        state.systemCmdLookups++;
        return state.systemCmd;
      }
      if (method === "snapshot") {
        return (await state.onSnapshot?.(hostContract.snapshot.input.parse(input))) ?? state.evidence;
      }
      if (method === "planningArtifacts") {
        const { workspace, archivePath } = input as { workspace: Workspace; archivePath?: string };
        return planningArtifacts(workspace, archivePath);
      }
      if (method === "implementationScope") {
        const pinned = hostContract.implementationScope.input.parse(input);
        return state.onImplementationScope ? state.onImplementationScope(pinned) : implementationScope(pinned);
      }
      if (method === "nativeSkillOrigin") return state.nativeOrigin;
      if (method === "preflight") return state.onPreflight?.(input as { change: string }) ?? workspace;
      if (method === "proposal") return state.proposal;
      if (method === "writable") return true;
      if (method === "liveProcesses") {
        const pids = hostContract.liveProcesses.input.parse(input);
        state.processProbes.push(pids);
        const live = pids.filter((pid) => state.livePids.has(pid));
        await state.onProcessProbe?.();
        return hostContract.liveProcesses.output.parse(live);
      }
      if (method === "findArchive") {
        if (state.realCloseout) {
          const request = hostContract.findArchive.input.parse(input);
          return findArchive(request.workspace, request.change, request.since, request.artifacts, request.destination);
        }
        state.archiveRecoveryDestination = (input as { destination?: string }).destination;
        return state.archive;
      }
      if (method === "prepareSync" && state.prepareSync) return state.prepareSync((input as { verified: Evidence }).verified);
      if (method === "checkReviewSync" && state.reviewSync) {
        const { reviewed, unstarted } = hostContract.checkReviewSync.input.parse(input);
        return state.reviewSync(reviewed, unstarted);
      }
      if (method === "destination") {
        if (state.realCloseout) {
          const request = hostContract.destination.input.parse(input);
          return checkArchiveCalendar(request.workspace, request.change, request.zone);
        }
        if (state.destinationOccupied) throw new Error("OpenSpec archive destination already exists.");
        return { destination: "/work/openspec/changes/archive/2026-11-25-fixture", zone: "UTC" };
      }
      if (method === "stageWorkerPayload") {
        const { workspace, id, program } = hostContract.stageWorkerPayload.input.parse(input);
        const file = state.payloadHost
          ? await state.payloadHost.experimental_call("stageWorkerPayload", { workspace, id, program })
          : stageWorkerPayload(tmpdir(), workspace, id, program);
        state.payloadFiles.push(file);
        await state.onPayloadStaged?.(file);
        return file;
      }
      if (method === "cleanWorkerPayloads") {
        const { workspace, ids } = hostContract.cleanWorkerPayloads.input.parse(input);
        if (state.payloadHost) return state.payloadHost.experimental_call("cleanWorkerPayloads", { workspace, ids });
        for (const id of ids) cleanWorkerPayload(tmpdir(), workspace, id);
        return true;
      }
      if (method === "archiveSetup") {
        const { workspace, grantId } = hostContract.archiveSetup.input.parse(input);
        if (!state.realCloseout) return { scratch: join(tmpdir(), `fixture-${grantId}`), grantId };
        const setup = await prepareArchiveSetup(workspace, grantId);
        t.after(() => rm(setup.scratch, { recursive: true, force: true }));
        return setup;
      }
      if (method === "archiveBinding") {
        const { workspace, setup } = hostContract.archiveBinding.input.parse(input);
        return state.realCloseout ? readArchiveBinding(workspace, setup) : { directory: "scratch", permit: "file", value: randomUUID() };
      }
      if (method === "archiveSource") {
        const { workspace, change } = hostContract.archiveSource.input.parse(input);
        return state.realCloseout ? readArchiveSource(workspace, change) : { identity: "fixture", occupied: [] };
      }
      if (method === "checkArchiveActive") {
        const { workspace, change, artifacts, source } = hostContract.checkArchiveActive.input.parse(input);
        return state.realCloseout ? checkArchiveActive(workspace, change, artifacts, source) : true;
      }
      if (method === "checkArchiveV3") {
        const { workspace, archivePath, brief, plan, verified, synced, verifyTree, validate } = hostContract.checkArchiveV3.input.parse(input);
        const result = await checkArchiveV3(workspace, archivePath, brief, plan, verified, synced, verifyTree, validate);
        await state.onArchiveV3?.(validate);
        return result;
      }
      if (method === "verifyArchiveTree") {
        const { workspace, blob, digest } = hostContract.verifyArchiveTree.input.parse(input);
        await readOriginalVerifyTree(workspace, blob, digest);
        await state.onVerifyTree?.();
        return true;
      }
      if (method === "confirmArchive") {
        const { workspace, change, artifacts, path, source, window } = hostContract.confirmArchive.input.parse(input);
        if (state.realCloseout) return confirmArchive(workspace, change, artifacts, path, source, window);
        state.archiveRecoveryDestination = path;
        return state.archive;
      }
      if (method === "retireArchive") {
        if (state.retireError) throw new Error(state.retireError);
        if (state.onRetire) return state.onRetire();
        const { workspace, setup, binding } = hostContract.retireArchive.input.parse(input);
        return state.realCloseout ? retireArchivePermit(workspace, setup, binding) : "retired";
      }
      if (method === "cleanSyncStages") {
        state.cleanedStages.push(...(input as { stages: SyncStage[] }).stages);
        return true;
      }
      if (method === "checkSync" || method === "checkSyncBaseline") {
        if (method === "checkSync") await state.onSyncCheck?.((input as { validate: boolean }).validate);
        if (state.realCloseout && method === "checkSync") {
          const request = hostContract.checkSync.input.parse(input);
          return checkSync(request.workspace, request.change, request.inventory, request.updates, request.validate, undefined, request.observed, request.pinnedValidation);
        }
        if (state.realCloseout) {
          const request = hostContract.checkSyncBaseline.input.parse(input);
          return checkSyncBaseline(request.workspace, request.inventory, request.updates, request.baselineDigest);
        }
        if (method === "checkSyncBaseline") state.syncRecoveryBaseline = (input as { baselineDigest: string }).baselineDigest;
        if (state.syncDrift) throw new Error("Main spec differs from its recorded baseline and expected Sync result.");
        if ((input as { validate: boolean }).validate && state.syncPending.length) throw new Error("Sync has pending main-spec updates.");
        return state.syncPending;
      }
      if (method === "planStatus") return {
        total: state.tasks.length, remaining: state.remaining, tasks: state.tasks,
        specs: state.reviewSync ? ["/work/openspec/changes/fixture/specs/fixture/spec.md"] : [], omitted: !state.reviewSync,
      };
      throw new Error(method);
    } }) },
    sdk: {
      projects: { async commands(context: object) {
        assert.deepEqual(context, { projectId: "project", environmentId: "env", provider: "codex" });
        return { commands: state.catalog };
      } },
      environments: { async get() { return { id: "env", hostId: "host", path: "/work", status: "ready", hostLifecycle: "active" }; } },
      threads: {
        async get({ threadId }: { threadId: string }) {
          const other = state.otherWorker?.id === threadId ? state.otherWorker : undefined;
          return { environmentId: "env", providerId: "codex", parentThreadId: other?.parentId ?? (threadId === "worker" || state.selections.some((entry) => entry.threadId === threadId) ? "parent" : null),
            deletedAt: null, archivedAt: null, runtime: { displayStatus: other?.displayStatus ?? state.displayStatus } };
        },
        async defaultExecutionOptions() { return { model: "test", permissionMode: "auto" }; },
        async spawn({ input, providerId, environment, pluginMetadata, title }: { pluginMetadata: { role: string }; input: ReturnType<typeof assignmentInput>; providerId: string; environment: object; title: string }) {
          if (state.simulateWorkers) {
            const threadId = pluginMetadata.role;
            state.spawnedWorkers.push({ role: pluginMetadata.role, title });
            state.selections.push({ threadId, input, providerId });
            state.liveAssignment = input[0].text;
            state.liveInput = input;
            state.displayStatus = "active";
            return { id: threadId };
          }
          if (!state.allowSpawn) throw new Error("Fixture has no new worker available.");
          assert.deepEqual(environment, { type: "reuse", environmentId: "env" });
          state.selections.push({ threadId: "spawned", input, providerId });
          return { id: "spawned" };
        },
        async send({ input, threadId, senderThreadId }: { input: ReturnType<typeof assignmentInput>; threadId: string; senderThreadId?: string }) {
          state.sent++;
          const text = input[0]?.text;
          if (text?.includes("\nOpenSpec Loop phase:")) {
            state.assignmentSends++;
            if (input[0].mentions?.length) assert.equal(senderThreadId, undefined, "BB prefixes sender text without adjusting skill offsets");
            state.selections.push({ threadId, input });
            if (state.acceptAssignments) {
              state.liveAssignment = text;
              state.liveInput = input;
              if (state.distinctRequests) state.liveRequest = `request-${state.assignmentSends}`;
              state.displayStatus = "active";
            }
          }
          return { delivery: "sent", messageSequence: 3 };
        },
        async stop({ threadId }: { threadId: string }) {
          if (state.otherWorker?.id === threadId) {
            state.otherWorker.displayStatus = "idle";
            return;
          }
          state.displayStatus = "idle";
          if (state.onStop) state.queue.push(state.onStop);
        },
        async list() {
          return state.workerListed ? [{ id: "worker", parentThreadId: "parent", providerId: "codex", environmentId: "env" }] : [];
        },
        async experimental_listPluginMetadata() {
          return { threads: [{ threadId: "worker", metadata: { runId: run.id, role: attempt.role, launchAttempt: attempt.id } }] };
        },
        events: { async list({ threadId, afterSeq, types }: { threadId: string; afterSeq?: string; types?: string[] }) {
          if (state.otherWorker?.id === threadId) return [
            { type: "turn/input/accepted", seq: 2, data: { clientRequestId: "peer-request" } },
            { type: "client/turn/requested", seq: 1, data: { requestId: "peer-request", originPluginId: "openspec-loop",
              input: [{ type: "text", text: state.otherWorker.attempt.input }], execution: { permissionMode: "auto" } } },
          ];
          if (threadId !== "worker" && !state.selections.some((entry) => entry.threadId === threadId)) return [];
          if (types?.includes("item/started") || (types?.includes("item/completed") && state.archiveEvents.length)) {
            return state.archiveEvents.filter(({ seq, type }) => (afterSeq === undefined || seq > Number(afterSeq)) && types.includes(type));
          }
          if (afterSeq && state.creationCommand) return [{
            type: "item/completed", seq: 3,
            data: { item: { type: "commandExecution", cmd: state.creationCommand, command: state.creationCommand,
              cwd: "/work", exitCode: 0, status: "completed" } },
          }, { type: "turn/completed", seq: 4, data: {} }];
          await state.onTurnEvidence?.();
          return state.workerHistory ?? requestRows();
        } },
        timeline: async () => ({ activeBackgroundCommands: state.background ? [{ id: "command" }] : [] }),
        queuedMessages: {
          async list() { await state.onQueueList?.(); return [...state.queue]; },
          async delete({ queuedMessageId }: { queuedMessageId: string }) {
            state.queue = state.queue.filter(({ id }) => id !== queuedMessageId);
          },
        },
        interactions: {
          async list() { return state.interaction && ["pending", "resolving"].includes(state.interaction.status) ? [state.interaction] : []; },
          async get(target: { threadId: string; interactionId: string }) {
            state.interactionReads.push(target);
            assert.equal(target.interactionId, state.interaction?.id);
            return state.interaction;
          },
        },
      },
    },
  } as unknown as BbPluginApi;
  let coordinator = coordinate(bb, runs);
  t.after(async () => {
    controller.abort();
    try { await service; }
    finally { db.close(); }
  });
  function installPlugin(plugin: (api: BbPluginApi) => void) {
    const previous = execute;
    plugin({ ...bb, storage: { ...bb.storage, database: () => db }, cli: { ...bb.cli, register() {} } });
    assert.notEqual(execute, previous, "Plugin must register its own worker tool");
  }
  return {
    run, attempt, state, runs,
    installPlugin,
    get controls() { return coordinator.controls; },
    wake(id: string) { coordinator.wake(id); },
    async reload(whileIdle?: () => void | Promise<void>, plugin?: (api: BbPluginApi) => void) {
      controller.abort();
      await service;
      await whileIdle?.();
      controller = new AbortController();
      if (plugin) installPlugin(plugin);
      else coordinator = coordinate(bb, openRuns(db));
      service = startService(controller.signal);
    },
    start() { service = startService(controller.signal); },
    current: () => runs.get(run.id) as Run,
    assigned: () => runs.getAttempt(attempt.id) as Attempt,
    waitForHost(predicate: () => boolean, peerId?: string) {
      return until(predicate, hostWaitMs, () => ({
        displayStatus: state.displayStatus,
        assignmentSends: state.assignmentSends,
        runs: [...new Set([run.id, ...(peerId ? [peerId] : []), ...runs.workIds()])].map((id) => {
          const current = runs.get(id);
          const attempt = runs.getAttempt(current?.attemptId);
          return { id, change: current?.request.change, state: current?.state, phase: current?.phase, blocker: current?.blocker,
            attemptId: current?.attemptId, attemptState: attempt?.state, result: attempt?.result?.kind };
        }),
      }));
    },
    admit(rows: QueueRow[], threadId = "worker") {
      return admit({ thread: { id: threadId, originPluginId: "openspec-loop", parentThreadId: "parent", environmentId: "env", providerId: "codex" },
        queuedMessages: rows, input: { text: rows.flatMap((row) => row.content.map(({ text }) => text)).join("\n\n") },
        originPluginId: "mixed", senderThreadId: "mixed" } as unknown as MessageDispatchHookContext);
    },
    queueEvent(event: string, row: QueueRow) { eventHandlers.get(event)!({ entry: { ...row, threadId: "worker" } }); },
    async tool(action: string, params: Record<string, unknown> = {}, threadId = "worker") {
      const result = await execute({ run: run.id, attempt: attempt.id, action, ...params },
        { threadId, projectId: "project", signal: controller.signal });
      assert.equal(typeof result, "object");
      assert.ok("isError" in (result as object));
      return result as { isError: boolean; content: { type: "text"; text: string }[] };
    },
  };
}

test("worker result is caller- and turn-bound and waits for background work after idle", async (t) => {
  const fx = fixture(t);
  assert.equal((await fx.tool("begin", { roots: ["/work"] }, "other")).isError, true);
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  const result = { kind: "done", checks: ["test passed"], findings: [], liveProcesses: [] };
  fx.runs.bindWorker(fx.run.id, "reviewer", "other");
  assert.equal((await fx.tool("result", result, "other")).isError, true);
  assert.equal(fx.assigned().result, undefined);
  assert.equal((await fx.tool("result", result)).isError, false);
  assert.equal((await fx.tool("result", result)).isError, true);
  fx.state.background = true;
  fx.start();
  await until(() => fx.assigned().result?.kind === "done");
  assert.equal(fx.current().phase, "apply");
  fx.state.displayStatus = "idle";
  await until(() => (fx.current().blocker ?? "").includes("background"));
  assert.equal(fx.current().phase, "apply");
  fx.state.background = false;
  await until(() => fx.current().phase === "verify");
});

test("an idle writer's reported subprocess holds the assignment until its PID exits", async (t) => {
  const fx = fixture(t);
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  fx.state.livePids.add(4042);
  assert.equal((await fx.tool("result", {
    kind: "done", checks: [], findings: [], liveProcesses: ["pid:4042 fixture writer"],
  })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().blocker?.includes("settlement") === true);
  assert.equal(fx.current().attemptId, fx.attempt.id);
  assert.equal(fx.current().reports, undefined);
  fx.state.livePids.delete(4042);
  await until(() => fx.current().phase === "verify");
  assert.equal(fx.assigned().processesSettled, true);
});

test("Stop settles each unknown process report using parent evidence and still checks BB work and known PIDs", async (t) => {
  const fx = fixture(t);
  const { controls, run, attempt } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("result", {
    kind: "done", checks: [], findings: [], liveProcesses: ["unknown helper", "pid:4042 writer", "pid:0 no usable PID"],
  })).isError, false);
  fx.state.livePids.add(4042);
  controls.stop(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().blocker?.includes("reports 1, 3") === true);
  const settlementReports = () => fx.current().reports?.filter(({ id }) => id === `${attempt.id}-process-settlement`);
  await until(() => settlementReports()?.[0]?.state === "delivered");
  const notice = settlementReports()?.[0].text ?? "";
  assert.match(notice, /1\. "unknown helper"/);
  assert.match(notice, /3\. "pid:0 no usable PID"/);
  assert.ok(notice.includes(`bb openspec-loop settle-process ${run.id} ${attempt.id} <report-number> --evidence <text>`));
  assert.throws(() => controls.settleProcess("worker", run.id, attempt.id, 1, "verified"), /cannot control/);
  assert.throws(() => controls.settleProcess(run.parentId, run.id, "old", 1, "verified"), /stale/);
  assert.throws(() => controls.settleProcess(run.parentId, run.id, attempt.id, 2, "verified"), /checked by PID/);
  controls.settleProcess(run.parentId, run.id, attempt.id, 1, "The helper's terminal exited and its process was absent.");
  await until(() => fx.current().blocker?.includes("reports 3") === true);
  assert.throws(() => fx.runs.start({ ...run, parentId: "other" }, run.request), /already claims/);
  fx.state.background = true;
  controls.settleProcess(run.parentId, run.id, attempt.id, 3, "The identified child was observed exiting.");
  await until(() => fx.current().blocker?.includes("BB interactions") === true);
  assert.equal(fx.assigned().processesSettled, undefined);
  fx.state.background = false;
  await until(() => fx.current().blocker?.includes("settlement") === true);
  assert.equal(fx.current().state, "stopping");
  fx.state.livePids.delete(4042);
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.assigned().processesSettled, true);
  assert.deepEqual(Object.keys(fx.assigned().processEvidence ?? {}), ["1", "3"]);
  assert.equal(settlementReports()?.length, 1);
  assert.notEqual(fx.runs.start({ ...run, parentId: "other" }, run.request).id, run.id);
});

test("a queued writer rechecks current inputs before clearance", async (t) => {
  const fx = fixture(t);
  fx.state.evidence = { ...base, full: "edited", implementation: "edited" };
  const denied = await fx.tool("begin", { roots: ["/work"] });
  assert.equal(denied.isError, true);
  assert.match(fx.assigned().rejectReason ?? "", /stale/);
  assert.equal(fx.assigned().clearedRequest, undefined);
});

test("writer clearance checks the full peer scope after every recapture", async (t) => {
  for (const lateEdit of [false, true]) {
    await t.test(lateEdit ? "edit after the second release" : "both released receipts match", async (caseTest) => {
      const fx = fixture(caseTest, "revise");
      const peers = ["first", "second"].map((change) => fx.runs.start({ ...fx.run, parentId: change, workspace: {
        checkout: `/peer-${change}`, planningRoot: "/work", changeDir: `/work/openspec/changes/${change}`,
      } }, { change, brief: "Independent work" }));
      const paths = peers.map(({ workspace }) => workspace.changeDir);
      const observed: string[][] = [];
      let secondContents = "at release";
      fx.state.onSnapshot = async ({ authorScope = [] }) => {
        const files: NonNullable<Evidence["authorScope"]>["paths"] = [[paths[0], "at release"], [paths[1], secondContents]];
        const evidence = { ...base, authorScope: { paths: files.filter(([path]) => !authorScope.includes(path)), indexPaths: [], excluded: authorScope } };
        const released = peers[observed.length];
        observed.push(authorScope);
        if (released) {
          fx.runs.save({ ...released, state: "stopped" });
          fx.runs.release(released.id, [[released.workspace.changeDir, "at release"]]);
          if (lateEdit && released === peers[1]) secondContents = "edited after release";
        }
        return evidence;
      };
      const result = await fx.tool("begin", { roots: ["/work"] });
      assert.equal(result.isError, lateEdit, result.content[0].text);
      assert.equal(fx.assigned().clearedRequest, lateEdit ? undefined : "request");
      assert.deepEqual(observed, [paths, [paths[1]], []]);
      if (lateEdit) assert.match(result.content[0].text, /planning-store evidence is stale/);
    });
  }
});

test("peer snapshot retries are bounded and clearance recovers after the scope settles", async (t) => {
  const fx = fixture(t, "revise");
  let reads = 0;
  fx.state.onSnapshot = async ({ authorScope = [] }) => {
    const change = `peer-${++reads}`;
    fx.runs.start({ ...fx.run, parentId: change, workspace: { checkout: `/${change}`, planningRoot: "/work",
      changeDir: `/work/openspec/changes/${change}` } }, { change, brief: "Independent work" });
    return { ...base, authorScope: { paths: [], indexPaths: [], excluded: authorScope } };
  };
  const denied = await fx.tool("begin", { roots: ["/work"] });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /planning snapshot is stale/);
  assert.equal(reads, 3);
  assert.equal(fx.assigned().clearedRequest, undefined);

  fx.state.onSnapshot = async ({ authorScope = [] }) => {
    reads++;
    return { ...base, authorScope: { paths: [], indexPaths: [], excluded: authorScope } };
  };
  const accepted = await fx.tool("begin", { roots: ["/work"] });
  assert.equal(accepted.isError, false, accepted.content[0].text);
  assert.equal(fx.assigned().clearedRequest, "request");
  assert.equal(fx.assigned().rejectReason, undefined);
  assert.equal(reads, 4);
});

test("a stable peer scope preserves the host snapshot error", async (t) => {
  const fx = fixture(t, "revise");
  let reads = 0;
  fx.state.onSnapshot = async () => {
    reads++;
    throw new Error("Fixture host snapshot failed");
  };
  const result = await fx.tool("begin", { roots: ["/work"] });
  assert.equal(result.isError, true);
  assert.equal(result.content[0].text, "Fixture host snapshot failed");
  assert.equal(fx.assigned().clearedRequest, undefined);
  assert.equal(reads, 1);
});

test("reload cancels an in-flight writer snapshot before it can recapture", async (t) => {
  const fx = fixture(t, "revise");
  const peer = fx.runs.start({ ...fx.run, parentId: "peer", workspace: {
    checkout: "/peer", planningRoot: "/work", changeDir: "/work/openspec/changes/peer",
  } }, { change: "peer", brief: "Independent work" });
  fx.runs.save({ ...peer, state: "paused" });
  const gate = barrier();
  let reads = 0;
  fx.state.onSnapshot = async () => {
    if (++reads === 1) await gate.wait();
    return base;
  };
  const pending = fx.tool("begin", { roots: ["/work"] });
  try {
    await gate.reached();
    fx.runs.release(peer.id);
    await fx.reload();
  } finally {
    gate.release();
  }
  const denied = await pending;
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /aborted/);
  assert.equal(fx.assigned().clearedRequest, undefined);
  assert.equal(reads, 1);
});

test("a native retry can use recorded lineage and a missing lineage gets no clearance", async (t) => {
  const fx = fixture(t);
  fx.state.retry = true;
  fx.state.knownLineage = false;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  fx.state.knownLineage = true;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal(fx.assigned().clearedRequest, "retry");
});

test("stop fences writer entry and retains ownership while background work is live", async (t) => {
  const fx = fixture(t);
  const { run, controls } = fx;
  fx.state.background = true;
  assert.deepEqual(controls.stop(run.parentId, run.id), { id: run.id, state: "stopping" });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  fx.start();
  await until(() => (fx.current().blocker ?? "").includes("write-capable"));
  assert.throws(() => fx.runs.start({ ...run, parentId: "other" }, run.request), /already claims/);
  fx.state.background = false;
  await until(() => fx.current().state === "stopped");
  const other = fx.runs.start({ ...run, parentId: "other" }, run.request);
  assert.notEqual(other.id, run.id);
  assert.throws(() => controls.resume(run.parentId, run.id), /already claims/);
});

test("Stop accepts only process information from the outgoing assignment, including during claim release", async (t) => {
  const fx = fixture(t);
  const { run, attempt } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  const snapshot = barrier();
  fx.state.onSnapshot = snapshot.wait;
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  try {
    await snapshot.reached();
    const liveProcesses = ["pid:4042 late writer"];
    const result = { kind: "done", liveProcesses, checks: ["late phase result"], findings: [] };
    assert.equal((await fx.tool("settlement", { liveProcesses }, "other")).isError, true);
    fx.state.retry = true;
    fx.state.knownLineage = false;
    assert.equal((await fx.tool("settlement", { liveProcesses })).isError, true);
    fx.state.retry = false;
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
    fx.state.livePids.add(4042);
    assert.equal((await fx.tool("result", result)).isError, false);
    fx.state.completedRequest = true;
    assert.equal((await fx.tool("settlement", { liveProcesses: ["late PID-less helper"] })).isError, false);
    assert.equal(fx.assigned().result, undefined);
    assert.deepEqual(fx.assigned().lateProcesses, [...liveProcesses, "late PID-less helper"]);
  } finally {
    snapshot.release();
  }
  await until(() => fx.current().blocker?.includes("reports 2") === true);
  fx.controls.settleProcess(run.parentId, run.id, attempt.id, 2, "The helper exited and its output finished.");
  await until(() => fx.current().blocker?.includes("settlement") === true && !fx.current().blocker?.includes("reports 2"));
  assert.throws(() => fx.runs.start({ ...run, parentId: "other" }, run.request), /already claims/);
  fx.state.livePids.delete(4042);
  await until(() => fx.current().state === "stopped");
  assert.equal((await fx.tool("settlement", { liveProcesses: ["pid:4042 stale writer"] })).isError, true);
});

test("Stop merges lost dispatch acknowledgement with a process report received during queue lookup", async (t) => {
  const fx = fixture(t);
  const { run } = fx;
  fx.runs.saveAttempt({ ...fx.assigned(), state: "claimed", requestId: undefined });
  const queueLookup = barrier();
  fx.state.onQueueList = queueLookup.wait;
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  try {
    await queueLookup.reached();
    fx.state.livePids.add(4042);
    assert.equal((await fx.tool("settlement", { liveProcesses: ["pid:4042 late writer"] })).isError, false);
  } finally {
    queueLookup.release();
  }
  await until(() => fx.current().blocker?.includes("settlement") === true);
  assert.equal(fx.assigned().requestId, "request");
  assert.deepEqual(fx.assigned().lateProcesses, ["pid:4042 late writer"]);
  assert.throws(() => fx.runs.start({ ...run, parentId: "peer" }, run.request), /already claims/);
  fx.state.livePids.delete(4042);
  await until(() => fx.current().state === "stopped");
});

test("Stop probes all distinct PIDs in batches accepted by the host contract", async (t) => {
  const fx = fixture(t);
  const { run, attempt } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  const pids = Array.from({ length: 30 }, (_, index) => 1000 + index);
  const result = workerParameters.parse({ run: run.id, attempt: attempt.id, action: "result", kind: "done",
    liveProcesses: pids.map((pid) => `pid:${pid} writer`) });
  assert.equal((await fx.tool("result", result)).isError, false);
  fx.controls.stop(run.parentId, run.id);
  assert.equal((await fx.tool("settlement", { liveProcesses: ["pid:1000 same PID", "pid:1030 late writer"] })).isError, false);
  fx.state.livePids.add(1030);
  fx.start();
  await until(() => fx.current().blocker?.includes("settlement") === true);
  assert.deepEqual(fx.state.processProbes.slice(0, 2), [pids, [1030]]);
  assert.equal(fx.current().state, "stopping");
  fx.state.livePids.delete(1030);
  await until(() => fx.current().state === "stopped");
});

test("a repeated PID report invalidates an older in-flight settlement probe", async (t) => {
  const fx = fixture(t);
  const { run } = fx;
  const report = "pid:4042 writer";
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [report] })).isError, false);
  const probe = barrier();
  fx.state.onProcessProbe = probe.wait;
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  try {
    await probe.reached();
    fx.state.livePids.add(4042);
    assert.equal((await fx.tool("settlement", { liveProcesses: [report] })).isError, false);
  } finally {
    probe.release();
  }
  await until(() => fx.state.processProbes.length >= 2);
  assert.equal(fx.current().state, "stopping");
  fx.state.livePids.delete(4042);
  await until(() => fx.current().state === "stopped");
});

test("repeated begin rechecks cached clearance after an asynchronous BB turn lookup", async (t) => {
  for (const intervening of ["Stop", "result"] as const) {
    const fx = fixture(t);
    const { run } = fx;
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
    assert.match((await fx.tool("begin", { roots: ["/work"] })).content[0].text, /already has clearance/);
    const lookup = barrier();
    fx.state.onTurnEvidence = lookup.wait;
    const cached = fx.tool("begin", { roots: ["/work"] });
    try {
      await lookup.reached();
      fx.state.onTurnEvidence = undefined;
      if (intervening === "Stop") fx.controls.stop(run.parentId, run.id);
      else assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
    } finally {
      lookup.release();
    }
    assert.equal((await cached).isError, true);
  }
});

test("a delayed proposal receipt cannot overwrite one recorded by a concurrent tool call", async (t) => {
  const fx = fixture(t, "propose");
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  const lookup = barrier();
  let reads = 0;
  fx.state.onTurnEvidence = async () => { if (++reads === 2) await lookup.wait(); };
  fx.state.proposal = "older identity";
  const first = fx.tool("proposal_created");
  try {
    await lookup.reached();
    fx.state.proposal = "current identity";
    assert.equal((await fx.tool("proposal_created")).isError, false);
  } finally {
    lookup.release();
  }
  assert.equal((await first).isError, true);
  assert.equal(fx.current().proposeReceipt, "current identity");
});

const verdictFinding = { location: "tasks.md", expected: "Cover the acceptance criterion", evidence: "The check is missing" };

test("clean checker submissions can be corrected in the live turn", async (t) => {
  for (const phase of ["review", "verify"] as const) {
    const fx = fixture(t, phase);
    assert.equal((await fx.tool("begin")).isError, false);
    const invalid = [{ findings: [verdictFinding], checks: ["passed"] }];
    if (phase === "verify") invalid.push({ findings: [], checks: [] }, { findings: [], checks: [" \t"] });
    for (const verdict of invalid) {
      assert.equal((await fx.tool("result", { kind: "clean", liveProcesses: [], ...verdict })).isError, true);
      assert.equal(fx.assigned().result, undefined);
    }
    const checks = phase === "review" ? [] : [" ", "regression passed"];
    assert.equal((await fx.tool("result", { kind: "clean", findings: [], liveProcesses: [], checks })).isError, false);
  }
});

test("saved invalid clean verdicts return to the same checker after reload", async (t) => {
  for (const [phase, findings, checks, correction] of [
    ["review", [verdictFinding], [], "clean"],
    ["verify", [verdictFinding], ["passed"], "findings"],
    ["verify", [], [], "clean"],
    ["verify", [], undefined, "clean"],
    ["verify", [], ["  "], "clean"],
  ] as const) {
    const fx = fixture(t, phase);
    assert.equal((await fx.tool("begin")).isError, false);
    fx.state.acceptAssignments = true;
    await fx.reload(() => {
      fx.runs.saveAttempt({ ...fx.assigned(), result: { kind: "clean", findings: [...findings], checks: checks ? [...checks] : [], liveProcesses: [] } });
      if (checks === undefined) fx.runs.db.prepare("UPDATE attempts SET body = json_remove(body, '$.result.checks') WHERE id = ?").run(fx.attempt.id);
      fx.state.displayStatus = "idle";
    });
    await until(() => fx.state.assignmentSends === 1);
    const attempt = fx.runs.getAttempt(fx.current().attemptId)!;
    assert.equal(attempt.phase, phase);
    assert.equal(fx.current().verified, undefined);
    assert.match(attempt.input, /zero findings|nonblank verification check/);
    assert.equal(fx.assigned().state, "settled");
    assert.equal(fx.runs.workers(fx.run.id)[attempt.role], "worker");
    assert.equal((await fx.tool("begin", { attempt: attempt.id })).isError, false);
    const result = await fx.tool("result", { attempt: attempt.id, kind: correction,
      findings: correction === "findings" ? [verdictFinding] : [], checks: phase === "verify" ? ["checked"] : [] });
    assert.equal(result.isError, false, result.content[0].text);
    fx.state.displayStatus = "idle";
    fx.wake(fx.run.id);
    await until(() => fx.current().phase === (phase === "review" || correction === "findings" ? "apply" : "sync"));
    if (correction === "findings") assert.deepEqual(fx.current().repairFindings, [verdictFinding]);
  }
});

test("a changed checker input discards the verdict and reports the mutation", async (t) => {
  const fx = fixture(t, "review");
  assert.equal((await fx.tool("begin")).isError, false);
  assert.equal((await fx.tool("result", { kind: "clean", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.evidence = { ...base, full: "changed", implementation: "changed" };
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /changed during a read-only check/);
  assert.equal(fx.current().phase, "review");
});

test("a checker returning no result pauses before retrying changed inputs, including across Stop", async (t) => {
  for (const phase of ["review", "verify"] as const) {
    const fx = fixture(t, phase);
    assert.equal((await fx.tool("begin")).isError, false);
    fx.state.evidence = { ...base, full: "checker edit", implementation: "checker edit" };
    fx.state.displayStatus = "idle";
    if (phase === "verify") fx.controls.stop(fx.run.parentId, fx.run.id);
    fx.start();
    if (phase === "verify") {
      await until(() => fx.current().state === "stopped");
      fx.state.evidence = base;
      fx.controls.resume(fx.run.parentId, fx.run.id);
    }
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker ?? "", /changed during a read-only check/);
    assert.equal(fx.current().attemptId, undefined);
    assert.equal(fx.state.assignmentSends, 0);
  }
});

test("a checker returning no result still gets one retry on unchanged inputs", async (t) => {
  const fx = fixture(t, "review");
  assert.equal((await fx.tool("begin")).isError, false);
  fx.state.displayStatus = "idle";
  fx.state.acceptAssignments = true;
  fx.start();
  await until(() => fx.state.assignmentSends === 1);
  assert.equal(fx.assigned().state, "settled");
  assert.equal(fx.current().reportRetries, 1);
  assert.equal(fx.current().state, "running");
});

test("interrupted authors cannot normalize implementation edits into their next assignment", async (t) => {
  for (const phase of ["propose", "revise"] as const) {
    const fx = fixture(t, phase);
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
    fx.state.evidence = { ...base, implementation: "author edited implementation", full: "author edit" };
    fx.state.displayStatus = "idle";
    if (phase === "revise") fx.controls.stop(fx.run.parentId, fx.run.id);
    fx.start();
    if (phase === "revise") {
      await until(() => fx.current().state === "stopped");
      assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
      fx.controls.resume(fx.run.parentId, fx.run.id);
    }
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
    assert.equal(fx.assigned().result, undefined);
    assert.equal(fx.state.assignmentSends, 0);
  }
});

async function sharedStoreAuthor(t: TestContext, nested = false, legacy = false,
  { phase = "revise", gitStore = false, checkoutInsideStore = false, local = false }: {
    phase?: "apply" | "revise" | "review" | "verify"; gitStore?: boolean; checkoutInsideStore?: boolean; local?: boolean;
  } = {}) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-author-scope-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, ...(checkoutInsideStore ? ["store", "work", "checkout"] : ["checkout"]));
  const planningRoot = local ? checkout : join(nested ? checkout : root, "store");
  const changes = join(planningRoot, "openspec", "changes");
  const workspace = { checkout, planningRoot, changeDir: join(changes, "fixture"), store: local ? undefined : "shared" };
  const peerDir = join(changes, "peer");
  const sibling = join(changes, "unclaimed", "tasks.md");
  await mkdir(checkout, { recursive: true });
  for (const dir of [workspace.changeDir, peerDir, join(changes, "unclaimed")]) await mkdir(dir, { recursive: true });
  await command("git", ["init", "-q"], checkout);
  if (gitStore) await command("git", ["init", "-q"], planningRoot);
  await writeFile(join(planningRoot, "README.md"), "Store instructions\n");
  await writeFile(join(workspace.changeDir, "tasks.md"), "- [ ] Assigned work\n");
  await writeFile(sibling, "- [ ] Unclaimed work\n");
  await writeFile(join(peerDir, "tasks.md"), "- [ ] Independent work\n");
  const before = await snapshot(workspace, undefined, undefined, []);
  if (legacy) delete before.authorScope?.indexPaths;
  const fx = fixture(t, phase, true, workspace, before);
  fx.state.onSnapshot = async ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
  const startPeer = () => fx.runs.start({
    ...fx.run, parentId: "independent-parent", workspace: { ...workspace, checkout: join(root, "independent"), changeDir: peerDir, store: "shared" },
  }, { change: "peer", brief: "Independent work" });
  return { fx, workspace, sibling, peerDir, changes, startPeer };
}

test("change index evidence scopes staged tasks to the verified change in a separate store", async (t) => {
  const { workspace, peerDir, startPeer } = await sharedStoreAuthor(t);
  assert.equal((await snapshot(workspace)).changeIndex, null);
  await command("git", ["init", "-q"], workspace.planningRoot);
  const empty = await snapshot(workspace);
  assert.equal(empty.changeIndex, digest("[]"));
  const task = join(workspace.changeDir, "tasks.md");
  await command("git", ["add", "--", task], workspace.planningRoot);
  const baseline = await snapshot(workspace, undefined, undefined, []);
  assert.notEqual(baseline.changeIndex, empty.changeIndex);
  assert.equal(new Map(baseline.authorScope?.indexPaths).get(workspace.changeDir), baseline.changeIndex);
  startPeer();
  await command("git", ["add", "--", join(peerDir, "tasks.md")], workspace.planningRoot);
  assert.equal((await snapshot(workspace)).full, baseline.full);
  const working = await readFile(task);
  await writeFile(task, "staged copy");
  await command("git", ["add", "--", task], workspace.planningRoot);
  await writeFile(task, working);
  const changed = await snapshot(workspace);
  assert.equal(changed.plan, baseline.plan);
  assert.equal(changed.implementation, baseline.implementation);
  assert.notEqual(changed.changeIndex, baseline.changeIndex);
  assert.notEqual(changed.full, baseline.full);
});

async function sharedStoreCloseout(t: TestContext, gitStore = false) {
  const fixture = await sharedStoreAuthor(t, false, false, { gitStore });
  const { fx, workspace, peerDir, startPeer } = fixture;
  const peer = startPeer();
  for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
    const previous = process.env[key];
    process.env[key] = join(dirname(workspace.checkout), "global");
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  await mkdir(peer.workspace.checkout);
  await command("git", ["init", "-q"], peer.workspace.checkout);
  await writeFile(join(workspace.planningRoot, "openspec", "config.yaml"), "schema: spec-driven\n");
  await mkdir(join(workspace.planningRoot, "openspec", "specs"), { recursive: true });
  await writeFile(join(peerDir, ".openspec.yaml"), "schema: spec-driven\n");
  await writeFile(join(peerDir, "proposal.md"), "## Why\nExercise a peer closeout.\n\n## What Changes\nAdd two fixture specs.\n");
  await writeFile(join(peerDir, "design.md"), "## Decisions\nUse two independent capabilities.\n");
  await writeFile(join(peerDir, "tasks.md"), "## Tasks\n\n- [x] Verify the fixture\n");
  for (const capability of ["first", "second"]) {
    const delta = join(peerDir, "specs", capability);
    await mkdir(delta, { recursive: true });
    await writeFile(join(delta, "spec.md"), `## ADDED Requirements\n\n### Requirement: ${capability}\nThe system SHALL provide the fixture capability.\n\n#### Scenario: Example\n- **WHEN** the fixture runs\n- **THEN** it returns the expected result\n`);
  }
  await command("openspec", ["store", "register", workspace.planningRoot, "--id", workspace.store!, "--yes", "--json"], peer.workspace.checkout);
  const verified = await snapshot(peer.workspace);
  const plan = await prepareSync(peer.workspace, "peer", verified);
  assert.ok(plan);
  const before = await snapshot(workspace, undefined, undefined, [peerDir]);
  assert.ok(before.authorScope);
  fx.runs.saveAttempt({ ...fx.assigned(), before: { ...before, authorScope: { ...before.authorScope, mainSpecsReceipt: 0 } } });
  fx.state.realCloseout = true;
  const sync = (position: number) => {
    const file = plan.updates[position];
    fx.runs.recordSyncWrite(peer.id, { mainSpecs: verified.mainSpecs, mainSpecsIndex: verified.mainSpecsIndex });
    const command = spawnSync(process.execPath, [], { input: syncFileProgram(peer.workspace, "peer", file.path, verified, plan, randomUUID()), encoding: "utf8" });
    assert.equal(command.status, 0, command.stderr);
  };
  const archive = async () => {
    await command("openspec", ["archive", "peer", "--store", peer.workspace.store!, "--skip-specs", "--json"], peer.workspace.checkout);
    return archiveDestination(peer.workspace, "peer");
  };
  return { ...fixture, peer, verified, plan, sync, archive };
}

test("staged-only tasks require fresh Verify before the first Sync write", async (t) => {
  for (const prepared of [false, true]) {
    await t.test(prepared ? "prepared plan" : "Sync admission", async (c) => {
      const { peer, verified, plan } = await sharedStoreCloseout(c, true);
      const workspace = peer.workspace;
      const fx = fixture(c, "sync", true, workspace, verified, "peer");
      fx.runs.save({ ...fx.current(), verified, syncPlan: prepared ? plan : undefined, attemptId: undefined });
      fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
      await command("git", ["add", "--", join(workspace.changeDir, "tasks.md")], workspace.planningRoot);
      fx.start();
      await fx.waitForHost(() => fx.current().phase === "verify" || fx.current().state === "paused");
      assert.equal(fx.current().phase, "verify", fx.current().blocker);
      assert.equal(fx.current().verified, undefined);
      assert.equal(fx.current().syncPlan, undefined);
      assert.equal(fx.runs.syncWrite(fx.run.id), null);
      for (const update of plan.updates) await assert.rejects(lstat(update.path), { code: "ENOENT" });
    });
  }
});

test("staged drift during the Sync dispatch interval returns to Verify without a write", async (t) => {
  for (const pending of [true, false]) {
    await t.test(pending ? "pending writer" : "already synchronized", async (c) => {
      const shared = await sharedStoreCloseout(c, true);
      const workspace = shared.peer.workspace;
      if (!pending) shared.plan.updates.forEach((_, index) => shared.sync(index));
      const verified = await snapshot(workspace);
      const plan = await prepareSync(workspace, "peer", verified);
      assert.ok(plan);
      assert.equal(plan.updates.some(update => update.baseline !== update.expected), pending);
      const fx = fixture(c, "sync", true, workspace, verified, "peer");
      fx.runs.save({ ...fx.current(), verified, syncPlan: plan, attemptId: undefined });
      fx.state.realCloseout = true;
      fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
      let injected = false;
      fx.state.onSyncCheck = async validate => {
        assert.equal(validate, false);
        await command("git", ["add", "--", join(workspace.changeDir, "tasks.md")], workspace.planningRoot);
        injected = true;
      };
      fx.start();
      await fx.waitForHost(() => fx.current().phase !== "sync" || fx.current().state === "paused" || fx.state.assignmentSends > 0);
      assert.ok(injected);
      assert.equal(fx.current().phase, "verify", fx.current().blocker);
      assert.equal(fx.current().verified, undefined);
      assert.equal(fx.current().syncPlan, undefined);
      assert.equal(fx.runs.syncWrite(fx.run.id), null);
      assert.equal(fx.state.selections.some(({ input }) => input[0].text.includes("OpenSpec Loop phase: sync.")), false);
      for (const { path, baseline } of plan.updates) {
        if (baseline === null) await assert.rejects(lstat(path), { code: "ENOENT" });
        else assert.equal(await readFile(path, "utf8"), baseline);
      }
    });
  }
});

test("denied Sync begin or first file grant re-verifies only an unwritten plan without an owner decision", async (t) => {
  for (const action of ["begin", "sync_file"]) {
    for (const writes of ["none", "partial", "uncertain", "owner decision"]) {
      await t.test(`${action}, ${writes}`, async (c) => {
        const { peer, verified, plan, sync } = await sharedStoreCloseout(c, true);
        const workspace = peer.workspace;
        if (writes === "partial") sync(0);
        const stage = () => command("git", ["add", "--", join(workspace.changeDir, "tasks.md")], workspace.planningRoot);
        if (action === "begin") await stage();
        const atDispatch = await snapshot(workspace);
        const fx = fixture(c, "sync", true, workspace, atDispatch, "peer");
        fx.state.realCloseout = true;
        fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
        fx.runs.save({ ...fx.current(), verified, syncPlan: plan, pendingSync: plan.updates.map(({ path }) => path) });
        if (writes === "partial" || writes === "uncertain") fx.runs.recordSyncWrite(fx.run.id, {
          mainSpecs: verified.mainSpecs, mainSpecsIndex: writes === "uncertain" ? undefined : verified.mainSpecsIndex,
        });
        const write = fx.runs.syncWrite(fx.run.id);
        const begin = () => fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] });
        if (action === "sync_file") {
          const allowed = await begin();
          assert.equal(allowed.isError, false, allowed.content[0].text);
          await stage();
        }
        const storedPlan = fx.current().syncPlan;
        const denied = action === "begin" ? await begin() : await fx.tool("sync_file", { path: plan.updates[1].path });
        assert.equal(denied.isError, true);
        assert.match(denied.content[0].text, /planning-store index/);
        assert.equal(!!fx.assigned().clearedRequest, action === "sync_file");
        assert.equal(fx.assigned().syncStages, undefined);
        const decision = writes === "owner decision" ? { question: "Restore the original staged entries?",
          evidence: denied.content[0].text, consequence: "The Sync worker needs the owner's choice." } : undefined;
        const result = await fx.tool("result", { kind: "blocked", checks: [denied.content[0].text], findings: [], liveProcesses: [], decision });
        assert.equal(result.isError, false, result.content[0].text);
        fx.state.displayStatus = "idle";
        fx.start();
        await fx.waitForHost(() => fx.current().phase === "verify" || fx.current().state === "paused");
        if (writes === "none") {
          assert.equal(fx.current().phase, "verify", fx.current().blocker);
          assert.equal(fx.current().verified, undefined);
          assert.equal(fx.current().syncPlan, undefined);
        } else {
          assert.equal(fx.current().state, "paused");
          assert.equal(fx.current().phase, "sync");
          assert.equal(fx.current().verified?.full, verified.full);
          assert.deepEqual(fx.current().syncPlan, storedPlan);
          if (decision) assert.equal(fx.current().decision?.question, decision.question);
        }
        assert.deepEqual(fx.runs.syncWrite(fx.run.id), write);
        await assert.rejects(lstat(plan.updates[1].path), { code: "ENOENT" });
      });
    }
  }
});

async function packagedCloseout(t: TestContext, transport: "POSIX" | "portable staged", processor: "system" | "bare" | "other" = "system", staleLaunch = false) {
  const repository = fileURLToPath(new URL("..", import.meta.url));
  const pluginDir = await mkdtemp(join(tmpdir(), "bb-loop-plugin-"));
  t.after(() => rm(pluginDir, { recursive: true, force: true }));
  for (const path of ["src", "server.ts", "host.ts", "package.json"]) {
    await cp(join(repository, path), join(pluginDir, path), { recursive: true });
  }
  await symlink(join(repository, "node_modules"), join(pluginDir, "node_modules"), "junction");
  const build = spawnSync("bb", ["plugin", "build"], { cwd: pluginDir, encoding: "utf8", shell: process.platform === "win32" });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const plugin = (await import(pathToFileURL(join(pluginDir, "dist/server.js")).href)).default;
  const builtHost: typeof import("../host.ts").default = (await import(pathToFileURL(join(pluginDir, "dist/host.js")).href)).default;
  await rm(pluginDir, { recursive: true });

  const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-closeout-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  const checkout = join(root, "worker's $ checkout");
  const workspace: Workspace = transport === "POSIX" ? (await sharedStoreCloseout(t, true)).peer.workspace : {
    checkout, planningRoot: checkout, changeDir: join(checkout, "openspec", "changes", "peer"), workerTransport: "staged",
  };
  const { changeDir, planningRoot } = workspace;
  if (transport !== "POSIX") {
    await mkdir(changeDir, { recursive: true });
    await command("git", ["init", "-q"], checkout);
    await writeFile(join(planningRoot, "openspec", "config.yaml"), "schema: spec-driven\n");
    await writeFile(join(changeDir, ".openspec.yaml"), "schema: spec-driven\n");
    await writeFile(join(changeDir, "proposal.md"), "## Why\nExercise a packaged worker.\n\n## What Changes\nAdd two specifications.\n");
    await writeFile(join(changeDir, "design.md"), "## Decisions\nUse separate workers.\n");
    await writeFile(join(changeDir, "tasks.md"), "- [x] Verify the worker.\n");
  }
  for (const name of ["first", "second"]) {
    const delta = join(changeDir, "specs", name);
    await mkdir(delta, { recursive: true });
    const text = name === "first" ? "text" : "literal $quoted ' 😀 ".repeat(2400);
    await writeFile(join(delta, "spec.md"), `## ADDED Requirements\n\n### Requirement: ${name}\nThe system SHALL retain the supplied text.\n\n#### Scenario: Round trip\n- **WHEN** the worker syncs\n- **THEN** it preserves ${text}\n`);
  }
  const unrelated = join(planningRoot, "openspec", "specs", "unrelated", "spec.md");
  await mkdir(dirname(unrelated), { recursive: true });
  const original = "# unrelated Specification\n\n## Purpose\n\nPreserve this unrelated capability while other main specifications are synchronized.\n\n## Requirements\n\n" +
    (await readFile(join(changeDir, "specs", "first", "spec.md"), "utf8")).split("\n\n").slice(1).join("\n\n");
  await writeFile(unrelated, original);
  const tracked = join(planningRoot, "openspec", "specs", "second", "spec.md");
  await mkdir(dirname(tracked), { recursive: true });
  await writeFile(tracked, original.replace("# unrelated", "# second"), { mode: 0o600 });
  await command("git", ["add", "--", tracked], planningRoot);
  await command("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "commit", "-qm", "Track existing main spec"], planningRoot);
  const changeRepository = staleLaunch ? dirname(changeDir) : planningRoot;
  const tasks = join(changeDir, "tasks.md");
  const stageTasks = async (drift: boolean, repository = planningRoot) => {
    const bytes = await readFile(tasks);
    if (drift) await writeFile(tasks, "Changed only in the index");
    try { await command("git", ["add", "--", tasks], repository); }
    finally { if (drift) await writeFile(tasks, bytes); }
  };
  if (transport === "POSIX") await stageTasks(false);
  if (staleLaunch) {
    await command("git", ["init", "-q"], changeRepository);
    await stageTasks(false, changeRepository);
    for (const repo of [planningRoot, changeRepository]) {
      assert.match(await command("git", ["ls-files", "--stage", "--", tasks], repo), /100644 .+peer\/tasks\.md/);
    }
  }
  const verified = await snapshot(workspace);
  const plan = await prepareSync(workspace, "peer", verified);
  assert.ok(plan);
  const fx = fixture(t, "sync", true, workspace, verified, "peer");
  if (transport === "POSIX") {
    const sibling = join(dirname(changeDir), "fixture");
    fx.runs.start({ ...fx.run, parentId: "sibling-parent", workspace: { ...workspace, checkout, changeDir: sibling } },
      { change: "fixture", brief: "Independent sibling" });
    await command("git", ["add", "--", join(sibling, "tasks.md")], changeRepository);
  }
  // The host RPC supplies the system path independently of the provider event.
  fx.state.systemCmd = processor === "bare" ? null : String.raw`D:\Operating System\System32\cmd.exe`;
  fx.installPlugin(plugin);
  const dataDir = join(root, "host's $ data");
  await mkdir(dataDir);
  const hostHarness = async () => {
    const tempDir = await mkdtemp(join(root, "host-process-"));
    return experimental_createHostEntryHarness(builtHost, { experimental_paths: { dataDir, tempDir } });
  };
  fx.state.payloadHost = await hostHarness();
  if (process.platform !== "win32") {
    assert.equal(await fx.state.payloadHost.experimental_call("systemCommandProcessor", null), null);
  }
  t.after(() => fx.state.payloadHost!.experimental_dispose());
  fx.state.realCloseout = true;
  fx.state.onSnapshot = ({ workspace, archivePath }) => snapshot(workspace, archivePath);
  fx.runs.save({ ...fx.current(), verified, syncPlan: plan, pendingSync: plan.updates.map(({ path }) => path) });
  const tool = async (action: string, params: Record<string, unknown> = {}) => {
    const reply = await fx.tool(action, { attempt: fx.current().attemptId, ...params });
    assert.equal(reply.isError, false, reply.content[0].text);
    return reply.content[0].text;
  };
  const roots = [...new Set([workspace.checkout, planningRoot])];
  await tool("begin", { roots });
  const bin = join(root, "bin");
  await mkdir(bin);
  const invocations = join(bin, "archive-invocations");
  await writeFile(invocations, "");
  const windows = process.platform === "win32";
  await writeFile(join(bin, windows ? "openspec.cmd" : "openspec"), windows
    ? '@echo off\r\nif "%~1"=="archive" echo archive>>"%ARCHIVE_LOG%"\r\nset "PATH=%ORIGINAL_PATH%"\r\nopenspec %*\r\n'
    : '#!/bin/sh\nif [ "$1" = archive ]; then echo archive >> "$ARCHIVE_LOG"; fi\nPATH="$ORIGINAL_PATH" exec openspec "$@"\n', { mode: 0o700 });
  const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === "PATH")!;
  const options = { cwd: workspace.checkout, encoding: "utf8" as const, env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "",
    FIXTURE_CODEX_CMD: processor === "other" ? String.raw`D:\workspace\cmd.exe` : fx.state.systemCmd ?? "cmd.exe",
    ORIGINAL_PATH: process.env[pathKey], [pathKey]: bin + delimiter + process.env[pathKey], ARCHIVE_LOG: invocations } };
  const trace = join(root, "shell-invocation.json");
  const shell = (command: string) => transport === "POSIX" ? spawnSync("/bin/sh", ["-c", command], options)
    : runStagedCommand(command, options, trace);
  const invocation = async (): Promise<{ command: string; codexCommand: string; windowsUnits: number }> => JSON.parse(await readFile(trace, "utf8"));
  const assertUnmodified = async (command: string, checkEffects: () => Promise<void>) => {
    if (transport === "POSIX") return;
    const file = fx.state.payloadFiles.at(-1)!;
    if (!windows) {
      assert.equal((await lstat(dirname(file))).mode & 0o777, 0o700);
      assert.equal((await lstat(file)).mode & 0o777, 0o600);
      if (process.getuid?.() !== 0) {
        await chmod(file, 0);
        try {
          const denied = shell(command);
          assert.equal(denied.status, 1, denied.stderr);
          assert.match(denied.stdout + denied.stderr, /EACCES/);
          await checkEffects();
        } finally {
          await chmod(file, 0o600);
        }
      }
    }
    const bytes = await readFile(file);
    await rename(file, file + ".saved");
    try {
      const missing = shell(command);
      assert.equal(missing.status, 1);
      assert.match(missing.stdout + missing.stderr, /ENOENT/);
      await checkEffects();
      await writeFile(file, "process.exit(42)", { mode: 0o600 });
      const changed = shell(command);
      assert.equal(changed.status, 1, changed.stderr);
      assert.match(changed.stdout + changed.stderr, /payload digest mismatch/);
      await checkEffects();
    } finally {
      await rm(file, { force: true });
      await rename(file + ".saved", file);
    }
    assert.deepEqual(await readFile(file), bytes);
  };
  const lengths: number[] = [];
  const wrappedLengths: number[] = [];
  const exits: (number | null)[] = [];
  assert.ok(plan.updates.some(update => update.expected!.length > 32767));
  for (const update of plan.updates) {
    const command = await tool("sync_file", { path: update.path });
    lengths.push(command.length);
    await assertUnmodified(command, async () => {
      if (update.baseline === null) await assert.rejects(lstat(update.path), { code: "ENOENT" });
      else assert.equal(await readFile(update.path, "utf8"), update.baseline);
    });
    if (transport === "POSIX" && update.path === tracked) {
      for (const repo of new Set([changeRepository, planningRoot])) {
        await stageTasks(true, repo);
        const refusedGrant = await fx.tool("sync_file", { path: tracked });
        assert.equal(refusedGrant.isError, true);
        assert.match(refusedGrant.content[0].text, /planning-store index/);
        const refused = shell(command);
        assert.equal(refused.status, 1);
        assert.match(refused.stderr, /planning-store index/);
        assert.equal(await readFile(tracked, "utf8"), update.baseline);
        assert.equal(await readFile(plan.updates[0].path, "utf8"), plan.updates[0].expected);
        await stageTasks(false, repo);
      }
    }
    const result = shell(command);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    exits.push(result.status);
    if (transport === "portable staged") wrappedLengths.push((await invocation()).windowsUnits);
    assert.equal(await readFile(update.path, "utf8"), update.expected);
    assert.equal((await lstat(update.path)).mode & 0o7777, update.baselineMode ?? update.creationMode);
    assert.equal(await readFile(unrelated, "utf8"), original);
  }
  if (transport === "portable staged") {
    assert.deepEqual(lengths, [lengths[0], lengths[0]]);
    assert.deepEqual(wrappedLengths, [wrappedLengths[0], wrappedLengths[0]]);
    assert.equal((await snapshot(workspace)).implementation, verified.implementation);
    assert.match(await command("git", ["diff", "--name-only"], checkout), /openspec\/specs\/second\/spec.md/);
  }
  const done = { kind: "done", checks: [], findings: [], liveProcesses: [] };
  fx.state.acceptAssignments = true;
  await tool("result", done);
  fx.state.displayStatus = "idle";
  fx.start();
  await fx.waitForHost(() => fx.state.assignmentSends > 0 || fx.current().state === "paused");
  assert.equal(fx.current().phase, "archive", fx.current().blocker);
  await tool("begin", { roots });
  if (transport === "POSIX") {
    await stageTasks(true);
    const refused = await fx.tool("archive_ready", { attempt: fx.current().attemptId });
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /planning-store index/);
    assert.equal(fx.current().archiveStarted, undefined);
    await stageTasks(false);
  }
  const ready = await tool("archive_ready");
  const setupCommand = ready.slice(ready.indexOf("\n\n") + 2);
  const scratch = fx.runs.getAttempt(fx.current().attemptId)!.archiveGrant!.setup.scratch;
  if (processor === "other") t.after(() => rm(scratch, { recursive: true, force: true }));
  await assertUnmodified(setupCommand, () => assert.rejects(lstat(scratch), { code: "ENOENT" }));
  const setup = shell(setupCommand);
  assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  if (transport === "portable staged") wrappedLengths.push((await invocation()).windowsUnits);
  const launch = await tool("archive_claim");
  const work = fx.runs.getAttempt(fx.current().attemptId)!;
  const grant = work.archiveGrant!;
  if (transport !== "POSIX") {
    await fx.reload(async () => {
      await fx.state.payloadHost!.experimental_dispose();
      fx.state.payloadHost = await hostHarness();
    }, plugin);
    assert.equal(fx.runs.getAttempt(work.id)?.archiveGrant?.claim?.command, launch);
    assert.equal((await fx.tool("archive_claim", { attempt: work.id })).isError, true);
    await assertUnmodified(launch, async () => {
      assert.ok((await lstat(join(scratch, "permit.json"))).isFile());
      await assert.rejects(lstat(join(scratch, "started.json")), { code: "ENOENT" });
      assert.equal(await readFile(invocations, "utf8"), "");
    });
  }
  if (staleLaunch) {
    await stageTasks(true);
    const refused = shell(launch);
    assert.equal(refused.status, 1);
    assert.match(refused.stdout + refused.stderr, /planning-store index/);
    assert.equal(await readFile(invocations, "utf8"), "");
    assert.ok((await lstat(changeDir)).isDirectory());
    return;
  }
  const launchTime = new Date();
  const result = shell(launch);
  const exitTime = new Date();
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const executed = transport === "portable staged" ? await invocation() : undefined;
  if (executed) {
    assert.notEqual(executed.command, launch);
    wrappedLengths.push(executed.windowsUnits);
  }
  const replay = shell(launch);
  assert.equal(replay.status, 1, replay.stdout + replay.stderr);
  assert.match(replay.stdout, /pre_spawn_refused.*already been used/);
  assert.equal((await readFile(invocations, "utf8")).trim(), "archive");
  const events = archiveCommandEvents(executed?.codexCommand ?? launch, workspace.checkout, Date.now(), result.stdout,
    0, grant.claim!.at, grant);
  const dispatched = fx.state.assignmentSends;
  if (executed) {
    // The worker finished its command, then disconnected before either tool report.
    await fx.reload(() => {
      fx.state.archiveEvents = events;
      fx.state.displayStatus = "idle";
    }, plugin);
  } else {
    fx.state.archiveEvents = events;
    await tool("archive_settled");
    await tool("result", done);
    fx.state.displayStatus = "idle";
  }
  await fx.waitForHost(() => ["completed", "paused"].includes(fx.current().state) || fx.current().blocker?.includes("settle-process") === true);
  const recovered = fx.runs.getAttempt(work.id)!;
  if (executed) {
    const claim = recovered.archiveGrant!.claim!;
    assert.equal(claim.foregroundEndedAt, undefined);
    assert.equal(fx.state.assignmentSends, dispatched);
    assert.equal(fx.state.systemCmdLookups > 0, processor !== "bare");
    assert.equal((await readFile(invocations, "utf8")).trim(), "archive");
    if (processor === "other") {
      assert.match(fx.current().blocker ?? "", /settle-process/);
      assert.equal(claim.observation, undefined);
      assert.notEqual(recovered.processesSettled, true);
      assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0, 0);
      return;
    }
    assert.equal(claim.observation?.path, JSON.parse(result.stdout).archive.path, fx.current().blocker);
    assert.equal(claim.observation?.childSettled, true);
    assert.equal(recovered.processesSettled, true);
    assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length, 1);
  }
  assert.equal(fx.current().state, "completed", fx.current().blocker);
  assert.ok(JSON.parse(fx.runs.archiveClaimOwners(fx.run)).every((id: string | null) => id === null));
  assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length, 1);
  const destination = fx.current().archivePath!;
  assert.ok([launchTime, exitTime].some(time => archiveDestination(workspace, "peer", time, grant.zone) === destination));
  assert.equal(recovered.archiveGrant?.claim?.observation?.path, destination);
  await assert.rejects(lstat(workspace.changeDir), { code: "ENOENT" });
  assert.deepEqual(await readdir(dirname(destination)), [basename(destination)]);
  for (const file of fx.state.payloadFiles) await assert.rejects(lstat(dirname(file)), { code: "ENOENT" });
  const revision = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repository, encoding: "utf8" }).stdout.trim();
  t.diagnostic(JSON.stringify({ revision, os: process.platform + " " + release(), transport, node: process.version,
    syncLengths: lengths, setupLength: setupCommand.length, launchLength: launch.length, windowsCommandLineUnits: wrappedLengths,
    largestSyncUnits: Math.max(...plan.updates.map(update => update.expected!.length)),
    syncExits: exits, setupExit: setup.status, launchExit: result.status, replayExit: replay.status, archiveInvocations: 1, destination,
    ...(executed && { providerCmd: options.env.FIXTURE_CODEX_CMD, hostLookups: fx.state.systemCmdLookups, observedPath: recovered.archiveGrant?.claim?.observation?.path, processesSettled: recovered.processesSettled,
      additionalDispatches: fx.state.assignmentSends - dispatched }) }));
}
for (const transport of ["POSIX", "portable staged"] as const) {
  test(`packaged plugin issues executable worker closeout grants (${transport})`, {
    skip: transport === "POSIX" && process.platform === "win32",
  }, t => packagedCloseout(t, transport));
}

test("packaged Archive launcher refuses staged change drift after grant", { skip: process.platform === "win32" },
  t => packagedCloseout(t, "POSIX", "system", true));

test("packaged plugin recovers the portable staged bare cmd.exe fallback", t => packagedCloseout(t, "portable staged", "bare"));
test("packaged plugin refuses portable staged recovery for a different cmd.exe", t => packagedCloseout(t, "portable staged", "other"));

async function archiveClock(path: string, now: number, cliTime = now, extension = "") {
  await writeFile(path, `const now = require("node:path").basename(process.argv[1] || "") === "openspec" ? ${cliTime} : ${now};
global.Date = class extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
};\n${extension}`);
  return `--require=${JSON.stringify(path)}`;
}

function archiveCommandEvents(command: string, cwd: string, at: number, output: string, exitCode = 0, acceptedAt = at,
  { sequence, requestId } = { sequence: 2, requestId: "request" }) {
  const item = { id: "recorded-archive", type: "commandExecution", command, cwd, approvalStatus: null };
  return [
    { type: "turn/input/accepted", seq: sequence, createdAt: acceptedAt, data: { clientRequestId: requestId } },
    { type: "item/started", seq: sequence + 1, createdAt: at, data: { item: { ...item, status: "pending" } } },
    { type: "item/completed", seq: sequence + 2, createdAt: at, data: { item: { ...item, status: exitCode === 0 ? "completed" : "failed", exitCode, aggregatedOutput: output } } },
    { type: "turn/completed", seq: sequence + 3, createdAt: at, data: {} },
  ];
}

test("a separate-store author cannot carry unclaimed sibling edits into its next attempt", async (t) => {
  const { fx, workspace, sibling, peerDir, startPeer } = await sharedStoreAuthor(t);
  assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
  const peer = startPeer();
  fx.runs.save({ ...peer, state: "paused" });
  await writeFile(join(peerDir, "tasks.md"), "- [x] Independent work\n");
  await writeFile(sibling, "- [x] Unclaimed work\n");
  assert.equal((await snapshot(workspace)).full, fx.assigned().before.full);
  fx.state.displayStatus = "idle";
  fx.start();
  await fx.waitForHost(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /outside the assigned change and other runs' claimed paths/);
  assert.equal(fx.runs.attempts(fx.run.id).length, 1);
});

test("author scope permits active and completed independent work in the same store", async (t) => {
  for (const mode of ["active nested store", "completed external store", "late drift after peer release",
    "completed Git store", "late index drift after peer release"]) {
    await t.test(mode, async (caseTest) => {
      const gitStore = mode.includes("Git store") || mode.includes("index drift");
      const { fx, workspace, changes, peerDir, startPeer } = await sharedStoreAuthor(caseTest, mode.startsWith("active"), false, { gitStore });
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      const peer = startPeer();
      await writeFile(join(peerDir, "tasks.md"), "- [x] Independent work\n");
      if (!mode.startsWith("active")) {
        const archive = join(changes, "archive");
        await mkdir(archive);
        const archivePath = join(archive, "2026-11-25-peer");
        await rename(peerDir, archivePath);
        if (gitStore) await command("git", ["add", "--", archivePath], workspace.planningRoot);
        fx.runs.save({ ...peer, state: "completed", archivePath });
        fx.runs.release(peer.id, await planningArtifacts(peer.workspace, archivePath));
        if (mode.includes("index drift")) {
          await command("git", ["rm", "--cached", "-r", "--", archivePath], workspace.planningRoot);
        } else if (mode.startsWith("late")) {
          await writeFile(join(archivePath, "tasks.md"), "Edit after the claim was released\n");
        }
      } else {
        await command("git", ["add", "--", peerDir], workspace.checkout);
        fx.runs.save({ ...peer, state: "paused" });
      }
      await writeFile(join(workspace.changeDir, "design.md"), "Authorized revision\n");
      assert.equal((await fx.tool("result", { kind: "done", checks: ["revised"], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().phase === "review" || fx.current().state === "paused");
      if (mode.startsWith("late")) {
        assert.match(fx.current().blocker ?? "", /outside the assigned change/);
        assert.equal(fx.current().phase, "revise");
      } else {
        assert.equal(fx.current().phase, "review", fx.current().blocker);
        assert.equal(fx.assigned().state, "settled");
      }
    });
  }
});

test("only a verified peer Sync can establish a shared baseline after release", async (t) => {
  for (const mode of ["verified", "overlapping edit", "unexpected mid-Sync edit", "peer stopped mid-Sync"] as const) {
    await t.test(mode, async (caseTest) => {
      const { fx, workspace, peer, verified, plan, sync, archive } = await sharedStoreCloseout(caseTest);
      fx.runs.save({ ...peer, phase: "sync", state: "paused", verified, syncPlan: plan });
      fx.runs.claimCloseout(peer);
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      await writeFile(join(workspace.changeDir, "design.md"), "Authorized revision\n");
      sync(0);
      let stagePath: string | undefined;
      if (mode === "verified") {
        const update = plan.updates[1];
        const token = randomUUID();
        const active = fx.runs.get(peer.id)!;
        const attempt = assignment(active, verified);
        fx.runs.saveAttempt({ ...attempt, state: "acknowledged", syncStages: [{ path: update.path, token }] });
        fx.runs.save({ ...active, attemptId: attempt.id });
        await mkdir(dirname(update.path), { recursive: true });
        stagePath = join(dirname(update.path), syncStageName(token));
        await writeFile(stagePath, update.expected!.slice(0, 16));
      }
      if (mode === "unexpected mid-Sync edit") await writeFile(plan.updates[0].path, "Not part of the peer's Sync plan\n");
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      if (mode === "unexpected mid-Sync edit") {
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
        assert.equal(fx.runs.mainSpecsReceipt(fx.run), 0);
        return;
      }
      await fx.waitForHost(() => fx.current().blocker?.includes("Waiting for the peer's Sync") === true);
      assert.equal(fx.current().phase, "revise");
      assert.equal(fx.current().state, "running");
      if (mode === "peer stopped mid-Sync") {
        fx.controls.stop(peer.parentId, peer.id);
        await fx.waitForHost(() => fx.runs.get(peer.id)?.state === "stopped", peer.id);
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.equal(fx.runs.mainSpecsReceipt(fx.run), 0);
        assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
        return;
      }
      fx.controls.stop(fx.run.parentId, fx.run.id);
      await fx.waitForHost(() => fx.current().state === "stopped");
      if (stagePath) {
        await rm(stagePath);
        fx.runs.save({ ...fx.runs.get(peer.id)!, attemptId: undefined });
      }
      sync(1);
      fx.controls.resume(peer.parentId, peer.id);
      await fx.waitForHost(() => fx.runs.get(peer.id)?.phase === "archive" || fx.runs.get(peer.id)?.state === "paused", peer.id);
      const syncedPeer = fx.runs.get(peer.id)!;
      assert.equal(syncedPeer.phase, "archive", syncedPeer.blocker);
      const receipt = fx.runs.mainSpecsReceipt(fx.run);
      assert.ok(receipt > 0);
      assert.equal(fx.runs.peerMainSpecs(fx.run, 0, receipt)[0].after.mainSpecs, syncedPeer.synced?.mainSpecs);
      fx.runs.save({ ...syncedPeer, state: "paused" });
      const archivePath = await archive();
      assert.equal(await findArchive(peer.workspace, "peer", Date.now() - 86_400_000, verified.artifacts, plan.destination), archivePath);
      fx.runs.save({ ...syncedPeer, state: "completed", archivePath });
      fx.runs.release(peer.id, await planningArtifacts(peer.workspace, archivePath));
      if (mode === "overlapping edit") await writeFile(plan.updates[0].path, "An edit made after verified Sync\n");
      await fx.reload();
      fx.controls.resume(fx.run.parentId, fx.run.id);
      await fx.waitForHost(() => fx.current().phase === "review" || fx.current().state === "paused");
      if (mode === "verified") {
        assert.equal(fx.current().phase, "review", fx.current().blocker);
        assert.equal(fx.assigned().state, "settled");
      } else {
        assert.equal(fx.current().phase, "revise");
        assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
      }
    });
  }
});

test("shared-store admission never dispatches or clears a writer on a partial peer Sync", async (t) => {
  for (const mode of ["new intent", "persisted intent", "issued before Sync", "issued on partial Sync", "previously cleared", "failed peer"] as const) {
    await t.test(mode, async (caseTest) => {
      const { fx, workspace, peer, peerDir, verified, plan, sync } = await sharedStoreCloseout(caseTest);
      fx.runs.save({ ...peer, phase: "sync", state: "paused", verified, syncPlan: plan });
      fx.runs.claimCloseout(peer);
      sync(0);
      const partial = await snapshot(workspace, undefined, undefined, [peerDir]);
      assert.ok(partial.authorScope);
      const before = { ...partial, authorScope: { ...partial.authorScope, mainSpecsReceipt: 0 } };
      if (mode === "new intent" || mode === "failed peer") {
        fx.runs.save({ ...fx.current(), attemptId: undefined });
      } else if (mode === "persisted intent") {
        fx.runs.saveAttempt({ ...fx.assigned(), before, state: "intent", requestId: undefined });
      } else {
        if (mode !== "issued before Sync") fx.runs.saveAttempt({ ...fx.assigned(), before });
        if (mode === "previously cleared") {
          fx.runs.saveAttempt({ ...fx.assigned(), clearedRequest: "request" });
        }
        const entry = await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] });
        assert.equal(entry.isError, true);
        assert.match(entry.content[0].text, /Waiting for the peer's Sync/);
        if (mode === "previously cleared") {
          assert.equal((await fx.tool("result", { kind: "done", checks: ["Reviewed the partial baseline"],
            findings: [], liveProcesses: [] })).isError, false);
        } else assert.equal(fx.assigned().clearedRequest, undefined);
      }
      fx.state.displayStatus = "idle";
      fx.state.acceptAssignments = true;
      fx.start();
      await fx.waitForHost(() => fx.current().blocker?.includes("Waiting for the peer's Sync") === true &&
        (mode !== "persisted intent" || !fx.current().attemptId));
      assert.equal(fx.current().phase, "revise");
      assert.equal(fx.state.assignmentSends, 0);
      await fx.reload();
      if (mode === "failed peer") {
        fx.controls.stop(peer.parentId, peer.id);
        await fx.waitForHost(() => fx.runs.get(peer.id)?.state === "stopped", peer.id);
        fx.runs.save({ ...fx.current(), blocker: undefined });
        await fx.reload();
        await fx.waitForHost(() => !!fx.current().blocker || !!fx.current().attemptId);
        assert.match(fx.current().blocker ?? "", /Waiting for the peer's Sync/);
        assert.equal(fx.state.assignmentSends, 0);
        assert.equal(fx.current().attemptId, undefined);
        await fx.reload(() => rm(plan.updates[0].path));
        await fx.waitForHost(() => fx.state.assignmentSends === 1, peer.id);
        assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.before.mainSpecs, verified.mainSpecs);
        return;
      }
      if (mode === "previously cleared") fx.state.background = true;
      sync(1);
      fx.controls.resume(peer.parentId, peer.id);
      if (mode === "previously cleared") {
        await fx.waitForHost(() => !!fx.runs.get(peer.id)?.synced, peer.id);
        assert.equal(fx.current().attemptId, fx.attempt.id);
        assert.equal(fx.state.assignmentSends, 0);
        fx.state.background = false;
      }
      await fx.waitForHost(() => fx.state.assignmentSends === 1);
      const fresh = fx.runs.getAttempt(fx.current().attemptId);
      assert.notEqual(fresh?.id, fx.attempt.id);
      assert.equal(fresh?.before.mainSpecs, fx.runs.get(peer.id)?.synced?.mainSpecs);
      assert.notEqual(fresh?.before.mainSpecs, partial.mainSpecs);
      assert.equal(fx.current().phase, "revise");
      assert.equal((await fx.tool("begin", { attempt: fresh?.id, roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
    });
  }
});

test("Sync uncertainty follows possible writes and a proved rollback stays cleared after reload", async (t) => {
  for (const mode of ["never dispatched", "restored during Stop", "restored after Stop", "verified Sync"] as const) {
    await t.test(mode, async (caseTest) => {
      const { workspace, peer, verified, plan } = await sharedStoreCloseout(caseTest, mode === "restored after Stop");
      const fx = fixture(caseTest, "sync", true, peer.workspace, verified, "peer");
      const { run } = fx;
      fx.state.realCloseout = true;
      fx.state.onSnapshot = async ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
      fx.runs.save({ ...fx.current(), verified, syncPlan: plan, pendingSync: plan.updates.map(({ path }) => path) });
      fx.runs.claimCloseout(run);
      const sync = async (position: number) => {
        const { path } = plan.updates[position];
        const response = await fx.tool("sync_file", { path });
        assert.equal(response.isError, false, response.content[0].text);
        assert.ok(fx.runs.syncWrite(run.id));
        const result = spawnSync("sh", ["-c", response.content[0].text], { cwd: peer.workspace.checkout, encoding: "utf8" });
        assert.equal(result.status, 0, result.stderr);
      };
      assert.equal(fx.runs.syncWrite(run.id), null);
      if (mode === "never dispatched") {
        fx.runs.saveAttempt({ ...fx.assigned(), state: "intent", requestId: undefined });
      } else {
        assert.equal((await fx.tool("begin", { roots: [peer.workspace.checkout, peer.workspace.planningRoot] })).isError, false);
        assert.equal(fx.runs.syncWrite(run.id), null);
        await sync(0);
      }
      if (mode === "verified Sync") {
        await sync(1);
        assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
        fx.state.displayStatus = "idle";
        fx.start();
        await fx.waitForHost(() => fx.current().phase === "archive" || fx.current().state === "paused");
        assert.equal(fx.current().phase, "archive", fx.current().blocker);
        assert.equal(fx.runs.syncWrite(run.id), null);
        assert.ok(fx.runs.mainSpecsReceipt(run) > 0);
        return;
      }
      if (mode === "restored during Stop") fx.state.background = true;
      if (mode === "restored after Stop") await command("git", ["add", "--", plan.updates[0].path], workspace.planningRoot);
      fx.controls.stop(run.parentId, run.id);
      fx.start();
      if (mode === "restored during Stop") {
        await fx.waitForHost(() => fx.current().blocker?.includes("write-capable commands") === true);
        await rm(plan.updates[0].path);
        assert.ok(fx.runs.syncWrite(run.id));
        fx.state.background = false;
      }
      await fx.waitForHost(() => fx.current().state === "stopped");
      const observer = fx.runs.start({ ...run, parentId: "observer", workspace }, { change: "fixture", brief: "Independent change" });
      fx.runs.save({ ...observer, phase: "revise" });
      if (mode === "restored after Stop") {
        await fx.waitForHost(() => fx.runs.get(observer.id)?.blocker?.includes("Waiting for the peer's Sync") === true, observer.id);
        assert.ok(fx.runs.syncWrite(run.id));
        await fx.reload(async () => {
          await rm(plan.updates[0].path);
          fx.runs.save({ ...fx.runs.get(observer.id)!, blocker: undefined });
        });
        await fx.waitForHost(() => !!fx.runs.get(observer.id)?.blocker || !!fx.runs.get(observer.id)?.attemptId, observer.id);
        assert.match(fx.runs.get(observer.id)?.blocker ?? "", /Waiting for the peer's Sync/);
        assert.ok(fx.runs.syncWrite(run.id), "restoring file bytes does not prove the Git index was restored");
        await fx.reload(async () => {
          await command("git", ["rm", "--cached", "-f", "--", plan.updates[0].path], workspace.planningRoot);
        });
      }
      await fx.waitForHost(() => !!fx.runs.get(observer.id)?.attemptId, observer.id);
      assert.equal(fx.runs.syncWrite(run.id), null);
      assert.equal(fx.runs.mainSpecsReceipt(run) > 0, mode !== "never dispatched");
      const first = fx.runs.get(observer.id)!.attemptId;
      fx.controls.stop(observer.parentId, observer.id);
      await fx.waitForHost(() => fx.runs.get(observer.id)?.state === "stopped", observer.id);
      const unrelated = join(workspace.planningRoot, "openspec", "specs", "other", "spec.md");
      await mkdir(dirname(unrelated), { recursive: true });
      await writeFile(unrelated, "An independent main-spec edit after the rollback.\n");
      await fx.reload();
      fx.controls.resume(observer.parentId, observer.id);
      await fx.waitForHost(() => !!fx.runs.get(observer.id)?.attemptId && fx.runs.get(observer.id)?.attemptId !== first, observer.id);
      assert.equal(fx.runs.syncWrite(run.id), null);
      assert.equal(fx.runs.unsettledPeerSyncs(observer).length, 0);
    });
  }
});

test("a resumed saved Sync waits for an overlapping peer to verify or restore its writes", async (t) => {
  for (const resolution of ["verified", "restored"] as const) {
    await t.test(resolution, async (caseTest) => {
      const { workspace, peer, verified, plan } = await sharedStoreCloseout(caseTest);
      await cp(peer.workspace.changeDir, workspace.changeDir, { recursive: true });
      const original = await snapshot(workspace);
      const firstPlan = await prepareSync(workspace, "fixture", original);
      assert.ok(firstPlan);
      const fx = fixture(caseTest, "sync", true, peer.workspace, verified, "peer");
      const { run } = fx;
      const writer = fx.runs.start({ ...run, parentId: "other-parent", workspace }, { change: "fixture", brief: "Overlapping Sync" });
      fx.runs.claimCloseout(run);
      fx.runs.save({ ...writer, phase: "sync", state: "stopped", verified: original, syncPlan: firstPlan });
      fx.runs.recordSyncWrite(writer.id, original);
      fx.runs.release(writer.id);
      const write = (position: number) => {
        const { path } = firstPlan.updates[position];
        const command = spawnSync(process.execPath, [], { input: syncFileProgram(workspace, "fixture", path, original, firstPlan, randomUUID()), encoding: "utf8" });
        assert.equal(command.status, 0, command.stderr);
      };
      write(0);
      const receipt = fx.runs.syncWrite(writer.id);
      const before = { ...verified, mainSpecsReceipt: 0 };
      fx.runs.save({ ...fx.current(), verified: before, state: "paused", attemptId: undefined, syncPlan: plan });
      fx.state.realCloseout = true;
      fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
      fx.state.displayStatus = "idle";
      fx.state.acceptAssignments = true;
      fx.controls.resume(run.parentId, run.id);
      fx.start();
      await fx.waitForHost(() => fx.current().blocker?.includes("Waiting for the peer's Sync") === true, writer.id);
      assert.throws(() => fx.runs.claimCloseout(fx.current()), /Waiting for the peer's Sync/);
      assert.equal(fx.runs.peerCloseout(writer), null);
      assert.equal(fx.state.assignmentSends, 0);
      assert.equal(fx.current().attemptId, undefined);
      assert.equal(JSON.stringify(fx.current().syncPlan), JSON.stringify(plan));
      await fx.reload();
      assert.deepEqual(fx.runs.syncWrite(writer.id), receipt);
      assert.equal(fx.current().attemptId, undefined);
      if (resolution === "verified") {
        write(1);
        fx.controls.resume(writer.parentId, writer.id);
        await fx.waitForHost(() => !!fx.runs.get(writer.id)?.synced, writer.id);
        assert.equal(fx.runs.get(writer.id)?.phase, "archive");
        assert.equal(fx.runs.syncWrite(writer.id), null);
        assert.equal(fx.current().attemptId, undefined);
        fx.controls.stop(writer.parentId, writer.id);
        await fx.waitForHost(() => fx.runs.get(writer.id)?.state === "stopped", writer.id);
        await fx.waitForHost(() => fx.current().phase === "verify" && !!fx.current().attemptId, writer.id);
        assert.equal(fx.current().syncPlan, undefined);
        assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.before.mainSpecs, fx.runs.get(writer.id)?.synced?.mainSpecs);
      } else {
        await rm(firstPlan.updates[0].path);
        await fx.waitForHost(() => fx.state.assignmentSends === 1, writer.id);
        assert.equal(fx.runs.syncWrite(writer.id), null);
        const attempt = fx.current().attemptId;
        const request = { attempt, roots: [peer.workspace.checkout, workspace.planningRoot] };
        const entry = await fx.tool("begin", request);
        assert.equal(entry.isError, false, entry.content[0].text);
        const response = await fx.tool("sync_file", { ...request, path: plan.updates[0].path });
        assert.equal(response.isError, false, response.content[0].text);
        const command = spawnSync("sh", ["-c", response.content[0].text], { cwd: peer.workspace.checkout, encoding: "utf8" });
        assert.equal(command.status, 0, command.stderr);
        assert.ok(fx.runs.syncWrite(run.id));
      }
    });
  }
});

test("previous Sync and Archive clearance cannot issue commands while a peer has unresolved writes", async (t) => {
  for (const phase of ["sync", "archive"] as const) {
    const fx = fixture(t, phase);
    const { run } = fx;
    const workspace = { ...run.workspace, checkout: "/other", changeDir: "/work/openspec/changes/other" };
    const peer = fx.runs.start({ ...run, parentId: "other-parent", workspace }, { change: "other", brief: "Other change" });
    fx.runs.save({ ...peer, phase: "sync", state: "stopped" });
    fx.runs.release(peer.id);
    const path = "/work/openspec/specs/fixture/spec.md";
    const syncPlan: SyncPlan = { destination: "/archive/fixture", baselineDigest: base.mainSpecs, planDigest: base.plan,
      inventory: "specs", omitted: false, specRulesChecked: true, updates: [{ path, delta: "/delta", baseline: null, expected: "new", creationMode: 0o644 }] };
    fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan, pendingSync: [path] });
    fx.state.syncPending = phase === "sync" ? [path] : [];
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);

    // Model a hold recovered on upgrade after a different writer already had clearance.
    fx.runs.recordSyncWrite(peer.id, { mainSpecs: "unrestored", mainSpecsIndex: base.mainSpecsIndex });
    const begin = await fx.tool("begin", { roots: ["/work"] });
    assert.equal(begin.isError, true);
    assert.match(begin.content[0].text, /Waiting for the peer's Sync/);
    const command = phase === "sync" ? "sync_file" : "archive_ready";
    const blocked = await fx.tool(command, { path });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /Waiting for the peer's Sync/);
    assert.equal(fx.runs.syncWrite(run.id), null);
    assert.equal(fx.current().archiveStarted, undefined);
    assert.equal(fx.assigned().syncStages, undefined);
    assert.equal(fx.admit([{ id: "retry", originPluginId: null, content: [], payload: { kind: "retry" }, senderThreadId: null }]).action, "wait");

    fx.runs.clearSyncWrite(peer.id);
    let turnReads = 0;
    fx.state.onTurnEvidence = async () => {
      if (++turnReads === 2) fx.runs.recordSyncWrite(peer.id, { mainSpecs: base.mainSpecs, mainSpecsIndex: base.mainSpecsIndex });
    };
    const raced = await fx.tool(command, { path });
    assert.equal(raced.isError, true);
    assert.match(raced.content[0].text, /Waiting for the peer's Sync/);
    assert.ok(fx.runs.syncWrite(peer.id));
    assert.equal(fx.runs.syncWrite(run.id), null);
    assert.equal(fx.current().archiveStarted, undefined);
    assert.equal(fx.assigned().syncStages, undefined);
  }
});

test("an upgraded queued Sync releases its unused closeout claim while peer writes settle", async (t) => {
  const fx = fixture(t, "sync");
  const { run, attempt } = fx;
  const workspace = { ...run.workspace, checkout: "/other", changeDir: "/work/openspec/changes/other" };
  const peer = fx.runs.start({ ...run, parentId: "other-parent", workspace }, { change: "other", brief: "Other change" });
  fx.runs.claimCloseout(run);
  fx.runs.recordSyncWrite(peer.id, { mainSpecs: "unrestored", mainSpecsIndex: base.mainSpecsIndex });
  const row = { id: "queued-sync", originPluginId: "openspec-loop", content: [{ type: "text", text: attempt.input }],
    payload: { kind: "inline" }, senderThreadId: null };
  fx.state.queue.push(row);
  fx.runs.saveAttempt({ ...fx.assigned(), requestId: undefined, queuedId: row.id });
  fx.state.displayStatus = "idle";
  assert.equal(fx.admit([row]).action, "wait");
  fx.start();
  await until(() => fx.current().blocker?.includes("Waiting for the peer's Sync") === true);
  assert.equal(fx.current().attemptId, attempt.id);
  assert.equal(fx.runs.peerCloseout(peer), null);
  assert.deepEqual(fx.state.queue, [row]);
  assert.doesNotThrow(() => fx.runs.claimCloseout(peer));
});

test("BB rechecks queued Apply and Sync after a peer rollback, including across reload", async (t) => {
  for (const phase of ["apply", "sync"] as const) {
    await t.test(phase, async (caseTest) => {
      const { workspace, peer, verified, plan } = await sharedStoreCloseout(caseTest);
      const before = await snapshot(workspace);
      const fx = fixture(caseTest, phase, true, workspace, before);
      const writer = fx.runs.start(peer, peer.request);
      fx.runs.save({ ...writer, phase: "sync", state: "paused", verified, syncPlan: plan });
      fx.runs.recordSyncWrite(writer.id, verified);
      const { path } = plan.updates[0];
      const wrote = spawnSync(process.execPath, [], { input: syncFileProgram(peer.workspace, "peer", path, verified, plan, randomUUID()), encoding: "utf8" });
      assert.equal(wrote.status, 0, wrote.stderr);
      const row: QueueRow = { id: "held-assignment", originPluginId: "openspec-loop", content: [{ type: "text", text: fx.attempt.input }],
        payload: { kind: "inline" }, senderThreadId: null };
      assert.deepEqual(fx.admit([row]), { action: "wait", reason: peerSyncWait });
      row.waitingOn = phase === "apply" ? { kind: "plugin", pluginId: "another-plugin", reason: `Other condition (also waiting on openspec-loop: ${peerSyncWait})` } :
        { kind: "plugin", pluginId: "openspec-loop", reason: peerSyncWait };
      fx.state.queue = [row];
      fx.state.displayStatus = "idle";
      fx.state.workerHistory = [];
      fx.runs.saveAttempt({ ...fx.assigned(), requestId: undefined, queuedId: row.id });
      let snapshots = 0;
      let polls = 0;
      fx.state.onSnapshot = ({ workspace, authorScope }) => {
        snapshots++;
        return snapshot(workspace, undefined, undefined, authorScope);
      };
      fx.state.onQueueList = async () => { polls++; };
      fx.state.onRecheck = () => {
        // BB may skip the first scheduled pass while the requeue is still paced.
        if (fx.state.rechecks === 1) return;
        assert.equal(fx.admit([row]).action, "proceed");
        fx.state.queue = [];
        fx.state.workerHistory = undefined;
        fx.state.displayStatus = "active";
      };
      fx.start();
      await fx.waitForHost(() => polls >= 3, writer.id);
      assert.equal(fx.current().blocker, peerSyncWait);
      assert.equal(snapshots, 0, "an active peer hold does not recapture the checkout");
      assert.equal(fx.state.rechecks, 0);
      await fx.reload(async () => {
        fx.runs.save({ ...fx.runs.get(writer.id)!, state: "stopped" });
        fx.runs.release(writer.id);
        await rm(path);
      });
      await fx.waitForHost(() => fx.state.queue.length === 0, writer.id);
      assert.equal(fx.runs.syncWrite(writer.id), null);
      assert.equal(fx.state.rechecks, 2);
      assert.equal(fx.state.assignmentSends, 0);
      assert.equal(fx.current().attemptId, fx.attempt.id);
      assert.equal(fx.current().blocker, undefined);
    });
  }
});

test("two migrated Sync holds recover their own indexed baseline after reload", async (t) => {
  const { workspace, peer, verified, plan } = await sharedStoreCloseout(t, true);
  await cp(peer.workspace.changeDir, workspace.changeDir, { recursive: true });
  const otherVerified = await snapshot(workspace);
  const otherPlan = await prepareSync(workspace, "fixture", otherVerified);
  assert.ok(otherPlan);
  const fx = fixture(t, "sync", true, peer.workspace, verified, "peer");
  const { run } = fx;
  const other = fx.runs.start({ ...run, parentId: "independent-parent", workspace }, { change: "fixture", brief: "Independent work" });
  fx.runs.save({ ...fx.current(), verified, syncPlan: plan, state: "stopped" });
  fx.runs.saveAttempt({ ...fx.assigned(), clearedRequest: "request" });
  const stopped = { ...other, phase: "sync" as const, state: "stopped" as const, verified: otherVerified, syncPlan: otherPlan };
  fx.runs.save(stopped);
  fx.runs.saveAttempt({ ...assignment(stopped, otherVerified), state: "settled", clearedRequest: "old-request" });
  fx.runs.bindWorker(other.id, "implementer", "other-worker");
  fx.runs.release(run.id);
  fx.runs.release(other.id);
  fx.state.displayStatus = "idle";
  fx.state.acceptAssignments = true;
  fx.state.realCloseout = true;
  fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
  fx.state.onPreflight = ({ change }) => change === "fixture" ? workspace : peer.workspace;
  const { path } = plan.updates[0];
  const wrote = spawnSync(process.execPath, [], { input: syncFileProgram(peer.workspace, "peer", path, verified, plan, randomUUID()), encoding: "utf8" });
  assert.equal(wrote.status, 0, wrote.stderr);
  await command("git", ["add", "--", path], workspace.planningRoot);
  // Reopen with the old schema so both receipts are created by the migration.
  fx.runs.db.exec("DROP INDEX runs_with_sync_write_by_store; ALTER TABLE runs DROP COLUMN sync_write");
  await fx.reload();
  const holds = [run.id, other.id].map((id) => fx.runs.syncWrite(id));
  assert.ok(holds.every(Boolean));
  fx.controls.resume(run.parentId, run.id);
  fx.controls.resume(other.parentId, other.id);
  const bothWaiting = () => [run.id, other.id].every((id) => fx.runs.get(id)?.blocker === peerSyncWait);
  await fx.waitForHost(bothWaiting, other.id);
  await fx.reload(async () => {
    await rm(path);
    for (const id of [run.id, other.id]) fx.runs.save({ ...fx.runs.get(id)!, blocker: undefined });
  });
  await fx.waitForHost(bothWaiting, other.id);
  assert.deepEqual([run.id, other.id].map((id) => fx.runs.syncWrite(id)), holds, "the staged change still differs");
  assert.equal(fx.state.assignmentSends, 0);
  assert.equal(fx.current().attemptId, fx.attempt.id);
  assert.equal(fx.runs.get(other.id)?.attemptId, undefined);
  await fx.reload(() => command("git", ["rm", "--cached", "-f", "--", path], workspace.planningRoot).then(() => undefined));
  await fx.waitForHost(() => [run.id, other.id].every((id) => fx.runs.syncWrite(id) === null), other.id);
  assert.equal(fx.runs.mainSpecsReceipt(run), 2);
  await fx.waitForHost(() => fx.state.assignmentSends === 1, other.id);
  assert.ok(fx.runs.peerCloseout(run) || fx.runs.peerCloseout(other));
  await fx.reload();
  assert.equal(fx.runs.syncWrite(run.id), null);
  assert.equal(fx.runs.syncWrite(other.id), null);
});

test("a retained Sync waits for an ordinary Archive claim and continues without another Resume", async (t) => {
  const fx = fixture(t, "sync");
  const { run } = fx;
  const path = "/work/openspec/specs/fixture/spec.md";
  const syncPlan: SyncPlan = { destination: "/archive/fixture", baselineDigest: base.mainSpecs, planDigest: base.plan,
    inventory: "specs", omitted: false, specRulesChecked: true, updates: [{ path, delta: "/delta", baseline: null, expected: "new", creationMode: 0o644 }] };
  fx.runs.save({ ...fx.current(), state: "stopped", verified: base, syncPlan });
  fx.runs.release(run.id);
  fx.state.displayStatus = "idle";
  fx.state.syncPending = [path];
  fx.state.acceptAssignments = true;
  const peer = fx.runs.start({ ...run, parentId: "other-parent", workspace: { ...run.workspace, checkout: "/other",
    changeDir: "/work/openspec/changes/other" } }, { change: "other", brief: "Other change" });
  fx.runs.save({ ...peer, phase: "archive", state: "paused" });
  fx.runs.claimCloseout(peer);
  fx.controls.resume(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().blocker?.includes("to finish closeout in the shared planning root.") === true);
  assert.equal(fx.current().state, "running");
  assert.equal(fx.current().attemptId, fx.attempt.id);
  await fx.reload();
  assert.equal(fx.current().state, "running");
  fx.runs.releaseCloseout(peer);
  await until(() => fx.state.assignmentSends === 1);
  assert.equal(fx.assigned().state, "settled");
  assert.notEqual(fx.current().attemptId, fx.attempt.id);
  assert.equal(fx.current().state, "running");
  assert.equal(fx.current().blocker, undefined);
});

async function mixedLayoutIndexStore(t: TestContext, localObserver: boolean) {
  const scope = await sharedStoreAuthor(t, false, false, { local: localObserver, gitStore: !localObserver });
  const { fx, workspace, peerDir, startPeer } = scope;
  const peer = localObserver ? startPeer() : fx.runs.start({
    ...fx.run, parentId: "independent-parent",
    workspace: { checkout: workspace.planningRoot, planningRoot: workspace.planningRoot, changeDir: peerDir },
  }, { change: "peer", brief: "Independent work" });
  if (localObserver) {
    await mkdir(peer.workspace.checkout);
    await command("git", ["init", "-q"], peer.workspace.checkout);
  }
  const specs = join(workspace.planningRoot, "openspec", "specs");
  const path = join(specs, "main.md");
  const contents = "Original shared main spec\n";
  await mkdir(specs, { recursive: true });
  await writeFile(path, contents);
  const stage = () => command("git", ["add", "--", path], workspace.planningRoot);
  await stage();
  const before = await snapshot(workspace, undefined, undefined, [peerDir]);
  const peerBefore = await snapshot(peer.workspace);
  assert.ok(before.authorScope);
  assert.equal(before.mainSpecsIndex, peerBefore.mainSpecsIndex);
  return { fx, workspace, peer, path, contents, stage, before, peerBefore };
}

test("mixed-layout Git rollback revalidates stopped Sync claims after reload", async (t) => {
  for (const localObserver of [false, true]) {
    await t.test(localObserver ? "registered writer, local observer" : "local writer, registered observer", async (caseTest) => {
      const { fx, peer, path, contents, stage, before, peerBefore } = await mixedLayoutIndexStore(caseTest, localObserver);
      const legacy = { ...peerBefore, version: evidenceVersion - 1,
        mainSpecsIndex: localObserver ? peerBefore.legacyMainSpecsIndex : peerBefore.mainSpecsIndex };
      assert.ok(legacy.mainSpecsIndex);
      fx.runs.save({ ...peer, phase: "sync", state: "stopped", verified: legacy });
      fx.runs.recordSyncWrite(peer.id, legacy);
      fx.runs.release(peer.id);
      fx.runs.save({ ...fx.current(), attemptId: undefined });
      await writeFile(path, "Partially changed main spec\n");
      await stage();
      fx.state.acceptAssignments = true;
      fx.start();
      await fx.waitForHost(() => fx.current().blocker === peerSyncWait, peer.id);
      const held = fx.runs.syncWrite(peer.id);
      assert.ok(held);
      await fx.reload(async () => {
        await writeFile(path, contents);
        fx.runs.save({ ...fx.current(), blocker: undefined });
      });
      await fx.waitForHost(() => !!fx.current().blocker || !!fx.current().attemptId, peer.id);
      assert.equal(fx.current().blocker, peerSyncWait, "Restoring files alone must leave the changed index fenced.");
      assert.deepEqual(fx.runs.syncWrite(peer.id), held);
      await fx.reload(async () => { await stage(); });
      await fx.waitForHost(() => fx.state.assignmentSends === 1 || fx.current().state === "paused", peer.id);
      assert.equal(fx.state.assignmentSends, 1, fx.current().blocker);
      assert.equal(fx.runs.syncWrite(peer.id), null);
      const canonical = { mainSpecs: before.mainSpecs, mainSpecsIndex: before.mainSpecsIndex };
      await fx.reload();
      assert.deepEqual(fx.runs.latestMainSpecs(fx.run), { id: 1, before: canonical, after: canonical });
    });
  }
});

test("mixed-layout peer receipts preserve verification across reload only for the recorded Git index", async (t) => {
  for (const mode of ["registered writer", "local writer", "later staging"] as const) {
    await t.test(mode, async (caseTest) => {
      const localObserver = mode !== "local writer";
      const { fx, workspace, peer, path, stage, before, peerBefore } = await mixedLayoutIndexStore(caseTest, localObserver);
      const baseline = { ...before, authorScope: { ...before.authorScope!, mainSpecsReceipt: 0 } };
      fx.runs.saveAttempt({ ...fx.assigned(), before: baseline });
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      await writeFile(path, "Verified peer change in the shared main spec\n");
      const peerAfter = await snapshot(peer.workspace);
      const index = localObserver ? peerBefore.legacyMainSpecsIndex : peerBefore.mainSpecsIndex;
      assert.ok(index);
      const legacy = { ...peerBefore, version: evidenceVersion - 1, mainSpecsIndex: index };
      fx.runs.recordMainSpecs({ ...peer, verified: legacy }, { ...peerAfter, mainSpecsIndex: index });
      fx.runs.save({ ...peer, state: "stopped" });
      fx.runs.release(peer.id, await planningArtifacts(peer.workspace));
      if (mode === "later staging") await stage();
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      await fx.reload();
      await fx.waitForHost(() => fx.current().phase === "review" || fx.current().state === "paused", peer.id);
      if (mode === "later staging") {
        assert.equal(fx.current().phase, "revise");
        assert.match(fx.current().blocker ?? "", /outside the assigned planning artifacts/);
      } else {
        assert.equal(fx.current().phase, "review", fx.current().blocker);
        assert.equal(fx.assigned().state, "settled");
      }
    });
  }
});

test("a stopped legacy Sync requires owner evidence for the exact claim and restored file baseline", async (t) => {
  const { workspace, peer, verified, plan } = await sharedStoreCloseout(t, true);
  const fx = fixture(t, "sync", true, peer.workspace, verified, "peer");
  const { run } = fx;
  const { path } = plan.updates[0];
  const legacy = { ...verified, version: evidenceVersion - 1, mainSpecsIndex: undefined };
  const syncedFile = spawnSync(process.execPath, [], { input: syncFileProgram(peer.workspace, "peer", path, verified, plan, randomUUID()), encoding: "utf8" });
  assert.equal(syncedFile.status, 0, syncedFile.stderr);
  fx.state.realCloseout = true;
  fx.state.onSnapshot = ({ workspace, authorScope }) => snapshot(workspace, undefined, undefined, authorScope);
  fx.runs.saveAttempt({ ...fx.assigned(), clearedRequest: "request" });
  fx.runs.save({ ...fx.current(), verified: legacy, syncPlan: plan });
  fx.runs.claimCloseout(run);
  fx.runs.recordSyncWrite(run.id, legacy);
  const write = fx.runs.syncWrite(run.id)!;
  const observer = fx.runs.start({ ...run, parentId: "observer", workspace }, { change: "fixture", brief: "Independent work" });
  fx.runs.save({ ...observer, phase: "revise" });
  const evidence = "Compared the staged main specs with the pre-Sync Git index. The original entries have been restored.";
  const settle = (parent = run.parentId, id = write.id) => fx.controls.settleSync(parent, run.id, id, evidence);
  await assert.rejects(settle(), /Stop the run/);
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  await fx.waitForHost(() => fx.current().state === "stopped" && fx.runs.get(observer.id)?.blocker?.includes("Waiting for the peer's Sync") === true, observer.id);
  await fx.reload();
  await assert.rejects(settle(observer.parentId), /does not belong/);
  await assert.rejects(settle(run.parentId, "stale-claim"), /stale/);
  await assert.rejects(settle(), /live main-spec files do not match/);
  await rm(path);
  fx.state.background = true;
  await assert.rejects(settle(), /active or queued BB activity/);
  fx.state.background = false;
  const stagedBlob = (await command("git", ["hash-object", "-w", join(peer.workspace.changeDir, "tasks.md")], workspace.planningRoot)).trim();
  fx.state.onQueueList = async () => {
    await command("git", ["update-index", "--add", "--cacheinfo", `100644,${stagedBlob},${path.slice(workspace.planningRoot.length + 1)}`], workspace.planningRoot);
  };
  await assert.rejects(settle(), /index changed/);
  fx.state.onQueueList = undefined;
  const stoppedGeneration = fx.current().generation;
  assert.deepEqual(fx.runs.syncWrite(run.id), write);
  assert.equal(JSON.stringify(fx.current().syncPlan), JSON.stringify(plan));
  assert.equal(fx.runs.mainSpecsReceipt(run), 0);
  assert.equal(fx.runs.get(observer.id)?.attemptId, undefined);

  await command("git", ["rm", "--cached", "-f", "--", path], workspace.planningRoot);
  await command("git", ["diff", "--cached", "--exit-code", "--", "openspec/specs"], workspace.planningRoot);
  const currentIndex = (await snapshot(peer.workspace)).mainSpecsIndex;
  assert.equal(currentIndex, verified.mainSpecsIndex);
  assert.deepEqual(await settle(), { id: run.id, writeId: write.id, state: "stopped", mainSpecsIndex: currentIndex });
  await fx.reload();
  assert.equal(fx.runs.syncWrite(run.id), null);
  assert.deepEqual(fx.runs.latestMainSpecs(run), { id: 1, before: { mainSpecs: verified.mainSpecs, mainSpecsIndex: currentIndex },
    after: { mainSpecs: verified.mainSpecs, mainSpecsIndex: currentIndex }, write, stoppedGeneration, ownerEvidence: evidence });
  await assert.rejects(settle(), /stale/);
  await fx.waitForHost(() => !!fx.runs.get(observer.id)?.attemptId, observer.id);
  fx.controls.resume(run.parentId, run.id);
  await fx.waitForHost(() => fx.current().phase === "verify", observer.id);
  assert.equal(fx.current().syncPlan, undefined);
  assert.equal(fx.runs.syncWrite(run.id), null);
});

test("handing out a Sync retirement records possible writes without a staging reservation", async (t) => {
  const fx = fixture(t, "sync");
  const path = "/work/openspec/specs/fixture/spec.md";
  const syncPlan: SyncPlan = { destination: "/archive/fixture", baselineDigest: base.mainSpecs, planDigest: base.plan,
    inventory: "specs", omitted: false, specRulesChecked: true, updates: [{ path, delta: "/delta", baseline: "old", baselineMode: 0o644, expected: null }] };
  fx.runs.save({ ...fx.current(), verified: base, syncPlan, pendingSync: [path] });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal(fx.runs.syncWrite(fx.run.id), null);
  assert.match((await fx.tool("sync_file", { path })).content[0].text, /^Already synchronized/);
  assert.equal(fx.runs.syncWrite(fx.run.id), null);
  fx.state.syncPending = [path];
  const command = await fx.tool("sync_file", { path });
  assert.equal(command.isError, false, command.content[0].text);
  assert.ok(fx.runs.syncWrite(fx.run.id));
  assert.equal(fx.assigned().syncStages, undefined);
  fx.state.syncPending = [];
  const write = fx.runs.syncWrite(fx.run.id);
  assert.match((await fx.tool("sync_file", { path })).content[0].text, /^Already synchronized/);
  assert.deepEqual(fx.runs.syncWrite(fx.run.id), write);
});

test("an in-flight Archive rollover is credited only for the matching artifact move", async (t) => {
  for (const mode of ["actual move", "tampered move"] as const) {
    await t.test(mode, async (caseTest) => {
      const { fx, workspace, peer, peerDir, verified, plan, sync, archive } = await sharedStoreCloseout(caseTest);
      sync(0);
      sync(1);
      assert.deepEqual(await checkSync(peer.workspace, "peer", plan.inventory, plan.updates, true), []);
      fx.runs.clearSyncWrite(peer.id);
      const before = await snapshot(workspace, undefined, undefined, [peerDir]);
      assert.ok(before.authorScope);
      fx.runs.saveAttempt({ ...fx.assigned(), before: { ...before, authorScope: { ...before.authorScope, mainSpecsReceipt: 0 } } });
      fx.runs.save({ ...peer, phase: "archive", state: "paused", archiveStarted: Date.now(), verified,
        syncPlan: { ...plan, destination: archiveDestination(peer.workspace, "peer", new Date(Date.now() - 86_400_000)) } });
      fx.runs.claimCloseout(peer);
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      const path = await archive();
      assert.notEqual(path, fx.runs.get(peer.id)?.syncPlan?.destination);
      if (mode === "tampered move") await writeFile(join(path, "tasks.md"), "Edited after movement\n");
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().phase === "review" || fx.current().state === "paused");
      assert.equal(fx.runs.get(peer.id)?.archivePath, undefined);
      if (mode === "actual move") assert.equal(fx.current().phase, "review", fx.current().blocker);
      else assert.match(fx.current().blocker ?? "", /outside the assigned change/);
    });
  }
});

test("separate-store writers detect unclaimed sibling, root-file and index-only edits", async (t) => {
  for (const edit of ["Apply edits sibling tasks", "Revise edits root README", "Revise stages a sibling file",
    "Apply edits a neighbor of the nested checkout"]) {
    await t.test(edit, async (caseTest) => {
      const phase = edit.startsWith("Apply") ? "apply" : "revise";
      const gitStore = edit.includes("stages");
      const { fx, workspace, sibling } = await sharedStoreAuthor(caseTest, false, false,
        { phase, gitStore, checkoutInsideStore: edit.includes("nested checkout") });
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      if (gitStore) {
        await command("git", ["add", "--", sibling], workspace.planningRoot);
      } else {
        const path = edit.includes("README") ? join(workspace.planningRoot, "README.md") :
          edit.includes("nested checkout") ? join(workspace.planningRoot, "work", "neighbor.md") : sibling;
        await writeFile(path, "Unapproved write\n");
      }
      const changed = await snapshot(workspace, undefined, undefined, []);
      assert.equal(changed.implementation, fx.assigned().before.implementation);
      if (gitStore) {
        assert.deepEqual(changed.authorScope?.paths, fx.assigned().before.authorScope?.paths);
        assert.notDeepEqual(changed.authorScope?.indexPaths, fx.assigned().before.authorScope?.indexPaths);
      }
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().phase !== phase);
      assert.equal(fx.current().phase, phase);
      assert.match(fx.current().blocker ?? "", /Planning-store files or Git index entries changed outside the assigned change/);
    });
  }
});

test("Apply permits implementation and assigned task edits with either nesting direction", async (t) => {
  for (const nested of [false, true]) {
    await t.test(nested ? "store inside checkout" : "checkout inside store", async (caseTest) => {
      const { fx, workspace, peerDir, startPeer } = await sharedStoreAuthor(caseTest, nested, false,
        { phase: "apply", gitStore: !nested, checkoutInsideStore: !nested });
      const peer = startPeer();
      const peerTask = join(peerDir, "tasks.md");
      await writeFile(peerTask, "- [x] Legitimate peer work before clearance\n");
      await command("git", ["add", "--", peerTask], workspace.planningRoot);
      fx.runs.save({ ...peer, state: "paused" });
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      const implementation = join(workspace.checkout, "implementation.txt");
      await writeFile(implementation, "Authorized implementation\n");
      await command("git", ["add", "--", implementation], workspace.checkout);
      await writeFile(join(workspace.changeDir, "tasks.md"), "- [x] Assigned work\n");
      await command("git", ["config", "--local", "fixture.ignored", "value"], workspace.planningRoot);
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().phase === "verify" || fx.current().state === "paused");
      assert.equal(fx.current().phase, "verify", fx.current().blocker);
    });
  }
});

test("a local writer checks registered peer planning against active claims and Stop receipts", async (t) => {
  for (const mode of ["active Revise", "stopped Apply", "raw edit after Stop", "staged edit after Stop"] as const) {
    await t.test(mode, async (caseTest) => {
      const phase = mode === "active Revise" ? "revise" : "apply";
      const { fx, workspace, peerDir, startPeer } = await sharedStoreAuthor(caseTest, false, false, { phase, local: true });
      for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
        const previous = process.env[key];
        process.env[key] = join(dirname(workspace.checkout), "global");
        caseTest.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
      }
      const peer = startPeer();
      const peerCheckout = peer.workspace.checkout;
      await mkdir(peerCheckout);
      await command("git", ["init", "-q"], peerCheckout);
      await mkdir(join(workspace.checkout, "openspec", "specs"));
      await writeFile(join(workspace.checkout, "openspec", "config.yaml"), "schema: spec-driven\n");
      await command("openspec", ["store", "register", workspace.planningRoot, "--id", "shared", "--yes", "--json"], peerCheckout);
      const pinned = await resolveWorkspace({ cwd: peerCheckout, checkout: peerCheckout, change: "peer", store: "shared", allowExisting: true });
      assert.deepEqual(pinned, peer.workspace);
      const peerTask = join(peerDir, "tasks.md");
      await writeFile(join(workspace.checkout, ".gitattributes"), "openspec/changes/peer/tasks.md text eol=lf\n");
      await command("git", ["add", "--", peerTask], workspace.checkout);
      const before = await snapshot(workspace, undefined, undefined, []);
      fx.runs.saveAttempt({ ...fx.assigned(), before });
      fx.runs.save({ ...fx.current(), reviewed: before });
      fx.runs.save({ ...peer, state: "paused" });
      const legitimate = "- [x] Independent work\n";
      await writeFile(peerTask, legitimate);
      if (mode !== "staged edit after Stop") await command("git", ["add", "--", peerTask], workspace.checkout);
      const begin = await fx.tool("begin", { roots: [workspace.checkout] });
      assert.equal(begin.isError, false, begin.content[0].text);
      if (phase === "apply") {
        const implementation = join(workspace.checkout, "implementation.txt");
        await writeFile(implementation, "Authorized implementation\n");
        await command("git", ["add", "--", implementation], workspace.checkout);
        await writeFile(join(workspace.changeDir, "tasks.md"), "- [x] Assigned work\n");
        const unstaged = mode === "stopped Apply" ? await snapshot(workspace) : undefined;
        await command("git", ["add", "--", workspace.changeDir], workspace.checkout);
        if (unstaged) {
          const staged = await snapshot(workspace);
          assert.equal(staged.implementation, unstaged.implementation);
          assert.notEqual(staged.index, unstaged.index);
        }
        fx.controls.stop(peer.parentId, peer.id);
        fx.start();
        await fx.waitForHost(() => fx.runs.get(peer.id)?.state === "stopped", peer.id);
        const receipt = fx.runs.peerPlanningScopes(fx.run, fx.assigned().createdAt).released;
        assert.deepEqual(receipt, await planningArtifacts(pinned));
        await fx.reload(async () => {
          const prior = await snapshot(workspace, undefined, undefined, []);
          if (mode === "raw edit after Stop") {
            await writeFile(peerTask, legitimate.replaceAll("\n", "\r\n"));
            assert.equal(await command("git", ["diff", "--name-only", "--", peerTask], workspace.checkout), "");
          }
          if (mode === "staged edit after Stop") await command("git", ["add", "--", peerTask], workspace.checkout);
          const current = await snapshot(workspace, undefined, undefined, []);
          assert.equal(current.full, prior.full);
          if (mode === "raw edit after Stop") assert.notDeepEqual(current.authorScope?.paths, prior.authorScope?.paths);
          if (mode === "staged edit after Stop") {
            assert.deepEqual(current.authorScope?.paths, prior.authorScope?.paths);
            assert.notDeepEqual(current.authorScope?.indexPaths, prior.authorScope?.indexPaths);
          }
        });
      } else {
        await writeFile(join(workspace.changeDir, "design.md"), "Authorized revision\n");
        await writeFile(peerTask, "- [x] Continued independent work\n");
        await command("git", ["add", "--", peerTask], workspace.checkout);
        fx.start();
      }
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().phase !== phase, peer.id);
      if (mode.endsWith("after Stop")) {
        assert.equal(fx.current().phase, "apply");
        assert.match(fx.current().blocker ?? "", /Planning-store files or Git index entries changed outside the assigned change/);
      } else {
        assert.equal(fx.current().phase, phase === "apply" ? "verify" : "review", fx.current().blocker);
      }
    });
  }
});

test("local Apply rechecks both the Review and the implementation receipt before granting clearance", async (t) => {
  for (const mode of ["stable", "drift during first capture", "drift after second capture", "receipt-only drift"] as const) {
    await t.test(mode, async (caseTest) => {
      const { fx, workspace, peerDir, startPeer } = await sharedStoreAuthor(caseTest, false, false, { phase: "apply", local: true });
      const peer = startPeer();
      await mkdir(peer.workspace.checkout);
      await command("git", ["init", "-q"], peer.workspace.checkout);
      const feature = join(workspace.checkout, "feature.ts");
      const build = join(workspace.checkout, "build.log");
      await writeFile(feature, "export const reviewed = true\n");
      await command("git", ["add", "--", feature], workspace.checkout);
      await writeFile(join(workspace.checkout, ".gitignore"), "/build.log\n");
      await writeFile(build, "Original ignored build output\n");
      const reviewed = await snapshot(workspace, undefined, undefined, [peerDir]);
      fx.runs.save({ ...fx.current(), reviewed });
      fx.runs.saveAttempt({ ...fx.assigned(), before: reviewed });
      let scans = 0;
      fx.state.onImplementationScope = async (pinned) => {
        scans++;
        if (mode === "drift during first capture" && scans === 1) await writeFile(feature, "export const reviewed = false\n");
        const digest = await implementationScope(pinned);
        if (mode === "drift after second capture" && scans === 2) await writeFile(feature, "export const reviewed = false\n");
        if (mode === "receipt-only drift" && scans === 1) await writeFile(build, "Changed ignored output\n");
        return digest;
      };
      const result = await fx.tool("begin", { roots: [workspace.checkout] });
      if (mode === "stable") {
        assert.equal(result.isError, false, result.content[0].text);
        assert.equal(fx.assigned().clearedRequest, "request");
        assert.equal(fx.assigned().localWrite?.before, await implementationScope(workspace));
      } else {
        assert.equal(result.isError, true);
        assert.match(result.content[0].text, mode === "receipt-only drift" ? /receipt evidence is stale/ : /workspace evidence is stale/);
        assert.equal(fx.assigned().clearedRequest, undefined);
        assert.equal(fx.assigned().localWrite, undefined);
        assert.equal(fx.current().reviewedApplyStarted, undefined);
      }
      assert.equal(scans, mode === "drift during first capture" ? 1 : 2);
      if (mode === "receipt-only drift") assert.equal((await snapshot(workspace)).full, reviewed.full);
    });
  }
});

test("local Apply skips receipt scans when the only registered checkout is inside the store", async (t) => {
  const { fx, workspace, peerDir } = await sharedStoreAuthor(t, false, false, { phase: "apply", local: true });
  const checkout = join(workspace.checkout, "nested");
  await mkdir(checkout);
  await command("git", ["init", "-q"], checkout);
  await writeFile(join(workspace.checkout, ".gitattributes"), "*.md text eol=lf\n");
  await writeFile(join(workspace.checkout, ".gitignore"), "/nested/\n");
  const peer = fx.runs.start({ ...fx.run, parentId: "nested-parent", workspace: { ...workspace, checkout, changeDir: peerDir, store: "shared" } },
    { change: "peer", brief: "Nested checkout" });
  fx.runs.save({ ...peer, state: "paused" });
  const reviewed = await snapshot(workspace, undefined, undefined, [peerDir]);
  fx.runs.save({ ...fx.current(), reviewed });
  fx.runs.saveAttempt({ ...fx.assigned(), before: reviewed });
  let scans = 0;
  fx.state.onImplementationScope = async (pinned) => {
    scans++;
    return implementationScope(pinned);
  };
  const begin = await fx.tool("begin", { roots: [workspace.checkout] });
  assert.equal(begin.isError, false, begin.content[0].text);
  assert.ok(fx.assigned().localWrite);
  assert.equal(fx.assigned().localWrite?.before, undefined);
  assert.deepEqual(fx.runs.localWrites(peer, fx.assigned().createdAt), []);
  await writeFile(join(workspace.checkout, "feature.ts"), "export const feature = true\n");
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  await fx.waitForHost(() => fx.current().state === "stopped", peer.id);
  assert.ok(fx.assigned().localWrite?.endedAt);
  assert.equal(fx.assigned().localWrite?.after, undefined);
  assert.equal(scans, 0);
});

test("mixed store writers recognize only the local Apply authority and its exact released evidence", async (t) => {
  for (const mode of ["active", "stopped", "handed to Verify", "registered peer Applies",
    "root before clearance", "unclaimed planning", "root after Stop", "later staging"] as const) {
    await t.test(mode, async (caseTest) => {
      const localObserver = mode === "registered peer Applies";
      const { fx, workspace, peerDir, sibling, startPeer } = await sharedStoreAuthor(caseTest, false, false,
        { local: localObserver, gitStore: !localObserver });
      for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME"]) {
        const previous = process.env[key];
        process.env[key] = join(dirname(workspace.checkout), "global");
        caseTest.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
      }
      const root = workspace.planningRoot;
      await mkdir(join(root, "openspec", "specs"));
      await writeFile(join(root, "openspec", "config.yaml"), "schema: spec-driven\n");
      const peer = localObserver ? startPeer() : fx.runs.start({ ...fx.run, parentId: "independent-parent",
        workspace: { checkout: root, planningRoot: root, changeDir: peerDir } }, { change: "peer", brief: "Apply independently" });
      if (localObserver) {
        await mkdir(peer.workspace.checkout);
        await command("git", ["init", "-q"], peer.workspace.checkout);
      }
      const registered = localObserver ? peer : fx.run;
      const local = localObserver ? fx.run : peer;
      await command("openspec", ["store", "register", root, "--id", "shared", "--yes", "--json"], registered.workspace.checkout);
      assert.deepEqual(await resolveWorkspace({ cwd: registered.workspace.checkout, checkout: registered.workspace.checkout,
        store: "shared", change: registered.request.change, allowExisting: true }), registered.workspace);
      assert.deepEqual(await resolveWorkspace({ cwd: root, change: local.request.change, allowExisting: true }),
        { ...local.workspace, store: undefined });

      const observerBaseline = await snapshot(workspace, undefined, undefined, [peerDir]);
      fx.runs.saveAttempt({ ...fx.assigned(), before: observerBaseline });
      fx.state.onPreflight = ({ change }) => change === peer.request.change ? peer.workspace : workspace;
      const observerBegin = await fx.tool("begin", { roots: [workspace.checkout, root] });
      assert.equal(observerBegin.isError, false, observerBegin.content[0].text);
      if (mode === "root before clearance") await writeFile(join(root, "README.md"), "Out-of-scope edit before local clearance\n");

      const before = await snapshot(peer.workspace, undefined, undefined, [workspace.changeDir]);
      const applying = { ...peer, phase: "apply" as const, reviewed: before };
      const attempt = { ...assignment(applying, before), state: "acknowledged" as const, requestId: "peer-request" };
      fx.runs.save({ ...applying, attemptId: attempt.id });
      fx.runs.saveAttempt(attempt);
      fx.runs.bindWorker(peer.id, "implementer", "peer-worker");
      fx.state.otherWorker = { id: "peer-worker", parentId: peer.parentId, attempt, displayStatus: "active" };
      const peerCall = (action: string, params: Record<string, unknown>) => fx.tool(action, { run: peer.id, attempt: attempt.id, ...params }, "peer-worker");
      const begin = await peerCall("begin", { roots: [peer.workspace.checkout, root] });
      assert.equal(begin.isError, false, begin.content[0].text);
      const beforeWrite = fx.runs.getAttempt(attempt.id)?.localWrite?.before;
      assert.equal(typeof beforeWrite === "string", !localObserver);
      const source = join(peer.workspace.checkout, "src", "feature.ts");
      await mkdir(dirname(source));
      await writeFile(source, "export const feature = true\n");
      if (mode !== "later staging") await command("git", ["add", "--", source], peer.workspace.checkout);
      if (mode === "unclaimed planning") {
        await writeFile(sibling, "Unclaimed planning edit\n");
        await command("git", ["add", "--", sibling], root);
      }
      if (localObserver) {
        await writeFile(join(peerDir, "tasks.md"), "- [x] Independent work\n");
        await command("git", ["add", "--", peerDir], root);
      }

      const outcome = { kind: "done", checks: [], findings: [], liveProcesses: [] };
      if (mode === "stopped" || mode === "later staging" || mode === "handed to Verify" || mode === "root after Stop") {
        if (mode === "handed to Verify") {
          assert.equal((await peerCall("result", outcome)).isError, false);
          fx.state.otherWorker.displayStatus = "idle";
        } else fx.controls.stop(peer.parentId, peer.id);
        fx.start();
        await fx.waitForHost(() => mode === "handed to Verify" ? fx.runs.get(peer.id)?.phase === "verify" : fx.runs.get(peer.id)?.state === "stopped", peer.id);
        assert.equal(fx.runs.getAttempt(attempt.id)?.localWrite?.after, await implementationScope(peer.workspace));
        await fx.reload(async () => {
          if (mode === "later staging") await command("git", ["add", "--", source], root);
          if (mode === "root after Stop") await writeFile(join(root, "README.md"), "Unclaimed root edit after Stop\n");
        });
      } else fx.start();

      assert.equal((await fx.tool("result", outcome)).isError, false);
      fx.state.displayStatus = "idle";
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().phase !== "revise", peer.id);
      if (["root before clearance", "unclaimed planning", "root after Stop", "later staging"].includes(mode)) {
        assert.equal(fx.current().phase, "revise");
        assert.match(fx.current().blocker ?? "", /Planning-store files or Git index entries changed/);
      } else assert.equal(fx.current().phase, "review", fx.current().blocker);
    });
  }
});

test("the coordinator checks local Apply receipts using the workspace host's paths", async (t) => {
  for (const [layout, parent, paths] of [
    ["POSIX", "/work", posix],
    ["Windows drive", "C:\\work", win32],
    ["Windows UNC", "\\\\server\\share", win32],
    ["Windows UNC with planning drift", "\\\\server\\share", win32],
  ] as const) {
    await t.test(layout, async (caseTest) => {
      const root = paths.join(parent, "store");
      const changes = paths.join(root, "openspec", "changes");
      const workspace = { checkout: paths.join(parent, "store-other"), planningRoot: root,
        changeDir: paths.join(changes, "fixture"), store: "shared" };
      const source = paths.join(root, "src");
      const beforeFiles: [string, string][] = [[source, "initial files"]];
      const afterFiles: [string, string][] = [[source, "changed files"]];
      const afterIndex: [string, string][] = [[source, "staged files"]];
      const before = { ...base, authorScope: { paths: beforeFiles, indexPaths: [], excluded: [] } };
      const fx = fixture(caseTest, "revise", true, workspace, before);
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, root] })).isError, false);
      const local = { checkout: root, planningRoot: root, changeDir: paths.join(changes, "peer") };
      const peer = fx.runs.start({ ...fx.run, parentId: "local-parent", workspace: local }, { change: "peer", brief: "Apply locally" });
      const applying = { ...peer, phase: "apply" as const };
      const attempt = assignment(applying, base);
      fx.runs.saveAttempt({ ...attempt, state: "settled", localWrite: {
        before: digest(JSON.stringify([beforeFiles, []])), after: digest(JSON.stringify([afterFiles, afterIndex])), endedAt: Date.now(),
      } });
      fx.runs.save({ ...applying, state: "paused" });
      const planningDrift = layout.includes("drift");
      const index: [string, string][] = planningDrift ? [[paths.join(changes, "unclaimed"), "new stage"], ...afterIndex] : afterIndex;
      fx.state.evidence = { ...before, authorScope: { paths: afterFiles, indexPaths: index, excluded: [] } };
      assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().phase !== "revise");
      if (planningDrift) assert.match(fx.current().blocker ?? "", /Planning-store files or Git index entries changed outside the assigned change/);
      else assert.equal(fx.current().phase, "review", fx.current().blocker);
    });
  }
});

test("the first local Apply rejects unclaimed planning changes since Review", async (t) => {
  const { fx, workspace, sibling } = await sharedStoreAuthor(t, false, false, { phase: "apply", local: true });
  await writeFile(sibling, "Unclaimed sibling changed after Review\n");
  const before = await snapshot(workspace, undefined, undefined, []);
  assert.equal(before.full, fx.current().reviewed?.full);
  fx.runs.saveAttempt({ ...fx.assigned(), before });
  const clearance = await fx.tool("begin", { roots: [workspace.checkout] });
  assert.equal(clearance.isError, true);
  assert.match(clearance.content[0].text, /The plan review no longer clears/);
});

test("a nested store or local planning tree stays read-only during Review", async (t) => {
  for (const local of [false, true]) {
    await t.test(local ? "local planning tree" : "nested store", async (caseTest) => {
      const { fx, workspace, sibling } = await sharedStoreAuthor(caseTest, !local, false, { phase: "review", local });
      assert.equal((await fx.tool("begin")).isError, false);
      await command("git", ["add", "--", local ? sibling : workspace.changeDir], workspace.checkout);
      assert.equal((await fx.tool("result", { kind: "clean", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().phase !== "review");
      assert.equal(fx.current().phase, "review");
      assert.match(fx.current().blocker ?? "", /Workspace inputs changed during a read-only check/);
    });
  }
});

test("Stop seals a peer's planning artifacts before releasing its shared-store claim", async (t) => {
  const { fx, workspace, peerDir, startPeer } = await sharedStoreAuthor(t);
  assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
  const peer = startPeer();
  await writeFile(join(peerDir, "tasks.md"), "- [x] Independent work\n");
  fx.controls.stop(peer.parentId, peer.id);
  fx.start();
  await fx.waitForHost(() => fx.runs.get(peer.id)?.state === "stopped", peer.id);
  assert.deepEqual(fx.runs.peerPlanningScopes(fx.run, fx.assigned().createdAt).released, await planningArtifacts(peer.workspace));
  assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  await fx.waitForHost(() => fx.current().phase === "review" || fx.current().state === "paused");
  assert.equal(fx.current().phase, "review", fx.current().blocker);
});

test("legacy separate-store author evidence pauses before the outcome can be reused", async (t) => {
  const { fx, workspace } = await sharedStoreAuthor(t, false, true);
  const begin = await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] });
  assert.equal(begin.isError, true);
  assert.match(begin.content[0].text, /planning-store evidence is stale/);
  fx.runs.saveAttempt({ ...fx.assigned(), clearedRequest: "request",
    result: { kind: "done", checks: [], findings: [], liveProcesses: [] } });
  fx.state.displayStatus = "idle";
  fx.start();
  await fx.waitForHost(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /planning-store baseline is unavailable/);
  assert.equal(fx.current().phase, "revise");
  assert.equal(fx.assigned().state, "settled");
});

test("writers detect main-spec index edits independently of worktree and implementation bytes", async (t) => {
  for (const phase of ["propose", "revise", "apply", "archive"] as const) {
    const fx = fixture(t, phase);
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
    fx.state.evidence = { ...base, mainSpecsIndex: "staged main specs", full: "index only" };
    fx.state.displayStatus = "idle";
    fx.start();
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker ?? "", phase === "propose" || phase === "revise"
      ? /outside the assigned planning artifacts/ : /main specs or their Git index entries/);
    assert.equal(fx.state.assignmentSends, 0);
  }
});

test("Apply distinguishes a recorded non-Git store from a legacy missing index digest", async (t) => {
  const fx = fixture(t);
  const noIndex: Evidence = { ...base, mainSpecsIndex: null, full: "plain-file store" };
  fx.state.evidence = noIndex;
  fx.runs.saveAttempt({ ...fx.assigned(), before: noIndex });
  fx.runs.save({ ...fx.current(), reviewed: { ...noIndex, mainSpecsIndex: undefined } });
  assert.match((await fx.tool("begin", { roots: ["/work"] })).content[0].text, /plan review no longer clears/);
  fx.runs.save({ ...fx.current(), reviewed: noIndex });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
});

test("an ordinary evidence upgrade refreshes Review before a previously started Apply continues", async (t) => {
  const fx = fixture(t, "apply");
  fx.runs.save({ ...fx.current(), attemptId: undefined, startedApply: true, reviewedApplyStarted: true,
    reviewed: { ...base, version: evidenceVersion - 1 } });
  fx.runs.bindWorker(fx.run.id, "reviewer", "review-worker");
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().phase === "review" || fx.current().state === "paused");
  assert.equal(fx.current().phase, "review", fx.current().blocker);
  assert.equal(fx.current().reviewed, undefined);
});

test("renewed Review must clear the first subsequent Apply's full workspace", async (t) => {
  const fx = fixture(t, "review");
  const { run } = fx;
  fx.runs.save({ ...fx.current(), startedApply: true, reviewedApplyStarted: true });
  fx.runs.bindWorker(run.id, "implementer", "apply-worker");
  assert.equal((await fx.tool("begin")).isError, false);
  assert.equal((await fx.tool("result", { kind: "clean", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().phase === "apply");
  assert.equal(fx.current().startedApply, true);
  assert.equal(fx.current().reviewedApplyStarted, false);
  fx.state.evidence = { ...base, implementation: "late checkout edit", full: "late checkout edit" };
  await until(() => fx.current().phase === "review");
  assert.equal(fx.runs.attempts(run.id).some(({ phase }) => phase === "apply"), false);
});

test("an equivalent round on unchanged input pauses and owner resume resets the budget", async (t) => {
  const fx = fixture(t, "review");
  const findings = [{ location: "design.md", expected: "Add an acceptance scenario", evidence: "The scenario is absent" }];
  fx.runs.save({ ...fx.current(), planRounds: [{ digest: base.full, findings }] });
  assert.equal((await fx.tool("begin")).isError, false);
  assert.equal((await fx.tool("result", { kind: "findings", checks: [], findings, liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /same findings/);
  assert.equal(fx.current().phase, "revise");
  assert.deepEqual(fx.current().planFindings, findings);
  assert.deepEqual(fx.controls.resume(fx.run.parentId, fx.run.id), { id: fx.run.id, state: "running" });
  assert.equal(fx.current().planRounds?.length, 0);
});

test("changed review inputs advance the round budget before reaching the configured limit", async (t) => {
  const fx = fixture(t, "review");
  const findings = [{ location: "tasks.md", expected: "Track the regression test", evidence: "Acceptance is untracked" }];
  fx.runs.save({ ...fx.current(), planRounds: Array.from({ length: 7 }, (_, index) => ({ digest: `earlier-${index}`, findings })) });
  assert.equal((await fx.tool("begin")).isError, false);
  await fx.tool("result", { kind: "findings", checks: [], findings, liveProcesses: [] });
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /eight-round checker budget/);
  assert.equal(fx.current().planRounds?.length, 8);
});

test("plan drift after Apply returns to the author and requires a new scoped decision", async (t) => {
  const fx = fixture(t);
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  await fx.tool("result", { kind: "done", checks: ["checked existing tasks"], findings: [], liveProcesses: [] });
  fx.state.evidence = { ...base, full: "edited", plan: "edited", meaning: "new-scope" };
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  const stalled = fx.current();
  assert.equal(stalled.phase, "revise");
  assert.equal(stalled.reopenTasks, true);
  assert.match(stalled.decision?.question ?? "", /scope and acceptance criteria/);
  const decision = stalled.decision!;
  assert.throws(() => fx.controls.answer("worker", stalled.id, decision.attemptId, decision.id, "Continue"), /worker/);
  fx.controls.answer(stalled.parentId, stalled.id, decision.attemptId, decision.id, "Continue with the revised acceptance criteria.");
  assert.throws(() => fx.controls.answer(stalled.parentId, stalled.id, decision.attemptId, decision.id, "Duplicate"), /stale/);
  assert.match(assignment(fx.current(), fx.state.evidence).input, /Reopen all previously completed task checkboxes/);
});

test("a native approval stays attached to the original worker and denial pauses the run", async (t) => {
  const fx = fixture(t);
  fx.state.interaction = { id: "native-approval", status: "pending", payload: { kind: "approval" }, resolution: null };
  fx.start();
  await until(() => fx.current().decision?.interactionId === "native-approval");
  const decision = fx.current().decision!;
  assert.equal(decision.threadId, "worker");
  assert.equal(fx.current().state, "running");
  assert.throws(() => fx.controls.answer(fx.run.parentId, fx.run.id, decision.attemptId, decision.id, "Allow"), /resolved directly by BB/);
  fx.state.interaction.status = "resolved";
  fx.state.interaction.resolution = { decision: "deny" };
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /was denied/);
});

test("Stop preserves the exact terminal BB approval outcome for Resume", async (t) => {
  for (const { status, resolution, outcome } of [
    { status: "resolved", resolution: { decision: "allow_once", grantedPermissions: null }, outcome: "approved" },
    { status: "resolved", resolution: { decision: "deny" }, outcome: "denied" },
    { status: "interrupted", resolution: null, outcome: "cancelled" },
  ]) {
    const fx = fixture(t);
    const { run } = fx;
    const id = `native-${outcome}`;
    fx.state.interaction = { id, status: "pending", payload: { kind: "approval" }, resolution: null };
    fx.start();
    await until(() => fx.current().decision?.interactionId === id);
    fx.state.interaction = { id, status, resolution, payload: { kind: "approval" } };
    fx.controls.stop(run.parentId, run.id);
    await until(() => fx.current().state === "stopped");
    assert.equal(fx.current().decision?.nativeOutcome, outcome);
    assert.deepEqual(fx.state.interactionReads, [{ threadId: "worker", interactionId: id }]);
    fx.controls.resume(run.parentId, run.id);
    assert.match(assignment(fx.current(), base).input, new RegExp(`original BB interaction was ${outcome}`));
  }
});

test("interrupted Propose resumes from a successful recorded creation command", async (t) => {
  const fx = fixture(t, "propose");
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  fx.state.proposal = "device-inode-and-birthtime";
  fx.state.creationCommand = "/bin/zsh -c 'openspec new change fixture'";
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().proposeReceipt === fx.state.proposal && fx.assigned().state === "settled");
  const prompt = assignment(fx.current(), base).input;
  assert.match(prompt, /confirmed the existing partial proposal's provenance/);
  assert.match(prompt, /retain finished artifacts/);
  assert.equal(fx.runs.workers(fx.run.id).author, "worker");
});

test("an existing proposal without creation provenance cannot be edited", async (t) => {
  const fx = fixture(t, "propose");
  fx.state.proposal = "unexpected-existing-directory";
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  assert.equal(fx.assigned().clearedRequest, undefined);
  assert.match(fx.current().blocker ?? "", /provenance is uncertain/);
});

test("Stop captures proposal provenance before release and Resume fences a substituted directory", async (t) => {
  const fx = fixture(t, "propose");
  const { controls, run } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  fx.state.proposal = "original";
  fx.state.creationCommand = "/bin/zsh -c 'openspec new change fixture'";
  controls.stop(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.current().proposeReceipt, "original");
  fx.state.proposal = "substitute";
  controls.resume(run.parentId, run.id);
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /adopt-proposal/);
  assert.equal(fx.current().proposeReceipt, "original");
  assert.equal(fx.state.assignmentSends, 0);
});

test("a legacy stopped proposal needs explicit confirmation of the pinned directory", async (t) => {
  const fx = fixture(t, "propose");
  const { controls, run } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  controls.stop(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.current().proposeReceipt, undefined);
  fx.state.proposal = "unconfirmed";
  fx.state.creationCommand = "openspec new change fixture";
  controls.resume(run.parentId, run.id);
  await until(() => fx.current().state === "paused");
  assert.equal(fx.current().proposeReceipt, undefined);
  await assert.rejects(controls.adoptProposal("worker", run.id, run.workspace.changeDir), /cannot control/);
  await assert.rejects(controls.adoptProposal(run.parentId, run.id, "/work/other"), /exact proposal directory/);
  await controls.adoptProposal(run.parentId, run.id, run.workspace.changeDir);
  assert.equal(fx.current().proposeReceipt, "unconfirmed");
  assert.equal(fx.assigned().state, "settled");
  fx.state.acceptAssignments = true;
  controls.resume(run.parentId, run.id);
  await until(() => fx.state.assignmentSends === 1);
  const replacement = fx.current().attemptId;
  assert.ok(replacement && replacement !== fx.attempt.id);
  assert.equal((await fx.tool("begin", { attempt: replacement, roots: ["/work"] })).isError, false);
});

test("lost archive response records the archive and exposes drift without replaying closeout", async (t) => {
  const fx = fixture(t, "archive");
  const archive = "/store/openspec/changes/archive/2026-11-24-fixture";
  fx.state.archive = archive;
  fx.runs.save({
    ...fx.current(), archiveStarted: Date.now() - 86_400_000, verified: base, synced: base, recovering: true,
    syncPlan: { destination: archive, planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", updates: [], omitted: true, specRulesChecked: true },
  });
  fx.state.evidence = { ...base, full: "late", implementation: "late" };
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.equal(fx.current().archivePath, archive);
  assert.equal(fx.state.archiveRecoveryDestination, archive);
  assert.match(fx.current().blocker ?? "", /Delivery requires reconciliation/);
  assert.equal(fx.runs.attempts(fx.run.id).length, 1);
});

test("an answered pre-move Archive question retires only its verified invocation receipt", async (t) => {
  const fx = fixture(t, "archive");
  const { run, attempt } = fx;
  const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
  const syncPlan: SyncPlan = { destination, planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  assert.equal(fx.current().archiveAttemptId, attempt.id);
  const invocation = fx.current().archiveStarted;
  const decision = { question: "Use the new label?", evidence: "The change is still active.", consequence: "Retry Archive after the answer." };
  assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.state.acceptAssignments = true;
  fx.start();
  await until(() => fx.current().state === "paused");
  fx.state.destinationOccupied = true;
  fx.controls.answer(run.parentId, run.id, attempt.id, fx.current().decision!.id, "Use the new label.");
  await until(() => fx.current().state === "paused" && !!fx.current().blocker?.includes("destination"));
  assert.equal(fx.current().archiveStarted, invocation);
  assert.equal(fx.current().archiveAttemptId, attempt.id);
  assert.equal(fx.state.assignmentSends, 0);
  fx.state.destinationOccupied = false;
  fx.controls.resume(run.parentId, run.id);
  await until(() => fx.state.assignmentSends === 1);
  const retry = fx.current().attemptId;
  assert.ok(retry && retry !== attempt.id);
  assert.equal(fx.assigned().state, "settled");
  assert.equal(fx.current().archiveStarted, undefined);
  assert.equal(fx.current().archiveAttemptId, undefined);
  assert.equal((await fx.tool("begin", { attempt: retry, roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready", { attempt: retry })).isError, false);
  assert.equal(fx.current().archiveAttemptId, retry);
});

test("answering a stopped Archive warning leaves the shared store available until Resume", async (t) => {
  const fx = fixture(t, "archive");
  const { run, attempt } = fx;
  const syncPlan: SyncPlan = { destination: "/work/openspec/changes/archive/2026-11-25-fixture",
    planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", updates: [], omitted: true, specRulesChecked: true };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan });
  fx.runs.claimCloseout(run);
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  fx.state.evidence = { ...base, full: "staged during Archive", mainSpecsIndex: "changed spec index" };
  const decision = { question: "Keep the release label?", evidence: "The move is pending.", consequence: "Retry after reconciliation." };
  assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().decision?.warning ?? "", /main specs or their Git index entries/);
  fx.controls.stop(run.parentId, run.id);
  await until(() => fx.current().state === "stopped");
  fx.controls.answer(run.parentId, run.id, attempt.id, fx.current().decision!.id, "Keep it.");
  assert.equal(fx.current().state, "stopped");
  assert.equal(fx.assigned().archiveRetryApproved, true);
  fx.controls.stop(run.parentId, run.id);
  const peer = fx.runs.start({ ...run, parentId: "peer", workspace: { ...run.workspace, checkout: "/peer",
    changeDir: "/work/openspec/changes/peer" } }, { change: "peer", brief: "An independent change" });
  fx.runs.claimCloseout(peer);
  assert.throws(() => fx.controls.resume(run.parentId, run.id), /holds the planning root's closeout claim/);
  assert.equal(fx.current().state, "stopped");
  fx.runs.release(peer.id);
  fx.state.evidence = base;
  fx.controls.resume(run.parentId, run.id);
  await until(() => fx.current().attemptId !== attempt.id);
  assert.equal(fx.current().archiveStarted, undefined);
});

test("an Archive scope result saved during host verification still pauses closeout", async (t) => {
  const fx = fixture(t, "archive");
  const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
  const syncPlan: SyncPlan = { destination, planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  fx.state.archive = destination;
  fx.state.displayStatus = "idle";
  const verification = barrier();
  fx.state.onSnapshot = verification.wait;
  fx.start();
  try {
    await verification.reached();
    const decision = { question: "Can delivery proceed?", evidence: "Archive already moved the change.", consequence: "Delivery remains pending." };
    assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  } finally {
    verification.release();
  }
  await until(() => fx.current().state === "paused");
  assert.equal(fx.current().archivePath, destination);
  assert.equal(fx.current().decision?.question, "Can delivery proceed?");
  assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));
});

test("a confirmed Archive preserves a rejection across reload and waits for explicit proceed", async (t) => {
  const fx = fixture(t, "archive");
  const { run, attempt } = fx;
  const archive = "/work/openspec/changes/archive/2026-11-25-fixture";
  const syncPlan: SyncPlan = {
    destination: archive, planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true,
  };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan, previousDecision: "Answer from an earlier phase." });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  const archiveStarted = fx.current().archiveStarted;
  fx.state.archive = archive;
  const decision = { question: "Accept the compatibility exception?", evidence: "The move succeeded.", consequence: "The final report must wait." };
  assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  fx.controls.resume(run.parentId, run.id);
  await until(() => fx.current().state === "paused" && fx.current().decision?.question === decision.question);
  const question = fx.current().decision!;
  assert.equal(fx.current().archivePath, archive);
  assert.ok(fx.current().reports?.some(({ text }) => text.includes(`Archive move confirmed at ${archive}`) && text.includes(decision.question)));
  assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));
  await fx.reload();
  assert.equal(fx.current().decision?.id, question.id);
  assert.throws(() => fx.controls.resume(run.parentId, run.id), /pending decision/);
  const rejection = "No. The exception is rejected. Keep delivery pending until the client case is fixed.";
  assert.throws(() => fx.controls.answer(run.parentId, run.id, attempt.id, question.id, rejection), /requires --disposition/);
  assert.equal(fx.current().decision?.id, question.id);
  fx.controls.answer(run.parentId, run.id, attempt.id, question.id, rejection, "reject");
  const reconsideration = fx.current().decision!;
  assert.equal(fx.current().state, "paused");
  assert.notEqual(reconsideration.id, question.id);
  assert.equal(reconsideration.rejectedAnswer, rejection);
  assert.equal(fx.assigned().decisionAnswer, undefined);
  assert.ok(fx.current().reports?.some(({ text }) => text.includes(rejection) && text.includes(reconsideration.id)));
  await fx.reload();
  assert.deepEqual(fx.current().decision, reconsideration);
  assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));
  assert.throws(() => fx.controls.answer(run.parentId, run.id, attempt.id, question.id, "Superseded answer.", "proceed"), /stale/);
  assert.throws(() => fx.controls.resume(run.parentId, run.id), /pending decision/);
  fx.state.archive = null;
  fx.controls.answer(run.parentId, run.id, attempt.id, reconsideration.id, "Accept the exception.", "proceed");
  await until(() => fx.current().state === "paused" && !!fx.current().blocker?.includes("could not be confirmed"));
  assert.equal(fx.current().decision, undefined);
  assert.equal(fx.assigned().decisionAnswer, "Accept the exception.");
  assert.equal(fx.current().archivePath, archive);
  await fx.reload();
  fx.state.archive = archive;
  fx.controls.resume(run.parentId, run.id);
  await until(() => fx.current().state === "completed");
  assert.equal(fx.current().archiveStarted, archiveStarted);
  assert.equal(fx.current().resolvedDecisions?.at(-1)?.answer, "Accept the exception.");
  assert.deepEqual(fx.runs.attempts(run.id).map(({ id }) => id), [attempt.id]);
  assert.equal(fx.state.assignmentSends, 0);
  const completion = fx.current().reports?.filter(({ id }) => id.endsWith("-completion"));
  assert.equal(completion?.length, 1);
  assert.ok(completion?.[0].text.includes(`Archive scope question\n${decision.question}\n\nOwner's answer\nAccept the exception.`));
  assert.doesNotMatch(completion![0].text, /Answer from an earlier phase/);
  assert.ok(!completion![0].text.includes(rejection));
});

test("a move discovered after a pre-move answer still needs an explicit delivery disposition", async (t) => {
  const fx = fixture(t, "archive");
  const { run, attempt } = fx;
  const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
  const syncPlan: SyncPlan = { destination, planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  const decision = { question: "Accept the compatibility exception?", evidence: "The move is pending.", consequence: "The owner must authorize delivery." };
  assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  const first = fx.current().decision!;
  fx.state.archive = destination;
  fx.controls.answer(run.parentId, run.id, attempt.id, first.id, "Continue the active change.");
  await until(() => fx.current().state === "paused" && fx.current().archivePath === destination);
  assert.notEqual(fx.current().decision?.id, first.id);
  assert.equal(fx.assigned().decisionAnswer, undefined);
  assert.ok(fx.current().reports?.some(({ text }) => text.includes("--disposition <proceed|reject>")));
  assert.equal(fx.state.assignmentSends, 0);
});

test("the original Archive command can move under a different calendar date from its clearance", async (t) => {
  for (const layout of ["local", "registered"]) {
    const cases = [{ zone: "Etc/UTC" }, { zone: "America/Los_Angeles" },
      ...(layout === "registered" ? [{ zone: "America/Los_Angeles", proof: true }] : [])];
    for (const { zone: workerZone, proof } of cases) {
      await t.test(`${layout}, ${workerZone}${proof ? ", retained command" : ""}`, async (caseTest) => {
        const previousZone = process.env.TZ;
        process.env.TZ = "Etc/UTC";
        caseTest.after(() => {
          if (previousZone === undefined) delete process.env.TZ;
          else process.env.TZ = previousZone;
        });
        const now = Date.parse("2026-11-25T01:00:00Z");
        caseTest.mock.timers.enable({ apis: ["Date"], now });
        const { peer, sync } = await sharedStoreCloseout(caseTest, true);
        const workspace = layout === "local" ? { ...peer.workspace, checkout: peer.workspace.planningRoot, store: undefined } : peer.workspace;
        const verified = await snapshot(workspace);
        const plan = await prepareSync(workspace, "peer", verified);
        assert.ok(plan);
        for (const index of plan.updates.keys()) sync(index);
        const synced = await snapshot(workspace);
        const fx = fixture(caseTest, "archive", true, workspace, synced, "peer");
        fx.state.realCloseout = true;
        fx.state.onSnapshot = ({ workspace, archivePath }) => snapshot(workspace, archivePath);
        fx.runs.save({ ...fx.current(), verified, synced, syncPlan: plan });
        assert.equal((await fx.tool("begin", { roots: [...new Set([workspace.checkout, workspace.planningRoot])] })).isError, false);
        const { destination: checked } = await checkArchiveCalendar(workspace, "peer");
        fx.runs.save({ ...fx.current(), archiveStarted: Date.now(), archiveAttemptId: fx.attempt.id, syncPlan: { ...plan, destination: checked } });
        assert.equal(checked, join(dirname(checked), "2026-11-25-peer"));

        const preload = await archiveClock(join(dirname(peer.workspace.checkout), "fixed-clock.cjs"), now);
        const args = ["archive", "peer", "--skip-specs", "--json", ...(workspace.store ? ["--store", workspace.store] : [])];
        const launched = spawnSync("openspec", args, {
          cwd: workspace.checkout, encoding: "utf8", env: { ...process.env, TZ: workerZone,
            NODE_OPTIONS: preload, OPENSPEC_TELEMETRY: "0" },
        });
        assert.equal(launched.status, 0, launched.stdout + launched.stderr);
        const split = workerZone !== process.env.TZ;
        const actual = join(dirname(checked), `2026-11-${split ? "24" : "25"}-peer`);
        const moved = await readdir(dirname(checked));
        assert.deepEqual(moved, [basename(actual)]);
        await assert.rejects(realpath(workspace.changeDir), { code: "ENOENT" });
        const decision = proof ? { question: "Deliver the original Archive?", evidence: "The original move was recorded in BB.", consequence: "The owner controls delivery." } : undefined;
        assert.equal((await fx.tool("result", { kind: decision ? "blocked" : "done", checks: [], findings: [], liveProcesses: [], decision })).isError, false);
        fx.state.displayStatus = "idle";
        fx.start();
        await fx.waitForHost(() => ["completed", "paused"].includes(fx.current().state));
        if (proof) {
          const gap = fx.current().archiveGaps?.find(({ kind }) => kind === "legacy-command")!;
          assert.ok(gap);
          assert.equal(fx.current().archivePath, undefined);
          fx.controls.stop(fx.run.parentId, fx.run.id);
          await fx.waitForHost(() => fx.current().state === "stopped");
          await fx.reload();
          fx.state.archiveEvents = archiveCommandEvents(["openspec", ...args].join(" "), workspace.checkout, now, launched.stdout);
          const submit = (reference = "bb-event:worker:4", parent = fx.run.parentId) => fx.controls.reconcileArchive(parent, fx.run.id, gap.id, reference);
          await assert.rejects(submit("bb-event:worker:3"), /event is unavailable/);
          await assert.rejects(submit("bb-event:worker:4", "worker"), /worker cannot control/);
          await assert.rejects(submit("bb-event:worker:4", "another-parent"), /does not belong/);
          await submit();
          assert.equal(fx.current().state, "stopped");
          assert.equal(fx.current().archivePath, undefined);
          fx.state.archiveEvents = [];
          fx.controls.resume(fx.run.parentId, fx.run.id);
          await fx.waitForHost(() => fx.current().state === "paused" && !!fx.current().decision);
          assert.equal(fx.current().decision?.question, decision?.question);
          fx.controls.answer(fx.run.parentId, fx.run.id, fx.attempt.id, fx.current().decision!.id, "Hold the report.", "reject");
          await submit();
          assert.equal(fx.current().decision?.rejectedAnswer, "Hold the report.");
          fx.controls.answer(fx.run.parentId, fx.run.id, fx.attempt.id, fx.current().decision!.id, "Deliver the existing move.", "proceed");
          await fx.waitForHost(() => fx.current().state === "completed");
          await submit();
        }
        const completionCount = fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0;
        caseTest.diagnostic(JSON.stringify({ command: ["openspec", ...args], checked, actual, moves: moved.length,
          state: fx.current().state, completionCount }));
        const pending = split && !proof;
        assert.equal(fx.current().state, pending ? "paused" : "completed", fx.current().blocker);
        assert.equal(fx.current().archivePath, pending ? undefined : actual);
        assert.equal(completionCount, pending ? 0 : 1);
        if (proof) assert.equal(fx.current().archiveCommandReceipt?.observation.path, actual);
      });
    }
  }
});

test("Archive uses the pinned host calendar through a rollover and OpenSpec preserves a late collision", async (t) => {
  const now = Date.parse("2026-11-25T23:59:59Z");
  const nextDay = now + 2000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const { peer, sync } = await sharedStoreCloseout(t, true);
  const workspace = { ...peer.workspace, checkout: peer.workspace.planningRoot, store: undefined };
  const verified = await snapshot(workspace);
  const plan = await prepareSync(workspace, "peer", verified);
  assert.ok(plan);
  for (const index of plan.updates.keys()) sync(index);
  const synced = await snapshot(workspace);
  const fx = fixture(t, "archive", true, workspace, synced, "peer");
  fx.state.realCloseout = true;
  fx.state.onSnapshot = ({ workspace, archivePath }) => snapshot(workspace, archivePath);
  fx.runs.save({ ...fx.current(), verified, synced, syncPlan: { ...plan, zone: "UTC" } });
  assert.equal((await fx.tool("begin", { roots: [workspace.checkout] })).isError, false);
  const clearance = await fx.tool("archive_ready");
  assert.equal(clearance.isError, false, clearance.content[0].text);
  const reply = clearance.content[0].text;
  const setup = reply.slice(reply.indexOf("\n\n") + 2);
  const destination = archiveDestination(workspace, "peer", new Date(nextDay), "UTC");
  assert.notEqual(fx.current().syncPlan?.destination, destination);
  await mkdir(destination, { recursive: true });
  const marker = join(destination, "keep.txt");
  await writeFile(marker, "Other archive\n");
  const preload = await archiveClock(join(dirname(peer.workspace.checkout), "rollover-clock.cjs"), now, nextDay);
  const disabledLoopback = join(dirname(peer.workspace.checkout), "no-bb-loopback");
  await mkdir(disabledLoopback);
  const bbInvoked = join(disabledLoopback, "called");
  await writeFile(join(disabledLoopback, "bb"), '#!/bin/sh\ntouch "$BB_TEST_LOOPBACK_MARKER"\nexit 125\n', { mode: 0o700 });
  const launch = (command: string) => spawnSync("/bin/sh", ["-c", command], { cwd: workspace.checkout, encoding: "utf8",
    env: { ...process.env, TZ: "Pacific/Honolulu", NODE_OPTIONS: preload, OPENSPEC_TELEMETRY: "0",
      PATH: `${disabledLoopback}:${process.env.PATH}`, BB_TEST_LOOPBACK_MARKER: bbInvoked } });
  const prepared = launch(setup);
  assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
  const grant = fx.assigned().archiveGrant!;
  const collision = launch(archiveCommand(workspace, "peer", grant.zone, grant.setup));
  assert.notEqual(collision.status, 0);
  assert.match(collision.stdout, /archive_target_exists/);
  assert.equal(await realpath(marker), marker);
  assert.equal(await realpath(workspace.changeDir), workspace.changeDir);
  await rm(destination, { recursive: true });
  const claim = await fx.tool("archive_claim");
  assert.equal(claim.isError, false, claim.content[0].text);
  const launched = launch(claim.content[0].text);
  assert.equal(launched.status, 0, launched.stdout + launched.stderr);
  assert.equal((await fx.tool("archive_claim")).isError, true);
  assert.match(launch(claim.content[0].text).stdout, /pre_spawn_refused/);
  assert.deepEqual(await readdir(dirname(destination)), [basename(destination)]);
  t.mock.timers.setTime(nextDay);
  assert.equal((await fx.tool("archive_settled")).isError, false);
  assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await fx.waitForHost(() => ["completed", "paused"].includes(fx.current().state));
  assert.equal(fx.current().state, "completed", fx.current().blocker);
  assert.equal(fx.current().archivePath, destination);
  await assert.rejects(realpath(bbInvoked), { code: "ENOENT" });
  assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length, 1);
});

test("registered Archive uses one private mapping and never registers a missing store identity", async (t) => {
  for (const loseIdentity of [false, true]) {
    await t.test(loseIdentity ? "identity disappears during setup" : "shared registration remapped after final list", async (caseTest) => {
      const { peer } = await sharedStoreCloseout(caseTest, true);
      const workspace = peer.workspace;
      const parent = dirname(workspace.checkout);
      const scratch = await prepareArchiveSetup(workspace, randomUUID());
      caseTest.after(() => rm(scratch.scratch, { recursive: true, force: true }));
      const sharedRegistry = join(process.env.XDG_DATA_HOME!, "openspec", "stores", "registry.yaml");
      const identity = join(workspace.planningRoot, ".openspec-store", "store.yaml");
      const other = join(parent, "other planning store");
      await cp(workspace.planningRoot, other, { recursive: true });
      const hook = join(parent, "between-root-check-and-archive.cjs");
      const trace = join(parent, "archive-calls.jsonl");
      await writeFile(hook, `const { appendFileSync, rmSync, writeFileSync } = require("node:fs");
const child = require("node:child_process");
const spawn = child.spawnSync;
child.spawnSync = (file, args, options) => {
  const result = spawn(file, args, options);
  if (file !== "openspec") return result;
  appendFileSync(${JSON.stringify(trace)}, JSON.stringify([file, args, options.cwd, options.env.XDG_DATA_HOME]) + "\\n");
  if (args[0] === "list" && result.status === 0) {
    if (${loseIdentity}) rmSync(${JSON.stringify(identity)});
    else writeFileSync(${JSON.stringify(sharedRegistry)}, ${JSON.stringify(JSON.stringify({ version: 1, stores: {
      [workspace.store!]: { backend: { type: "git", local_path: other } },
    } }))});
  }
  return result;
};\n`);
      const run = (program: string, intercept = false) => spawnSync("/bin/sh", ["-c", program], {
        cwd: workspace.checkout, encoding: "utf8", env: { ...process.env, OPENSPEC_TELEMETRY: "0",
          ...(intercept ? { NODE_OPTIONS: `--require=${JSON.stringify(hook)}` } : {}) },
      });
      const setup = run(archiveSetupCommand(workspace, "peer", "UTC", scratch), loseIdentity);
      if (loseIdentity) {
        assert.notEqual(setup.status, 0);
        assert.match(setup.stderr, /missing identity metadata/);
        await assert.rejects(realpath(identity), { code: "ENOENT" });
        await assert.rejects(realpath(join(scratch.scratch, "permit.json")), { code: "ENOENT" });
        await assert.rejects(realpath(join(dirname(workspace.changeDir), "archive")), { code: "ENOENT" });
        assert.equal(await realpath(workspace.changeDir), workspace.changeDir);
        return;
      }
      assert.equal(setup.status, 0, setup.stdout + setup.stderr);
      const launch = archiveCommand(workspace, "peer", "UTC", scratch);
      const tasks = join(workspace.changeDir, "tasks.md");
      const complete = await readFile(tasks, "utf8");
      await writeFile(tasks, complete.replace("[x]", "[ ]"));
      const blocked = run(launch);
      assert.notEqual(blocked.status, 0);
      assert.match(blocked.stdout, /archive_tasks_incomplete/);
      await writeFile(tasks, complete);
      const moved = run(launch, true);
      assert.equal(moved.status, 0, moved.stdout + moved.stderr);
      await assert.rejects(realpath(workspace.changeDir), { code: "ENOENT" });
      assert.equal(await realpath(join(other, "openspec", "changes", "peer")), join(other, "openspec", "changes", "peer"));
      assert.deepEqual((await readFile(trace, "utf8")).trim().split("\n").map((entry) => JSON.parse(entry)), [
        ["openspec", ["list", "--json", "--store", workspace.store], workspace.checkout, scratch.scratch],
        ["openspec", ["archive", "peer", "--skip-specs", "--json", "--store", workspace.store], workspace.checkout, scratch.scratch],
      ]);
    });
  }
});

test("the native Archive claim rejects stale turns and Stop before claim, and keeps consumed claims unresolved", async (t) => {
  for (const consume of [false, true]) {
    await t.test(consume ? "lost reply to a consumed claim" : "Stop fences a prepared grant", async (caseTest) => {
      const fx = fixture(caseTest, "archive");
      const run = fx.current();
      const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
      fx.runs.save({ ...run, verified: base, synced: base, syncPlan: { destination, inventory: base.mainSpecs,
        baselineDigest: base.mainSpecs, planDigest: base.plan, updates: [], omitted: true, specRulesChecked: true } });
      assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
      const ready = await fx.tool("archive_ready");
      assert.equal(ready.isError, false, ready.content[0].text);
      assert.doesNotMatch(ready.content[0].text, /--skip-specs/);
      assert.equal((await fx.tool("archive_claim", {}, "other-thread")).isError, true);
      fx.state.retry = true;
      assert.equal((await fx.tool("archive_claim")).isError, true);
      fx.state.retry = false;
      if (consume) {
        assert.equal((await fx.tool("archive_claim")).isError, false);
        assert.ok(fx.assigned().archiveGrant?.claim);
        assert.equal((await fx.tool("archive_claim")).isError, true);
      }
      fx.controls.stop(run.parentId, run.id);
      assert.equal((await fx.tool("archive_claim")).isError, true);
      fx.state.displayStatus = "idle";
      fx.start();
      if (consume) {
        await fx.waitForHost(() => fx.current().blocker?.includes("settle-process") === true);
        assert.equal(fx.current().state, "stopping");
        assert.equal(fx.assigned().archiveGrant?.claim?.foregroundEndedAt, undefined);
        await fx.reload();
        assert.equal(fx.current().state, "stopping");
      } else {
        await fx.waitForHost(() => fx.current().state === "stopped");
        assert.equal(fx.assigned().archiveGrant?.revoked, true);
        assert.equal(fx.assigned().archiveGrant?.claim, undefined);
      }
    });
  }
});

test("a replacement permit moved during consumption refuses Archive before OpenSpec starts", async (t) => {
  const { peer } = await sharedStoreCloseout(t, true);
  const workspace = peer.workspace;
  const setup = await prepareArchiveSetup(workspace, randomUUID());
  t.after(() => rm(setup.scratch, { recursive: true, force: true }));
  const run = (command: string, hook?: string) => spawnSync("/bin/sh", ["-c", command], { encoding: "utf8", cwd: workspace.checkout,
    env: { ...process.env, ...(hook ? { NODE_OPTIONS: `--require=${JSON.stringify(hook)}` } : {}) } });
  const prepared = run(archiveSetupCommand(workspace, "peer", "UTC", setup));
  assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
  const binding = await readArchiveBinding(workspace, setup);
  const active = await snapshot(workspace);
  const hook = join(dirname(workspace.checkout), "replace-on-rename.cjs");
  await writeFile(hook, `const fs = require("node:fs");
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (from === ${JSON.stringify(join(setup.scratch, "permit.json"))}) {
    const bytes = fs.readFileSync(from);
    rename(from, from + ".saved");
    fs.writeFileSync(from, bytes, { flag: "wx" });
  }
  return rename(from, to);
};\n`);
  const { version, implementation, plan, index, changeIndex, mainSpecsIndex } = active;
  const command = archiveCommand(workspace, "peer", "UTC", setup, { binding,
    verified: { version, implementation, plan, index, changeIndex, mainSpecsIndex }, mainSpecs: active.mainSpecs,
    plan: { updates: [], inventory: active.mainSpecs } });
  const refused = run(command, hook);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stdout, /pre_spawn_refused.*permit no longer matches/);
  assert.equal(await realpath(workspace.changeDir), workspace.changeDir);
  await assert.rejects(realpath(join(dirname(workspace.changeDir), "archive")), { code: "ENOENT" });
});

test("native Archive refusal needs the matched, positively declined command and approval", async (t) => {
  for (const outcome of ["denied", "cancelled", "unrelated", "unproven", "conflicting start"]) {
    await t.test(outcome, async (caseTest) => {
      const fx = fixture(caseTest, "archive");
      const run = fx.current();
      const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
      fx.runs.save({ ...run, verified: base, synced: base, syncPlan: { destination, inventory: base.mainSpecs,
        baselineDigest: base.mainSpecs, planDigest: base.plan, updates: [], omitted: true, specRulesChecked: true } });
      assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
      assert.equal((await fx.tool("archive_ready")).isError, false);
      const claimed = await fx.tool("archive_claim");
      assert.equal(claimed.isError, false, claimed.content[0].text);
      const claim = fx.assigned().archiveGrant!.claim!;
      const item = { id: "submitted-shell", command: claim.command, cwd: run.workspace.checkout, type: "commandExecution" };
      const subject = { ...item, kind: "command", itemId: item.id, command: outcome === "unrelated" ? "some other command" : item.command };
      const approval = { id: "held-shell", status: "pending", payload: { kind: "approval", subject }, resolution: null };
      fx.state.interaction = approval;
      fx.start();
      await fx.waitForHost(() => fx.current().decision?.interactionId === approval.id);
      assert.equal(fx.assigned().processesSettled, false);
      const terminal = { ...approval, status: outcome === "denied" ? "resolved" : "interrupted",
        resolution: outcome === "denied" ? { decision: "deny" } : null };
      fx.state.archiveEvents = [
        { seq: 2, type: "turn/input/accepted", createdAt: claim.at, data: { clientRequestId: "request" } },
        { seq: 3, type: "system/interaction/lifecycle", createdAt: claim.at + 1, data: { interaction: approval } },
        { seq: 4, type: "system/interaction/lifecycle", createdAt: claim.at + 2, data: { interaction: terminal } },
        ...(outcome === "conflicting start" ? [{ seq: 5, type: "item/started", createdAt: claim.at + 3,
          data: { item: { ...item, status: "pending", approvalStatus: null } } }] : []),
        { seq: 6, type: "item/completed", createdAt: claim.at + 4, data: { item: { ...item, status: "interrupted",
          approvalStatus: outcome === "unproven" ? null : "denied" } } },
        { seq: 7, type: "turn/completed", createdAt: claim.at + 5, data: {} },
      ];
      fx.state.interaction = terminal;
      fx.state.displayStatus = "idle";
      fx.wake(run.id);
      if (outcome === "cancelled" || outcome === "denied") {
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.equal(fx.assigned().archiveGrant?.claim?.observation?.nonLaunch, outcome);
        assert.equal(fx.assigned().processesSettled, true);
      } else {
        await fx.waitForHost(() => fx.current().blocker?.includes("settle-process") === true);
        assert.equal(fx.assigned().archiveGrant?.claim?.observation, undefined);
        assert.equal(fx.assigned().processesSettled, false);
      }
      assert.equal(fx.current().decision?.nativeOutcome, outcome === "denied" ? "denied" : "cancelled");
      assert.equal(fx.state.assignmentSends, 0);
      if (outcome === "conflicting start") {
        assert.equal(fx.assigned().archiveGrant?.claim?.launchConflict, true);
        fx.controls.stop(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "stopping" && !!fx.current().blocker?.includes("settle-process"));
        await fx.reload();
        assert.equal(fx.current().state, "stopping");
        assert.throws(() => fx.runs.start({ ...run, parentId: "competing-checkout" }, { change: "other", brief: "Held checkout" }), /already claims this checkout/);
        const peer = fx.runs.start({ ...run, parentId: "peer-parent", workspace: { ...run.workspace, checkout: "/other",
          changeDir: "/work/openspec/changes/peer" } }, { change: "peer", brief: "Held shared closeout" });
        assert.throws(() => fx.runs.claimCloseout(peer), /holds.*closeout claim/);
        fx.controls.settleProcess(run.parentId, run.id, fx.attempt.id, 1, "Confirmed the conflicting submission and any child have settled.");
        await fx.waitForHost(() => fx.current().state === "stopped");
        fx.runs.claimCloseout(peer);
        assert.ok(fx.runs.start({ ...run, parentId: "competing-checkout" }, { change: "other", brief: "Released checkout" }));
      }
    });
  }
});

test("native Archive approval can admit the original command beyond the next day", async (t) => {
  const now = Date.parse("2026-11-25T23:58:00Z");
  const later = Date.parse("2026-11-28T00:02:00Z");
  for (const mode of ["moved", "occupied", "drift", "cleared witnessed", "cleared unproven", "copied witnessed", "copied unproven", "outside bounds"]) {
    await t.test(mode, async (caseTest) => {
      caseTest.mock.timers.enable({ apis: ["Date"], now });
      const { peer, plan, verified, sync } = await sharedStoreCloseout(caseTest, true);
      const workspace = peer.workspace;
      for (const index of plan.updates.keys()) sync(index);
      const synced = await snapshot(workspace);
      const fx = fixture(caseTest, "archive", true, workspace, synced, "peer");
      const run = fx.current();
      const destination = archiveDestination(workspace, "peer", new Date(later), "UTC");
      const cleared = mode.startsWith("cleared");
      const copied = mode.startsWith("copied");
      const witnessed = mode.endsWith("witnessed");
      const moving = mode !== "occupied" && mode !== "drift";
      const deliver = moving && (mode === "moved" || witnessed);
      if (cleared) await mkdir(destination, { recursive: true });
      fx.state.realCloseout = true;
      fx.state.onSnapshot = ({ workspace, archivePath }) => snapshot(workspace, archivePath);
      fx.runs.save({ ...run, verified, synced, syncPlan: { ...plan, zone: "UTC" } });
      const invoke = (command: string, preload?: string) => spawnSync("/bin/sh", ["-c", command], { cwd: workspace.checkout, encoding: "utf8",
        env: { ...process.env, OPENSPEC_TELEMETRY: "0", ...(preload ? { NODE_OPTIONS: preload } : {}) } });
      assert.equal((await fx.tool("begin", { roots: [workspace.checkout, workspace.planningRoot] })).isError, false);
      const ready = await fx.tool("archive_ready");
      assert.equal(ready.isError, false, ready.content[0].text);
      const text = ready.content[0].text;
      const prepared = invoke(text.slice(text.indexOf("\n\n") + 2));
      assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
      const claim = await fx.tool("archive_claim");
      assert.equal(claim.isError, false, claim.content[0].text);
      const granted = fx.assigned().archiveGrant!;
      assert.equal(granted.claim?.source.occupied.includes(basename(destination)), cleared);
      const id = "delayed-native-approval";
      fx.state.interaction = { id, status: "pending", payload: { kind: "approval" }, resolution: null };
      fx.start();
      await fx.waitForHost(() => fx.current().decision?.interactionId === id);
      caseTest.mock.timers.setTime(later);
      await fx.reload();
      assert.equal(fx.current().state, "running");
      assert.equal(fx.assigned().archiveGrant?.claim?.command, claim.content[0].text);
      assert.equal((await fx.tool("archive_claim")).isError, true);
      const marker = join(destination, "collision.txt");
      if (mode === "occupied") {
        await mkdir(destination, { recursive: true });
        await writeFile(marker, "occupied\n");
      } else if (mode === "drift") {
        await writeFile(join(workspace.changeDir, "tasks.md"), "- [x] A different approved task\n");
      }
      if (cleared) await rm(destination, { recursive: true });
      fx.state.interaction = { ...fx.state.interaction, status: "resolved", resolution: { decision: "allow_once" } };
      const preload = await archiveClock(join(dirname(workspace.checkout), "approval-clock.cjs"), later, later, copied ? `
const fsForCopy = require("node:fs").promises;
const realRename = fsForCopy.rename;
fsForCopy.rename = async (source, destination) => {
  if (source === ${JSON.stringify(workspace.changeDir)} && destination === ${JSON.stringify(destination)}) {
    throw Object.assign(new Error("Fixture forces OpenSpec's copy fallback"), { code: "EXDEV" });
  }
  return realRename(source, destination);
};\n` : "");
      const result = invoke(claim.content[0].text, preload);
      assert.equal((await fx.tool("archive_settled")).isError, false);
      if (moving) {
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.deepEqual(await readdir(dirname(destination)), [basename(destination)]);
        if (copied) assert.notEqual(archiveIdentity(await lstat(destination, { bigint: true })), granted.claim?.source.identity);
        if (witnessed) fx.state.archiveEvents = archiveCommandEvents(claim.content[0].text, workspace.checkout, later, result.stdout, 0, now);
        else if (mode !== "moved") await writeFile(join(granted.setup.scratch, "outcome.json"), result.stdout);
        if (mode === "outside bounds") {
          const afterSettlement = later + 2 * 86_400_000;
          await rename(destination, archiveDestination(workspace, "peer", new Date(afterSettlement), "UTC"));
          caseTest.mock.timers.setTime(afterSettlement);
        }
        await fx.reload();
      } else {
        assert.notEqual(result.status, 0);
        assert.match(result.stdout, mode === "occupied" ? /pre_spawn_refused.*already exists/ : /pre_spawn_refused.*Verification evidence changed/);
        assert.equal(await realpath(workspace.changeDir), workspace.changeDir);
        if (mode === "occupied") assert.equal(await readFile(marker, "utf8"), "occupied\n");
        assert.equal((await fx.tool("result", { kind: "blocked", checks: [], findings: [], liveProcesses: [] })).isError, false);
      }
      fx.state.displayStatus = "idle";
      fx.wake(run.id);
      await fx.waitForHost(() => ["paused", "completed"].includes(fx.current().state));
      assert.equal(fx.current().state, deliver ? "completed" : "paused", fx.current().blocker);
      assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0, deliver ? 1 : 0);
      assert.equal(fx.assigned().archiveGrant?.setup.grantId, granted.setup.grantId);
      assert.equal(fx.state.assignmentSends, 0);
    });
  }
});

test("delivery reconciles the exact Archive result with the host-confirmed move", async (t) => {
  for (const mode of ["saved inline", "saved staged", "refusal"]) {
    const refusal = mode === "refusal";
    await t.test(refusal ? "pre-spawn refusal conflicts with a move" : mode + " pre-upgrade invocation confirms the move after reload", async (caseTest) => {
      const previous = refusal ? undefined : await originalSource(caseTest, mode === "saved staged" ? "ec7f8ef" : "52274ab");
      const workspace = previous ? (await sharedStoreAuthor(caseTest, false, false, { local: true })).workspace : undefined;
      const oldHost = await previous?.old<typeof import("../src/host-evidence.ts")>("host-evidence");
      const receipt = workspace && oldHost ? await oldHost.snapshot(workspace, undefined, undefined, []) : base;
      const fx = fixture(caseTest, "archive", true, workspace, receipt);
      if (previous) {
        if (mode === "saved staged") {
          const run = fx.current();
          fx.runs.save({ ...run, workspace: { ...run.workspace, workerShell: "powershell" } });
        }
        const legacy = await import(pathToFileURL(join(previous.original, "server.ts")).href);
        fx.installPlugin(legacy.default);
      }
      const run = fx.current();
      const destination = join(dirname(run.workspace.changeDir), "archive", "2026-11-25-fixture");
      fx.runs.save({ ...run, verified: receipt, synced: receipt, syncPlan: { destination, inventory: receipt.mainSpecs,
        baselineDigest: receipt.mainSpecs, planDigest: receipt.plan, updates: [], omitted: true, specRulesChecked: true } });
      assert.equal((await fx.tool("begin", { roots: [run.workspace.checkout] })).isError, false);
      assert.equal((await fx.tool("archive_ready")).isError, false);
      assert.equal((await fx.tool("archive_claim")).isError, false);
      const { setup, claim } = fx.assigned().archiveGrant!;
      if (mode === "saved staged") assert.ok(claim!.command.startsWith("@'"));
      const output = refusal
        ? { archiveLauncher: setup.grantId, status: "pre_spawn_refused", message: "The launch permit is invalid." }
        : { archive: { change: run.request.change, archivedAs: basename(destination), path: destination, specsUpdated: false },
          root: { source: "nearest", path: run.workspace.planningRoot } };
      if (workspace) {
        await mkdir(dirname(destination), { recursive: true });
        await rename(workspace.changeDir, destination);
        fx.state.onSnapshot = ({ archivePath, archiveEvidenceVersion }) =>
          snapshot(workspace, archivePath, undefined, undefined, archiveEvidenceVersion);
      }
      fx.state.archive = destination;
      fx.state.archiveEvents = archiveCommandEvents(claim!.command, run.workspace.checkout, claim!.at, JSON.stringify(output), refusal ? 1 : 0);
      fx.state.displayStatus = "idle";
      await fx.reload();
      await fx.waitForHost(() => fx.current().state === (refusal ? "paused" : "completed"));
      assert.equal(fx.assigned().archiveGrant?.claim?.observation?.childSettled, true);
      assert.equal(fx.current().archivePath, refusal ? undefined : destination);
      assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0, refusal ? 0 : 1);
      if (refusal) assert.match(fx.current().blocker ?? "", /conflicts with the exact Archive command's recorded refusal/);
    });
  }
});

test("an interrupted Windows preparation stays owned until Stop and cleanup after reload", async (t) => {
  const workspace = { checkout: "C:\\worker", planningRoot: "C:\\worker", changeDir: "C:\\worker\\openspec\\changes\\fixture" };
  const fx = fixture(t, "archive", true, workspace);
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan: {
    destination: "/archive", inventory: base.mainSpecs, baselineDigest: base.mainSpecs, planDigest: base.plan,
    updates: [], omitted: true, specRulesChecked: true,
  } });
  assert.equal((await fx.tool("begin", { roots: [workspace.checkout] })).isError, false);
  const staged = barrier();
  fx.state.onPayloadStaged = async () => {
    assert.equal(fx.assigned().workerPayloads?.length, 1);
    await staged.wait();
    throw new Error("Lost preparation acknowledgement");
  };
  const preparing = fx.tool("archive_ready");
  await staged.reached();
  const file = fx.state.payloadFiles[0];
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  try {
    await fx.waitForHost(() => fx.state.displayStatus === "idle");
    assert.equal(fx.current().state, "stopping");
    assert.ok((await lstat(file)).isFile());
  } finally {
    staged.release();
  }
  assert.match((await preparing).content[0].text, /Lost preparation acknowledgement/);
  assert.equal(fx.assigned().archiveGrant, undefined);
  await fx.reload();
  await fx.waitForHost(() => fx.current().state === "stopped");
  assert.equal(fx.assigned().workerPayloads, undefined);
  await assert.rejects(lstat(dirname(file)), { code: "ENOENT" });
});

test("Stop preserves both claims through pending approval, cleanup failure, and late child settlement", async (t) => {
  const workspace: Workspace = { checkout: "/work", planningRoot: "/work", changeDir: "/work/openspec/changes/fixture", workerShell: "powershell" };
  const fx = fixture(t, "archive", true, workspace);
  const run = fx.current();
  const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
  fx.runs.save({ ...run, verified: base, synced: base, syncPlan: { destination, inventory: base.mainSpecs,
    baselineDigest: base.mainSpecs, planDigest: base.plan, updates: [], omitted: true, specRulesChecked: true } });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  const launch = await fx.tool("archive_claim");
  assert.equal(launch.isError, false);
  const staged = fx.state.payloadFiles.at(-1)!;
  const bytes = await readFile(staged);
  const otherId = randomUUID();
  const otherFile = stageWorkerPayload(tmpdir(), workspace, otherId, "process.exitCode = 42;");
  t.after(() => cleanWorkerPayload(tmpdir(), workspace, otherId));
  const peer = fx.runs.start({ ...run, parentId: "peer-parent", workspace: { ...run.workspace, checkout: "/other",
    changeDir: "/work/openspec/changes/peer" } }, { change: "peer", brief: "Competing closeout" });
  fx.runs.save({ ...peer, state: "paused" });
  const held = () => {
    assert.throws(() => fx.runs.claimCloseout(peer), /holds.*closeout claim/);
    assert.throws(() => fx.runs.start({ ...run, parentId: "peer-checkout" }, { change: "new", brief: "Same checkout" }), /already claims this checkout/);
  };
  fx.state.interaction = { id: "pending-shell", status: "pending", resolution: null, payload: { kind: "approval" } };
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  await fx.waitForHost(() => fx.current().blocker?.includes("BB interactions") === true);
  held();
  await fx.reload();
  assert.equal(fx.current().state, "stopping");
  const claim = fx.assigned().archiveGrant!.claim!;
  assert.equal(claim.command, launch.content[0].text);
  assert.deepEqual(await readFile(staged), bytes);
  fx.state.livePids.add(45321);
  fx.state.archiveEvents = archiveCommandEvents(claim.command, run.workspace.checkout, claim.at, "", 137);
  fx.state.interaction = { ...fx.state.interaction, status: "interrupted" };
  fx.wake(run.id);
  await fx.waitForHost(() => fx.current().blocker?.includes("settle-process") === true);
  assert.equal(fx.assigned().archiveGrant?.claim?.observation?.interrupted, true);
  assert.equal(fx.assigned().processesSettled, false);
  await fx.reload();
  held();
  assert.equal(fx.current().state, "stopping");
  assert.equal((await fx.tool("settlement", { liveProcesses: ["pid:45321 OpenSpec child outlived its launcher"] })).isError, false);
  fx.controls.settleProcess(run.parentId, run.id, fx.attempt.id, 1, "The shell can no longer start the launcher; the reported PID accounts for its child.");
  await fx.waitForHost(() => fx.state.processProbes.some((pids) => pids.includes(45321)));
  assert.equal(fx.current().state, "stopping");
  held();
  fx.state.retireError = "Permit retirement temporarily failed.";
  fx.state.livePids.delete(45321);
  fx.wake(run.id);
  await fx.waitForHost(() => fx.current().blocker?.includes(fx.state.retireError) === true);
  held();
  const retiring = barrier();
  fx.state.onRetire = async () => {
    await retiring.wait();
    throw new Error("Retirement acknowledgement was lost during reload.");
  };
  fx.state.retireError = "";
  fx.wake(run.id);
  await retiring.reached();
  held();
  const reload = fx.reload(() => { fx.state.onRetire = async () => "started"; });
  retiring.release();
  await reload;
  await fx.waitForHost(() => fx.current().state === "stopped");
  assert.equal(fx.assigned().archiveGrant?.claim?.invalidated, "started");
  for (const file of fx.state.payloadFiles) await assert.rejects(lstat(dirname(file)), { code: "ENOENT" });
  const replay = runStagedCommand(claim.command);
  assert.equal(replay.status, 1);
  assert.match(replay.stdout, /pre_spawn_refused.*ENOENT/);
  assert.equal(await readFile(otherFile, "utf8"), "process.exitCode = 42;");
  fx.runs.claimCloseout(peer);
  assert.ok(fx.runs.start({ ...run, parentId: "peer-checkout" }, { change: "new", brief: "Released checkout" }));
});

test("retiring a bound permit prevents replay even after setup reuses the scratch paths", async (t) => {
  const { peer } = await sharedStoreCloseout(t);
  const workspace = peer.workspace;
  const setup = await prepareArchiveSetup(workspace, randomUUID());
  t.after(() => rm(setup.scratch, { recursive: true, force: true }));
  const run = (command: string) => spawnSync("/bin/sh", ["-c", command], { cwd: workspace.checkout, encoding: "utf8", env: process.env });
  const prepare = archiveSetupCommand(workspace, "peer", "UTC", setup);
  const attempt = run(prepare);
  assert.equal(attempt.status, 0, attempt.stdout + attempt.stderr);
  const binding = await readArchiveBinding(workspace, setup);
  const active = await snapshot(workspace);
  const command = archiveCommand(workspace, "peer", "UTC", setup, { binding, verified: active, mainSpecs: active.mainSpecs,
    plan: { updates: [], inventory: active.mainSpecs } });
  assert.equal(await retireArchivePermit(workspace, setup, binding), "retired");
  assert.equal(await retireArchivePermit(workspace, setup, binding), "retired");
  assert.notEqual(run(prepare).status, 0);
  assert.match(run(command).stdout, /pre_spawn_refused/);
  await rm(setup.scratch, { recursive: true });
  assert.match(run(command).stdout, /pre_spawn_refused/);
  assert.equal(run(prepare).status, 0);
  const replacement = await readArchiveBinding(workspace, setup);
  assert.notEqual(replacement.value, binding.value);
  const recycled = { ...replacement, value: binding.value };
  const recycledCommand = archiveCommand(workspace, "peer", "UTC", setup, { binding: recycled, verified: active, mainSpecs: active.mainSpecs,
    plan: { updates: [], inventory: active.mainSpecs } });
  assert.match(run(recycledCommand).stdout, /pre_spawn_refused.*permit no longer matches/);
  await assert.rejects(retireArchivePermit(workspace, setup, recycled), /replacement Archive permit/);
  assert.deepEqual(await readArchiveBinding(workspace, setup), replacement);
  await rename(join(setup.scratch, "permit.json"), join(setup.scratch, "started.json"));
  assert.equal(await retireArchivePermit(workspace, setup, replacement), "started");
  const fresh = await prepareArchiveSetup(workspace, randomUUID());
  t.after(() => rm(fresh.scratch, { recursive: true, force: true }));
  assert.equal(run(archiveSetupCommand(workspace, "peer", "UTC", fresh)).status, 0);
  const freshBinding = await readArchiveBinding(workspace, fresh);
  assert.notEqual(freshBinding.value, binding.value);
  assert.match(run(command).stdout, /pre_spawn_refused/);
  assert.deepEqual(await readArchiveBinding(workspace, fresh), freshBinding);
  assert.equal(await realpath(workspace.changeDir), workspace.changeDir);
  await assert.rejects(realpath(join(dirname(workspace.changeDir), "archive")), { code: "ENOENT" });
});

test("Stop preserves a replacement captured during retirement and holds both claims", async (t) => {
  const fx = fixture(t, "archive");
  const run = fx.current();
  const destination = "/work/openspec/changes/archive/2026-11-25-fixture";
  fx.runs.save({ ...run, verified: base, synced: base, syncPlan: { destination, inventory: base.mainSpecs,
    baselineDigest: base.mainSpecs, planDigest: base.plan, updates: [], omitted: true, specRulesChecked: true } });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("archive_ready")).isError, false);
  assert.equal((await fx.tool("archive_claim")).isError, false);
  const grant = fx.assigned().archiveGrant!;
  const setup = await prepareArchiveSetup(run.workspace, grant.setup.grantId);
  await mkdir(setup.scratch, { mode: 0o700 });
  t.after(() => rm(setup.scratch, { recursive: true, force: true }));
  const permit = join(setup.scratch, "permit.json");
  const original = JSON.stringify({ grantId: setup.grantId, value: randomUUID() });
  const replacement = JSON.stringify({ grantId: setup.grantId, value: randomUUID() });
  await writeFile(permit, original);
  const binding = await readArchiveBinding(run.workspace, setup);
  fx.runs.saveAttempt({ ...fx.assigned(), archiveGrant: { ...grant, setup, claim: { ...grant.claim!, binding } } });
  fx.state.onRetire = () => retireArchivePermit(run.workspace, setup, binding);
  let captured: string | undefined;
  const renameFile = fs.rename;
  t.mock.method(fs, "rename", async (...[from, to]: Parameters<typeof renameFile>) => {
    if (from === permit && !captured) {
      captured = String(to);
      await renameFile(permit, join(setup.scratch, "saved-original.json"));
      await writeFile(permit, replacement, { flag: "wx" });
    }
    return renameFile(from, to);
  });
  assert.equal((await fx.tool("archive_settled")).isError, false);
  fx.controls.stop(run.parentId, run.id);
  fx.start();
  await fx.waitForHost(() => fx.current().blocker?.includes("replacement Archive permit") === true);
  assert.ok(captured);
  assert.equal(await readFile(captured, "utf8"), replacement);
  assert.equal(await readFile(join(setup.scratch, "saved-original.json"), "utf8"), original);
  assert.equal(fx.assigned().archiveGrant?.claim?.invalidated, undefined);
  await fx.reload();
  await assert.rejects(retireArchivePermit(run.workspace, setup, binding), /replacement Archive permit/);
  assert.equal(fx.current().state, "stopping");
  assert.throws(() => fx.runs.start({ ...run, parentId: "competing-checkout" }, { change: "other", brief: "Held checkout" }), /already claims this checkout/);
  const peer = fx.runs.start({ ...run, parentId: "peer-parent", workspace: { ...run.workspace, checkout: "/other",
    changeDir: "/work/openspec/changes/peer" } }, { change: "peer", brief: "Held shared closeout" });
  assert.throws(() => fx.runs.claimCloseout(peer), /holds.*closeout claim/);
  await rename(captured, join(setup.scratch, "saved-replacement.json"));
  await assert.rejects(retireArchivePermit(run.workspace, setup, binding), /identity could not be confirmed/);
  assert.equal(await readFile(join(setup.scratch, "saved-replacement.json"), "utf8"), replacement);
});

test("Resume retries supported pre-move refusals only with the original approved inputs", async (t) => {
  const now = Date.parse("2026-11-25T23:59:59Z");
  const tomorrow = now + 2000;
  for (const mode of ["root mismatch", "launcher refusal", "archive_target_exists", "archive_validation_failed", "archive_tasks_incomplete", "unclassified"]) {
    await t.test(mode, async (caseTest) => {
      caseTest.mock.timers.enable({ apis: ["Date"], now });
      const { peer, plan, verified, sync } = await sharedStoreCloseout(caseTest, true);
      const workspace = peer.workspace;
      for (const index of plan.updates.keys()) sync(index);
      const synced = await snapshot(workspace);
      const fx = fixture(caseTest, "archive", true, workspace, synced, "peer");
      const run = fx.current();
      fx.state.onSnapshot = ({ workspace, archivePath }) => snapshot(workspace, archivePath);
      fx.state.realCloseout = true;
      fx.state.acceptAssignments = true;
      fx.runs.save({ ...run, verified, synced, syncPlan: { ...plan, zone: "UTC" } });
      const originalVerified = fx.current().verified;
      const originalSynced = fx.current().synced;
      const invoke = (command: string, preload?: string) => spawnSync("/bin/sh", ["-c", command], { cwd: workspace.checkout, encoding: "utf8",
        env: { ...process.env, OPENSPEC_TELEMETRY: "0", ...(preload ? { NODE_OPTIONS: preload } : {}) } });
      const ready = async (attempt = fx.attempt.id) => {
        const began = await fx.tool("begin", { attempt, roots: [workspace.checkout, workspace.planningRoot] });
        assert.equal(began.isError, false, began.content[0].text);
        const response = await fx.tool("archive_ready", { attempt });
        assert.equal(response.isError, false, response.content[0].text);
        const script = response.content[0].text;
        return script.slice(script.indexOf("\n\n") + 2);
      };
      const setup = await ready();
      const grant = fx.assigned().archiveGrant!;
      const tasks = join(workspace.changeDir, "tasks.md");
      const completed = await readFile(tasks, "utf8");
      const storeFile = join(process.env.XDG_DATA_HOME!, "openspec", "stores", "registry.yaml");
      const originalStore = await readFile(storeFile, "utf8");
      if (mode === "root mismatch") {
        const other = join(dirname(workspace.checkout), "remapped");
        await cp(workspace.planningRoot, other, { recursive: true });
        await writeFile(storeFile, JSON.stringify({ version: 1, stores: { [workspace.store!]: { backend: { type: "git", local_path: other } } } }));
        const refused = invoke(setup);
        assert.notEqual(refused.status, 0);
        assert.match(refused.stderr, /pinned checkout, planning root and active change/);
        assert.equal((await fx.tool("archive_claim")).isError, true);
        await writeFile(storeFile, originalStore);
      } else {
        const prepared = invoke(setup);
        assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
        const claim = await fx.tool("archive_claim");
        assert.equal(claim.isError, false, claim.content[0].text);
        const date = mode === "archive_target_exists" ? tomorrow : now;
        const destination = archiveDestination(workspace, "peer", new Date(date), "UTC");
        const collision = mode === "archive_target_exists" || mode === "launcher refusal";
        if (collision) {
          await mkdir(destination, { recursive: true });
          await writeFile(join(destination, "occupied"), "Existing archive\n");
        }
        const alteredPath = mode === "archive_tasks_incomplete" ? tasks : plan.updates[0].delta;
        const alteredText = mode === "archive_tasks_incomplete" ? completed.replace("[x]", "[ ]") :
          "## ADDED Requirements\n\n### Requirement: Invalid fixture\nNo scenario.\n";
        const alterRead = mode === "archive_tasks_incomplete" || mode === "archive_validation_failed";
        const preload = await archiveClock(join(dirname(workspace.checkout), "refusal-clock.cjs"), now, date, alterRead ? `
if (process.argv[2] === "archive") {
  const fs = require("node:fs").promises;
  const read = fs.readFile;
  fs.readFile = (path, ...options) => path === ${JSON.stringify(alteredPath)} ? Promise.resolve(${JSON.stringify(alteredText)}) : read(path, ...options);
}
` : "");
        if (mode === "unclassified") {
          assert.equal((await fx.tool("archive_settled")).isError, false);
        } else {
          const refused = invoke(claim.content[0].text, preload);
          assert.notEqual(refused.status, 0, refused.stdout);
          assert.match(refused.stdout, new RegExp(mode === "launcher refusal" ? "pre_spawn_refused" : mode));
          fx.state.archiveEvents = archiveCommandEvents(claim.content[0].text, workspace.checkout, now, refused.stdout, refused.status!);
        }
        if (collision) {
          assert.equal(await readFile(join(destination, "occupied"), "utf8"), "Existing archive\n");
          await rm(destination, { recursive: true });
        }
        assert.equal(await readFile(tasks, "utf8"), completed);
      }
      assert.equal((await fx.tool("result", { kind: "blocked", checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.state.displayStatus = "idle";
      fx.start();
      await fx.waitForHost(() => fx.current().state === "paused");
      if (mode === "root mismatch") assert.equal(fx.assigned().archiveGrant?.revoked, true);
      if (mode === "archive_tasks_incomplete") await writeFile(tasks, `${completed}\nReviewed a different completed plan.\n`);
      fx.controls.resume(run.parentId, run.id);
      await fx.waitForHost(() => fx.state.assignmentSends !== 0 || fx.current().state === "paused");
      if (mode === "archive_tasks_incomplete" || mode === "unclassified") {
        assert.equal(fx.state.assignmentSends, 0);
        assert.match(fx.current().blocker ?? "", mode === "unclassified" ? /remains unproven/ : /Verification evidence changed/);
        assert.equal(fx.runs.attempts(run.id).length, 1);
        assert.deepEqual(fx.current().verified, originalVerified);
        assert.deepEqual(fx.current().synced, originalSynced);
        assert.equal(fx.runs.syncWrite(run.id), null);
        return;
      }
      const retry = fx.current().attemptId!;
      assert.notEqual(retry, fx.attempt.id);
      fx.state.archiveEvents = [];
      const prepared = invoke(await ready(retry));
      assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
      const claim = await fx.tool("archive_claim", { attempt: retry });
      assert.equal(claim.isError, false, claim.content[0].text);
      assert.notEqual(fx.runs.getAttempt(retry)?.archiveGrant?.setup.grantId, grant.setup.grantId);
      const preload = await archiveClock(join(dirname(workspace.checkout), "retry-clock.cjs"), now);
      const archived = invoke(claim.content[0].text, preload);
      assert.equal(archived.status, 0, archived.stdout + archived.stderr);
      assert.equal((await fx.tool("archive_settled", { attempt: retry })).isError, false);
      fx.state.displayStatus = "idle";
      fx.wake(run.id);
      await fx.waitForHost(() => ["paused", "completed"].includes(fx.current().state));
      assert.equal(fx.current().state, "completed", fx.current().blocker);
      assert.deepEqual(await readdir(dirname(fx.current().archivePath!)), [basename(fx.current().archivePath!)]);
      assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length, 1);
      assert.deepEqual(fx.current().verified, originalVerified);
      assert.deepEqual(fx.current().synced, originalSynced);
      assert.equal(fx.state.assignmentSends, 1);
    });
  }
});

async function originalSource(t: TestContext, revision: string) {
  const original = await realpath(await mkdtemp(join(tmpdir(), `bb-loop-${revision}-`)));
  t.after(() => rm(original, { recursive: true, force: true }));
  const repository = fileURLToPath(new URL("..", import.meta.url));
  const files = spawnSync("git", ["archive", revision, "src", "server.ts"], { cwd: repository });
  assert.equal(files.status, 0, files.stderr.toString());
  const unpacked = spawnSync("tar", ["-xf", "-"], { cwd: original, input: files.stdout });
  assert.equal(unpacked.status, 0, unpacked.stderr.toString());
  await writeFile(join(original, "package.json"), '{"type":"module"}\n');
  await symlink(join(repository, "node_modules"), join(original, "node_modules"), "junction");
  const old = async <T>(module: string): Promise<T> => import(pathToFileURL(join(original, "src", `${module}.ts`)).href);
  return { original, old };
}

async function originalV3(t: TestContext) {
  const { original, old } = await originalSource(t, "8946ac2");
  const [{ snapshot, readTree }, { prepareSync }, { syncFileProgram }, { openRuns }, { assignment }] = await Promise.all([
    old<typeof import("../src/host-evidence.ts")>("host-evidence"), old<typeof import("../src/host-closeout.ts")>("host-closeout"),
    old<typeof import("../src/sync-write.ts")>("sync-write"), old<typeof import("../src/runs.ts")>("runs"),
    old<typeof import("../src/assignment.ts")>("assignment"),
  ]);
  return { original, snapshot, readTree, prepareSync, syncFileProgram, openRuns, assignment };
}

test("persisted v3 Archive fixtures use the original 8946ac2 reader, writer, and run store", async (t) => {
  const legacy = await originalV3(t);
  for (const layout of ["stock same-worktree", "self-contained specs Git repository", "explicit v3 mode proof", "wrong explicit v3 mode"] as const) {
    await t.test(layout, async (caseTest) => {
      const nested = layout !== "stock same-worktree";
      const explicitMode = layout === "explicit v3 mode proof";
      const wrongMode = layout === "wrong explicit v3 mode";
      const rewriteMode = explicitMode ? 0o600 : 0o640;
      const { peer } = await sharedStoreCloseout(caseTest, true);
      const workspace = { ...peer.workspace, checkout: peer.workspace.planningRoot, store: undefined };
      const specs = join(workspace.planningRoot, "openspec", "specs");
      const delta = join(workspace.changeDir, "specs", "first", "spec.md");
      const originalDelta = await readFile(delta, "utf8");
      const rewrite = join(specs, "first", "spec.md");
      await mkdir(dirname(rewrite));
      await writeFile(rewrite, "# first Specification\n\n## Purpose\n\nExercise preservation of original evidence when an existing capability is rewritten.\n\n## Requirements\n\n" +
        originalDelta.split("\n\n").slice(1).join("\n\n").replace("provide the fixture capability", "provide the original capability"));
      await chmod(rewrite, rewriteMode);
      await writeFile(delta, originalDelta.replace("ADDED Requirements", "MODIFIED Requirements"));
      if (nested) {
        await command("git", ["init", "-q"], specs);
        await command("git", ["add", "--", "first/spec.md"], specs);
      }
      const verified = await legacy.snapshot(workspace);
      const verifyTree = JSON.stringify(await legacy.readTree(specs));
      const localBlob = (bytes: string) => {
        const stored = spawnSync("git", ["hash-object", "-w", "--stdin"], { cwd: workspace.checkout, input: bytes, encoding: "utf8" });
        assert.equal(stored.status, 0, stored.stderr);
        return stored.stdout.trim();
      };
      const source = explicitMode ? `git-blob:${localBlob(verifyTree)}` : undefined;
      const wrongSource = explicitMode ? `git-blob:${localBlob("[]")}` : undefined;
      const plan = await legacy.prepareSync(workspace, "peer", verified);
      assert.ok(plan);
      assert.equal(verified.version, 3);
      assert.ok(plan.updates.every(({ baselineMode, creationMode }) => baselineMode === undefined && creationMode === undefined));
      for (const update of plan.updates) {
        const child: SpawnSyncReturns<string> = spawnSync(process.execPath, [], { encoding: "utf8", input: "process.umask(0o027);\n" +
          legacy.syncFileProgram(workspace, "peer", update.path, verified, plan, randomUUID()) });
        assert.equal(child.status, 0, child.stderr);
        assert.equal((await lstat(update.path)).mode & 0o777, update.path === rewrite ? rewriteMode : 0o640);
      }
      const synced = await legacy.snapshot(workspace);
      const path = join(legacy.original, `${randomUUID()}.sqlite`);
      const db = new Database(path);
      const oldRuns = legacy.openRuns(db);
      const run = { ...oldRuns.start({ parentId: "parent", projectId: "project", environmentId: "env", hostId: "host", providerId: "codex", workspace },
        { change: "peer", brief: explicitMode ? "`openspec/specs/first/spec.md` must have mode `0600`." :
          wrongMode ? "Require `0600` for `openspec/specs/first/spec.md`." : "Deliver the original two fixture capabilities" }),
        phase: "archive" as const, verified, synced, syncPlan: plan };
      const work = { ...legacy.assignment(run, synced), state: "acknowledged" as const, requestId: "request", clearedRequest: "request", clearedSequence: 2 };
      oldRuns.bindWorker(run.id, work.role, "worker");
      oldRuns.claimCloseout(run);
      oldRuns.saveAttempt(work);
      const started = Date.now();
      const moved = JSON.parse(await command("openspec", ["archive", "peer", "--skip-specs", "--json"], workspace.checkout));
      assert.equal(moved.archive.path, plan.destination);
      oldRuns.save({ ...run, attemptId: work.id, archiveStarted: started, archivePath: moved.archive.path });
      db.close();
      const fx = fixture(caseTest, "archive", true, workspace, synced, "peer", { db: new Database(path), id: run.id });
      fx.state.realCloseout = true;
      fx.state.onSnapshot = ({ workspace, archivePath, archiveEvidenceVersion }) => snapshot(workspace, archivePath, undefined, undefined, archiveEvidenceVersion);
      fx.state.displayStatus = "idle";
      fx.controls.stop(run.parentId, run.id);
      fx.start();
      await fx.waitForHost(() => fx.current().state === "stopped");
      await fx.reload();
      const driftFile = join(workspace.checkout, "implementation-drift.txt");
      if (nested && !explicitMode && !wrongMode) await writeFile(driftFile, "Unapproved file\n");
      fx.controls.resume(run.parentId, run.id);
      await fx.waitForHost(() => fx.current().state === "paused" || fx.current().state === "completed");
      if (wrongMode) {
        assert.match(fx.current().blocker ?? "", /approved v3 permission mode differs/);
        assert.equal((await lstat(rewrite)).mode & 0o777, 0o640);
      } else if (nested && !explicitMode) {
        assert.match(fx.current().blocker ?? "", /does not match.*version 3/);
        await rm(driftFile);
        const spec = await readFile(rewrite);
        await writeFile(rewrite, "An independent main spec edit\n");
        await assert.rejects(checkArchiveV3(workspace, plan.destination, run.request.brief, plan, verified, synced, undefined, false), /contents or permissions/);
        await writeFile(rewrite, spec);
        fx.state.onArchiveV3 = (validate) => validate ? chmod(rewrite, 0o644) : undefined;
        fx.controls.resume(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.match(fx.current().blocker ?? "", /Delivery evidence changed|permissions differ/);
        await chmod(rewrite, 0o640);
        // Inject after the final historical validation, when the directory inventory is still empty.
        fx.state.onArchiveV3 = (validate) => validate ? undefined : mkdir(workspace.changeDir);
        fx.controls.resume(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.match(fx.current().blocker ?? "", /active change path reappeared/);
        assert.equal(fx.current().archivePath, plan.destination);
        assert.ok(JSON.parse(fx.runs.archiveClaimOwners(run)).every((id: string) => id === run.id));
        assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));
        await rm(workspace.changeDir, { recursive: true });
        fx.state.onArchiveV3 = undefined;
        fx.controls.resume(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "completed");
      } else if (explicitMode) {
        const gap = fx.current().archiveGaps?.find(({ kind }) => kind === "verify-mode")!;
        assert.equal(gap?.path, rewrite, fx.current().blocker);
        assert.equal(gap.source, "git-blob");
        fx.controls.stop(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "stopped");
        await fx.reload();
        const submit = (reference = source!) => fx.controls.reconcileArchive(run.parentId, run.id, gap.id, reference);
        await assert.rejects(submit(wrongSource), /does not match the saved v3 Verify-tree digest/);
        const checking = barrier();
        fx.state.onVerifyTree = checking.wait;
        const stale = assert.rejects(submit(), /changed while checking/);
        await checking.reached();
        fx.controls.resume(run.parentId, run.id);
        checking.release();
        await stale;
        fx.state.onVerifyTree = undefined;
        await fx.waitForHost(() => fx.current().state === "paused");
        assert.equal(fx.current().archiveGaps?.find(({ id }) => id === gap.id)?.reference, undefined);
        fx.controls.stop(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "stopped");
        await submit();
        const checked = fx.current().archiveGaps?.find(({ id }) => id === gap.id);
        assert.equal(checked?.reference, source);
        assert.equal(checked?.revision, 1);
        await submit();
        assert.equal(fx.current().state, "stopped");
        fx.controls.resume(run.parentId, run.id);
        await fx.waitForHost(() => fx.current().state === "completed");
        await submit();
        assert.equal(fx.current().archiveGaps?.find(({ id }) => id === gap.id)?.revision, 1);
      }
      assert.equal(fx.current().archivePath, plan.destination);
      assert.deepEqual(fx.current().verified, verified);
      assert.deepEqual(fx.current().synced, synced);
      assert.equal(fx.state.assignmentSends, 0);
      const delivered = nested && !wrongMode;
      assert.equal(fx.current().state, delivered ? "completed" : "paused", fx.current().blocker);
      assert.equal(fx.current().reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0, delivered ? 1 : 0);
      if (!nested) assert.match(fx.current().blocker ?? "", /historically owned main specs/);
    });
  }
});

test("read-only v3 delivery checks authentic omission, retirement, and already-synced plans", async (t) => {
  const legacy = await originalV3(t);
  for (const mode of ["omission", "retirement", "already synced"] as const) {
    await t.test(mode, async (caseTest) => {
      const { peer } = await sharedStoreCloseout(caseTest, true);
      const workspace = { ...peer.workspace, checkout: peer.workspace.planningRoot, store: undefined };
      const specs = join(workspace.planningRoot, "openspec", "specs");
      await command("git", ["init", "-q"], specs);
      const config = join(workspace.changeDir, ".openspec.yaml");
      const delta = join(workspace.changeDir, "specs");
      const executeSync = (verified: Evidence, plan: SyncPlan) => {
        for (const update of plan.updates) {
          const result: SpawnSyncReturns<string> = spawnSync(process.execPath, [], { encoding: "utf8",
            input: legacy.syncFileProgram(workspace, "peer", update.path, verified, plan, randomUUID()) });
          assert.equal(result.status, 0, result.stderr);
        }
      };
      const seed = await legacy.snapshot(workspace);
      const seedPlan = await legacy.prepareSync(workspace, "peer", seed);
      assert.ok(seedPlan);
      executeSync(seed, seedPlan);
      await command("git", ["add", "--", "."], specs);
      if (mode === "omission") {
        await rm(delta, { recursive: true });
        await writeFile(config, "schema: spec-driven\nskip_specs: true\n");
      } else if (mode === "retirement") {
        await rm(join(delta, "second"), { recursive: true });
        await writeFile(join(delta, "first", "spec.md"), "## REMOVED Requirements\n\n### Requirement: first\n");
        await writeFile(config, "schema: spec-driven\nretire_capabilities: true\n");
      }
      const verified = await legacy.snapshot(workspace);
      const plan = await legacy.prepareSync(workspace, "peer", verified);
      assert.ok(plan);
      if (mode === "omission") assert.equal(plan.omitted, true);
      else if (mode === "retirement") assert.ok(plan.updates.some(({ expected }) => expected === null));
      else assert.ok(plan.updates.length && plan.updates.every(({ expected, baseline }) => expected === baseline));
      if (mode === "retirement") executeSync(verified, plan);
      const synced = await legacy.snapshot(workspace);
      const moved = JSON.parse(await command("openspec", ["archive", "peer", "--skip-specs", "--json"], workspace.checkout));
      assert.equal(await checkArchiveV3(workspace, moved.archive.path, "Retain the approved Sync outcome.", plan, verified, synced, undefined, true), null);
      assert.equal((await legacy.snapshot(workspace, moved.archive.path)).full, synced.full);
    });
  }
});

test("v3 Git ownership gaps identify the actual specs worktree and historical checkpoint", async (t) => {
  const legacy = await originalV3(t);
  for (const layout of ["hidden worktree", "external index", "plain store", "staged between checkpoints", "unrelated implementation staging"]) {
    await t.test(layout, async (caseTest) => {
      const root = await realpath(await mkdtemp(join(tmpdir(), "bb-loop-v3-owner-")));
      caseTest.after(() => rm(root, { recursive: true, force: true }));
      const checkout = join(root, "implementation");
      const planningRoot = layout === "plain store" ? join(root, "store") : checkout;
      const openspec = join(planningRoot, "openspec");
      const specs = join(openspec, "specs");
      const archive = join(openspec, "changes", "archive", "2026-11-25-peer");
      const workspace = { checkout, planningRoot, changeDir: join(openspec, "changes", "peer") };
      await mkdir(checkout, { recursive: true });
      await mkdir(join(specs, "example"), { recursive: true });
      await mkdir(archive, { recursive: true });
      const spec = join(specs, "example", "spec.md");
      await writeFile(spec, "Original main spec\n");
      await command("git", ["init", "-q"], checkout);
      if (layout !== "plain store") {
        const owner = layout === "hidden worktree" ? openspec : specs;
        await command("git", ["init", "-q"], owner);
        await command("git", ["add", "--", spec], owner);
      }
      const verified = await legacy.snapshot(workspace, archive);
      if (layout === "staged between checkpoints") {
        await writeFile(spec, "Unexpected staged input\n");
        await command("git", ["add", "--", spec], specs);
        await writeFile(spec, "Original main spec\n");
      }
      const synced = await legacy.snapshot(workspace, archive);
      const plan = { destination: archive, baselineDigest: verified.mainSpecs, planDigest: verified.plan, inventory: verified.mainSpecs,
        updates: [], omitted: false, specRulesChecked: true as const };
      if (layout === "unrelated implementation staging") {
        await writeFile(join(checkout, "implementation.ts"), "// independent edit\n");
        await command("git", ["add", "--", "implementation.ts"], checkout);
      }
      if (layout === "external index") {
        const before = process.env.GIT_INDEX_FILE;
        process.env.GIT_INDEX_FILE = join(root, "external.index");
        caseTest.after(() => { if (before === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = before; });
        await cp(join(specs, ".git", "index"), process.env.GIT_INDEX_FILE);
      }
      const check = () => checkArchiveV3(workspace, archive, "Check the original specs owner.", plan, verified, synced, undefined, false);
      if (layout === "unrelated implementation staging") {
        await assert.rejects(check(), /implementation index differs/);
        return;
      }
      const gap = await check();
      assert.ok(gap);
      assert.equal(gap.checkpoint, "Verify and post-Sync");
      if (layout === "external index") assert.equal(gap.path, process.env.GIT_INDEX_FILE);
      if (layout === "hidden worktree") assert.equal(gap.path, openspec);
      if (layout === "plain store") assert.match(gap.detail, /historical absence/);
      if (layout === "staged between checkpoints") assert.match(gap.detail, /changed between Verify and post-Sync/);
      assert.equal(gap.source, undefined);
    });
  }
});

test("post-move delivery checks both staged paths and reconfirms the recorded archive", async (t) => {
  const { old } = await originalSource(t, "44b9877");
  const v6 = await old<typeof import("../src/host-evidence.ts")>("host-evidence");
  for (const [version, nested] of [[6, false], [6, true], [evidenceVersion, false], [evidenceVersion, true]] as const) {
    await t.test(`evidence version ${version}${nested ? ", nested change and archive repositories" : ""}`, async (c) => {
      const { peer, plan } = await sharedStoreCloseout(c, true);
      const workspace = peer.workspace;
      const { changeDir, planningRoot } = workspace;
      const activeTask = join(changeDir, "tasks.md");
      const archiveTask = join(plan.destination, "tasks.md");
      const activeRepo = nested ? dirname(changeDir) : planningRoot;
      const archiveRepo = nested ? dirname(plan.destination) : planningRoot;
      const git = (args: string[], repo = activeRepo) => command("git", args, repo);
      await git(["add", "--", activeTask], planningRoot);
      if (nested) {
        await mkdir(archiveRepo, { recursive: true });
        for (const repo of [activeRepo, archiveRepo]) await command("git", ["init", "-q"], repo);
        await git(["add", "--", activeTask]);
      }
      const blob = (await git(["hash-object", activeTask])).trim();
      const capture = version === 6 ? v6.snapshot : snapshot;
      const verified = await capture(workspace, undefined, undefined, []);
      for (const update of plan.updates) {
        await mkdir(dirname(update.path), { recursive: true });
        await writeFile(update.path, update.expected!, { mode: update.creationMode });
      }
      const synced = await capture(workspace);
      const fx = fixture(c, "archive", true, workspace, synced, "peer");
      const archiveStarted = Date.now();
      await mkdir(dirname(plan.destination), { recursive: true });
      await rename(changeDir, plan.destination);
      fx.runs.claimCloseout(fx.run);
      const claims = fx.runs.archiveClaimOwners(fx.run);
      fx.runs.save({ ...fx.current(), verified, synced, syncPlan: plan, archiveStarted, archiveAttemptId: fx.attempt.id });
      fx.state.displayStatus = "idle";
      fx.state.realCloseout = true;
      let lateEdit: (() => Promise<void>) | undefined;
      let snapshotCount = 0;
      fx.state.onSnapshot = async ({ archivePath, archiveEvidenceVersion }) => {
        const result = await snapshot(workspace, archivePath, undefined, undefined, archiveEvidenceVersion);
        if (archivePath && archiveEvidenceVersion === undefined && ++snapshotCount === 2) await lateEdit?.();
        return result;
      };
      const reconcile = async (reason?: RegExp) => {
        snapshotCount = 0;
        if (fx.current().state === "paused") fx.controls.resume(fx.run.parentId, fx.run.id);
        else fx.start();
        await fx.waitForHost(() => ["paused", "completed"].includes(fx.current().state));
        const current = fx.current();
        assert.equal(current.archivePath, plan.destination);
        assert.equal(current.archiveStarted, archiveStarted);
        assert.equal(fx.state.assignmentSends, 0);
        if (reason) {
          assert.equal(current.state, "paused");
          assert.match(current.blocker ?? "", reason);
          assert.ok(current.reports?.some(report => report.text.includes(plan.destination) && reason.test(report.text)));
          assert.equal(fx.runs.archiveClaimOwners(fx.run), claims);
        } else assert.equal(current.state, "completed", current.blocker);
        assert.equal(current.reports?.filter(({ id }) => id.endsWith("-completion")).length ?? 0, reason ? 0 : 1);
      };
      const activeIndexes = version === 6 ? [planningRoot] : [planningRoot, activeRepo];
      const archiveIndexes = version === 6 ? [planningRoot] : [planningRoot, activeRepo, archiveRepo];
      for (const repo of new Set(activeIndexes)) {
        await git(["update-index", "--force-remove", "--", activeTask], repo);
        await reconcile(/planning-store index/);
        const path = repo === planningRoot ? "openspec/changes/peer/tasks.md" : "peer/tasks.md";
        await git(["update-index", "--add", "--cacheinfo", `100644,${blob},${path}`], repo);
      }
      for (const repo of new Set(archiveIndexes)) {
        const path = relative(repo, archiveTask).split(sep).join("/");
        const archivedBlob = (await git(["hash-object", "-w", archiveTask], repo)).trim();
        await git(["update-index", "--add", "--cacheinfo", `100644,${archivedBlob},${path}`], repo);
        await reconcile(/planning-store index/);
        await git(["update-index", "--force-remove", "--", archiveTask], repo);
      }
      lateEdit = () => mkdir(changeDir);
      await reconcile(/active change path reappeared/);
      await rm(changeDir, { recursive: true });
      const bytes = await readFile(archiveTask);
      lateEdit = () => writeFile(archiveTask, "changed after validation");
      await reconcile(/unique matching archive/);
      await writeFile(archiveTask, bytes);
      lateEdit = undefined;
      // Historical author scope captured only the registered store's own index.
      if (version === 6 && nested) await git(["update-index", "--force-remove", "--", activeTask], activeRepo);
      await reconcile();
    });
  }
});

test("version 5 Archive recovery requires a matching move, verification and Sync receipt after reload", async (t) => {
  for (const layout of ["local Git", "registered Git", "plain store"] as const) {
    await t.test(layout, async (caseTest) => {
      const { peer, plan, workspace: other } = await sharedStoreCloseout(caseTest, layout !== "plain store");
      const external = peer.workspace;
      const workspace = layout === "local Git" ? { ...external, checkout: external.planningRoot, store: undefined } : external;
      const archivePath = plan.destination;
      const savedPlan = join(dirname(archivePath), "evidence-copy");
      await cp(workspace.changeDir, savedPlan, { recursive: true });
      const verified = await snapshot(workspace, savedPlan, undefined, undefined, 5);
      for (const { path, baseline, expected, creationMode } of plan.updates) {
        assert.equal(baseline, null);
        assert.ok(expected);
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path, expected, { mode: creationMode });
      }
      const synced = await snapshot(workspace, savedPlan, undefined, undefined, 5);
      await rm(savedPlan, { recursive: true });
      const archiveStarted = Date.now();
      await rename(workspace.changeDir, archivePath);
      const current = await snapshot(workspace, archivePath);
      assert.notEqual(verified.mainSpecs, synced.mainSpecs);
      assert.equal((await snapshot(workspace, archivePath, undefined, undefined, 5)).full, synced.full);
      if (layout === "local Git") assert.notEqual(current.implementation, synced.implementation);
      if (layout === "registered Git") assert.notEqual(current.mainSpecsIndex, synced.mainSpecsIndex);
      if (layout === "plain store") assert.equal(current.mainSpecsIndex, null);

      const fx = fixture(caseTest, "archive", true, workspace, synced, "peer");
      const { run, attempt } = fx;
      const decision = layout === "local Git" ? {
        question: "Deliver the archived change?", evidence: "The move is complete.", consequence: "Wait for approval to report delivery.",
      } : undefined;
      fx.runs.saveAttempt({ ...fx.assigned(), result: { kind: decision ? "blocked" : "done", checks: [], findings: [], liveProcesses: [], decision } });
      fx.runs.save({ ...fx.current(), verified, synced: layout === "plain store" ? undefined : synced,
        syncPlan: plan, archiveStarted, archiveAttemptId: attempt.id });
      fx.state.realCloseout = true;
      fx.state.onSnapshot = ({ workspace, archivePath, authorScope, archiveEvidenceVersion }) =>
        snapshot(workspace, archivePath, undefined, authorScope, archiveEvidenceVersion);
      fx.state.displayStatus = "idle";
      fx.state.acceptAssignments = true;

      const sibling = join(other.changeDir, "tasks.md");
      const spec = plan.updates[0].path;
      if (decision) await writeFile(sibling, "Changed a sibling omitted from current delivery evidence.\n");
      if (layout === "registered Git") await command("git", ["add", "--", spec], workspace.planningRoot);
      if (decision) assert.equal((await snapshot(workspace, archivePath)).full, current.full);
      fx.controls.stop(run.parentId, run.id);
      fx.start();
      await fx.waitForHost(() => fx.current().state === "stopped");
      await fx.reload();
      fx.controls.resume(run.parentId, run.id);
      const awaitCloseout = () => fx.waitForHost(() => fx.current().state === "paused" || fx.current().state === "completed");
      await awaitCloseout();
      assert.equal(fx.current().archivePath, archivePath);
      if (decision) {
        const pending = fx.current().decision!;
        assert.equal(pending.question, decision.question);
        await fx.reload();
        assert.deepEqual(fx.current().decision, pending);
        assert.throws(() => fx.controls.resume(run.parentId, run.id), /pending decision/);
        assert.throws(() => fx.controls.answer(run.parentId, run.id, attempt.id, pending.id, "Deliver."), /requires --disposition/);
        fx.controls.answer(run.parentId, run.id, attempt.id, pending.id, "Deliver.", "proceed");
        await awaitCloseout();
      }
      assert.match(fx.current().blocker ?? "", /does not match the saved verification and Sync evidence from version 5/);
      assert.equal(fx.current().archiveEvidence, undefined);
      assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));

      await fx.reload(async () => {
        if (decision) await writeFile(sibling, "- [ ] Assigned work\n");
        if (layout === "registered Git") await command("git", ["rm", "--cached", "--", spec], workspace.planningRoot);
        if (layout === "plain store") fx.runs.save({ ...fx.current(), synced });
      });
      if (layout === "registered Git") {
        let scans = 0;
        fx.state.onSnapshot = async ({ archivePath, archiveEvidenceVersion }) => {
          const result = await snapshot(workspace, archivePath, undefined, undefined, archiveEvidenceVersion);
          if (archiveEvidenceVersion === 5 && ++scans === 2) await mkdir(workspace.changeDir);
          return result;
        };
        fx.controls.resume(run.parentId, run.id);
        await awaitCloseout();
        assert.match(fx.current().blocker ?? "", /active change path reappeared/);
        assert.equal(fx.current().archivePath, plan.destination);
        assert.ok(JSON.parse(fx.runs.archiveClaimOwners(run)).every((id: string) => id === run.id));
        assert.ok(!fx.current().reports?.some(({ id }) => id.endsWith("-completion")));
        await rm(workspace.changeDir, { recursive: true });
      }
      fx.controls.resume(run.parentId, run.id);
      await awaitCloseout();
      assert.equal(fx.current().state, "completed", fx.current().blocker);
      assert.equal(fx.current().archiveEvidence?.version, evidenceVersion);
      assert.equal(fx.current().archiveEvidence?.full, current.full);
      assert.equal(fx.current().verified?.full, verified.full);
      assert.equal(fx.current().synced?.full, synced.full);
      assert.equal(fx.current().archiveStarted, archiveStarted);
      assert.equal(fx.current().archiveAttemptId, attempt.id);
      assert.deepEqual(fx.runs.attempts(run.id).map(({ id }) => id), [attempt.id]);
      assert.equal(fx.state.assignmentSends, 0);
      const completion = fx.current().reports?.filter(({ id }) => id.endsWith("-completion"));
      assert.equal(completion?.length, 1);
      if (decision) assert.ok(completion?.[0].text.includes(`${decision.question}\n\nOwner's answer\nDeliver.`));
    });
  }
});

test("the completion report labels status for both the implementation and planning repositories", async (t) => {
  const fx = fixture(t, "archive");
  const archive = "/store/planning/openspec/changes/archive/2026-11-24-fixture";
  fx.state.archive = archive;
  fx.runs.save({
    ...fx.current(), archiveStarted: Date.now(), verified: base, synced: base, recovering: true,
    syncPlan: { destination: archive, planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", updates: [], omitted: false, specRulesChecked: true },
  });
  fx.runs.recordSyncWrite(fx.run.id, base);
  fx.state.evidence = { ...base, gitStatus: [
    { root: "/work", status: "" },
    { root: "/store", status: " M planning/openspec/specs/fixture/spec.md\n?? planning/openspec/changes/archive/2026-11-24-fixture/proposal.md" },
  ] };
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "completed");
  assert.equal(fx.runs.syncWrite(fx.run.id), null);
  const report = fx.current().reports?.find(({ id }) => id.endsWith("-completion"))?.text;
  assert.ok(report);
  assert.ok(report.includes(`Archived OpenSpec change fixture at ${archive}.`));
  assert.ok(report.includes("Git checkout at /work is clean."));
  assert.ok(report.includes("Outstanding Git edits in /store\n```text\n" + fx.state.evidence.gitStatus[1].status + "\n```"));
});

test("stop removes queued follow-ups and a retry that wakes during interruption", async (t) => {
  const fx = fixture(t);
  const { run, controls } = fx;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  fx.state.queue.push({
    id: "followup", content: [{ type: "text", text: fx.attempt.input }],
    payload: { kind: "inline" }, senderThreadId: null, originPluginId: "openspec-loop",
  }, {
    id: "human-quote", content: [{ type: "text", text: fx.attempt.input }],
    payload: { kind: "inline" }, senderThreadId: null, originPluginId: null,
  });
  fx.state.onStop = {
    id: "retry", content: [{ type: "text", text: "Continue after retry." }],
    payload: { kind: "retry", retryOfTurnRequestId: "request" }, senderThreadId: null,
  };
  controls.stop(run.parentId, run.id);
  assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, true);
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.deepEqual(fx.state.queue.map(({ id }) => id), ["human-quote"]);
  assert.equal(fx.assigned().result, undefined);
});

test("a claimed spawn with lost acknowledgement recovers the existing role worker", async (t) => {
  const fx = fixture(t, "apply", false);
  fx.runs.saveAttempt({ ...fx.assigned(), state: "claimed", requestId: undefined });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal(fx.runs.workers(fx.run.id).implementer, "worker");
  fx.start();
  await until(() => fx.assigned().requestId === "request");
  assert.equal(fx.runs.attempts(fx.run.id).length, 1);
  assert.equal(fx.state.sent, 0);
});

test("renewed Review requires the plan author to reopen formerly checked work", async (t) => {
  const fx = fixture(t, "revise");
  fx.runs.save({ ...fx.current(), reopenTasks: true, startedApply: true });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  await fx.tool("result", { kind: "done", checks: ["updated plan"], findings: [], liveProcesses: [] });
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /Reopen all tracked tasks/);
  assert.equal(fx.current().phase, "revise");
});

test("stop between persisted intent and dispatch leaves the worker assignment undispatched", async (t) => {
  const fx = fixture(t);
  fx.runs.saveAttempt({ ...fx.assigned(), state: "intent", requestId: undefined });
  fx.state.displayStatus = "idle";
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.state.sent, 0);
  assert.equal(fx.assigned().state, "intent");
  fx.state.acceptAssignments = true;
  fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
  fx.controls.resume(fx.run.parentId, fx.run.id);
  assert.equal(fx.current().recovering, false);
  await until(() => fx.state.assignmentSends === 1);
  const replacement = fx.current().attemptId;
  assert.ok(replacement && replacement !== fx.attempt.id);
  assert.equal((await fx.tool("begin", { attempt: replacement, roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("result", { attempt: replacement, kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  await until(() => fx.current().phase === "verify");
  assert.equal(fx.runs.attempts(fx.run.id).filter(({ phase }) => phase === "apply").length, 2);
});

test("Stop and Resume restore the exact saved scope question until its answer arrives", async (t) => {
  const fx = fixture(t);
  const { controls, run, attempt } = fx;
  const decision = { question: "Keep existing behavior?", evidence: "Two interpretations remain.", consequence: "The answer changes the implementation." };
  assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
  controls.stop(run.parentId, run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  controls.resume(run.parentId, run.id);
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().reports?.at(-1)?.text ?? "", /Two interpretations remain/);
  const { id, attemptId, warning, ...question } = fx.current().decision!;
  assert.equal(attemptId, attempt.id);
  assert.equal(warning, undefined);
  assert.deepEqual(question, decision);
  assert.throws(() => controls.resume(run.parentId, run.id), /pending decision/);
  assert.throws(() => controls.answer(run.parentId, run.id, attemptId, id, "Keep it.", "proceed"), /after a confirmed archive move/);
  fx.state.acceptAssignments = true;
  controls.answer(run.parentId, run.id, attemptId, id, "Keep it.");
  await until(() => fx.state.assignmentSends === 1);
  assert.equal(fx.current().decision, undefined);
  assert.equal(fx.current().resolvedDecisions?.at(-1)?.answer, "Keep it.");
  assert.equal(fx.assigned().state, "settled");
});

test("later assignments carry every resolved scope question and its exact answer across reload", async (t) => {
  const fx = fixture(t);
  const { run } = fx;
  fx.runs.save({ ...fx.current(), previousDecision: "Legacy owner instruction." });
  fx.state.acceptAssignments = true;
  const decisions = [
    { question: "Stream output?", answer: "Stream responses." },
    { question: "Share a helper?", answer: "Extract the shared helper." },
  ];
  for (const [position, { question, answer }] of decisions.entries()) {
    const attemptId = fx.current().attemptId!;
    const decision = { question, evidence: "Two alternatives remain.", consequence: "The answer determines the implementation." };
    assert.equal((await fx.tool("result", { attempt: attemptId, kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
    fx.state.displayStatus = "idle";
    if (position === 0) fx.start();
    await until(() => fx.current().state === "paused");
    if (position === 1) await fx.reload();
    fx.controls.answer(run.parentId, run.id, attemptId, fx.current().decision!.id, answer);
    await until(() => fx.state.assignmentSends === position + 1);
  }
  assert.deepEqual(fx.current().resolvedDecisions?.map(({ question, answer }) => ({ question, answer })), decisions);
  const input = fx.runs.getAttempt(fx.current().attemptId)!.input;
  assert.ok(input.includes(JSON.stringify(decisions)));
  assert.match(input, /Legacy owner instruction/);
});

test("a plan or Apply writer's scope question preserves its change-boundary warning", async (t) => {
  for (const phase of ["revise", "apply"] as const) {
    const fx = fixture(t, phase);
    const { controls, run, attempt } = fx;
    const decision = { question: "Keep the prior scope?", evidence: "The patch revealed a choice.", consequence: "The current work stays paused." };
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
    const change = phase === "apply" ? { mainSpecs: "unauthorized" } : { implementation: "unauthorized" };
    const expected = phase === "apply" ? /changed the baseline main specs/ : /outside the assigned planning artifacts/;
    fx.state.evidence = { ...base, ...change, full: "edited" };
    assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
    fx.state.displayStatus = "idle";
    fx.start();
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker ?? "", expected);
    assert.match(fx.current().reports?.at(-1)?.text ?? "", /Keep the prior scope/);
    assert.match(fx.current().decision?.warning ?? "", expected);
    const decisionId = fx.current().decision!.id;
    assert.deepEqual(controls.answer(run.parentId, run.id, attempt.id, decisionId, "Keep it."), { id: run.id, state: "paused", decisionId });
    assert.match(fx.current().blocker ?? "", expected);
    assert.equal(fx.state.assignmentSends, 0);
  }
});

test("Resume consumes a saved Apply result only after reconciling its workspace", async (t) => {
  for (const mode of ["unchanged", "changed", "legacy"] as const) {
    const fx = fixture(t);
    const { controls, run } = fx;
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
    fx.state.evidence = { ...base, full: "completed Apply", implementation: "completed Apply" };
    assert.equal((await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [] })).isError, false);
    controls.stop(run.parentId, run.id);
    fx.runs.bindWorker(run.id, "verifier", "verify-worker");
    fx.start();
    await until(() => fx.current().state === "stopped");
    const receipt = fx.assigned().stopEvidence;
    assert.equal(receipt?.full, "completed Apply");
    assert.equal(receipt?.version, evidenceVersion);
    assert.deepEqual(receipt?.authorScope, { ...base.authorScope, released: [], since: fx.attempt.createdAt, mainSpecsReceipt: 0 });
    if (mode === "changed") fx.state.evidence = { ...fx.state.evidence, full: "edited while stopped", implementation: "outside edit" };
    if (mode === "legacy") fx.runs.saveAttempt({ ...fx.assigned(), stopEvidence: undefined });
    controls.resume(run.parentId, run.id);
    if (mode === "changed") {
      await until(() => fx.current().state === "paused");
      assert.match(fx.current().blocker ?? "", /saved worker outcome/);
      assert.equal(fx.current().attemptId, fx.attempt.id);
      assert.equal(fx.assigned().result?.kind, "done");
      assert.equal(fx.state.assignmentSends, 0);
    } else {
      await until(() => fx.current().phase === "verify");
      assert.equal(fx.assigned().state, "settled");
      assert.equal(fx.runs.attempts(run.id).filter(({ phase }) => phase === "apply").length, 1);
    }
  }
});

test("Resume obtains a fresh verdict when a legacy checker result has no Stop evidence", async (t) => {
  const fx = fixture(t, "review");
  assert.equal((await fx.tool("begin")).isError, false);
  assert.equal((await fx.tool("result", { kind: "clean", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  fx.runs.saveAttempt({ ...fx.assigned(), stopEvidence: undefined });
  fx.state.acceptAssignments = true;
  fx.controls.resume(fx.run.parentId, fx.run.id);
  await until(() => fx.state.assignmentSends === 1);
  assert.equal(fx.current().phase, "review");
  assert.equal(fx.assigned().state, "settled");
});

test("saved checker outcomes are consumed only when the Stop receipt and live store agree", async (t) => {
  const cases = [
    { outcome: "findings", phase: "review", edit: "sibling after Stop", expected: "recheck" },
    { outcome: "findings", phase: "verify", edit: "stage after Stop", expected: "recheck" },
    { outcome: "clean", phase: "review", edit: "checkout after Stop", expected: "recheck" },
    { outcome: "findings", phase: "review", edit: "legacy Stop", expected: "recheck" },
    { outcome: "findings", phase: "review", edit: "during the turn only", expected: "pause" },
    { outcome: "findings", phase: "review", edit: "unchanged", expected: "consume" },
  ] as const;
  for (const { outcome, phase, edit, expected } of cases) {
    await t.test(edit, async (caseTest) => {
      const { fx, workspace, sibling } = await sharedStoreAuthor(caseTest, false, false, { phase, gitStore: edit === "stage after Stop" });
      assert.equal((await fx.tool("begin")).isError, false);
      if (edit === "during the turn only") await writeFile(sibling, "- [x] Unclaimed work\n");
      const findings = outcome === "findings" ? [
        { location: sibling, expected: "Complete the prerequisite", evidence: "The prerequisite is still unchecked." },
      ] : [];
      assert.equal((await fx.tool("result", { kind: outcome, checks: [], findings, liveProcesses: [] })).isError, false);
      fx.controls.stop(fx.run.parentId, fx.run.id);
      fx.start();
      await fx.waitForHost(() => fx.current().state === "stopped");
      const receipt = fx.assigned().stopEvidence!;
      assert.equal(receipt.full, fx.assigned().before.full);
      assert.ok(receipt.authorScope?.indexPaths);
      if (edit === "sibling after Stop") await writeFile(sibling, "- [x] Unclaimed work\n");
      if (edit === "stage after Stop") await command("git", ["add", "--", sibling], workspace.planningRoot);
      if (edit === "checkout after Stop") await writeFile(join(workspace.checkout, "late.txt"), "Changed after Stop\n");
      if (edit === "during the turn only") await writeFile(sibling, "- [ ] Unclaimed work\n");
      if (edit === "legacy Stop") fx.runs.saveAttempt({ ...fx.assigned(), stopEvidence: { ...receipt, authorScope: undefined } });
      if (edit === "sibling after Stop" || edit === "stage after Stop") {
        const live = await snapshot(workspace, undefined, undefined, []);
        assert.equal(live.full, receipt.full);
        const pathField = edit === "stage after Stop" ? "indexPaths" : "paths";
        assert.notDeepEqual(live.authorScope?.[pathField], receipt.authorScope?.[pathField]);
      }
      await fx.reload();
      fx.state.acceptAssignments = true;
      fx.controls.resume(fx.run.parentId, fx.run.id);
      await fx.waitForHost(() => fx.current().state === "paused" || fx.state.assignmentSends > 0 || fx.current().phase !== phase);
      assert.equal(fx.assigned().state, "settled");
      if (expected === "consume") {
        assert.equal(fx.current().phase, "revise");
        assert.deepEqual(fx.current().planFindings, findings);
      } else {
        assert.equal(fx.current().phase, phase);
        assert.equal(fx.current().planFindings, undefined);
        if (expected === "pause") {
          assert.match(fx.current().blocker ?? "", /changed during a read-only check/);
          assert.equal(fx.state.assignmentSends, 0);
        } else {
          assert.equal(fx.current().state, "running", fx.current().blocker);
          assert.equal(fx.state.assignmentSends, 1);
          assert.notEqual(fx.current().attemptId, fx.attempt.id);
        }
      }
    });
  }
});

test("Resume preserves the exact checker question across store edits and reload", async (t) => {
  for (const duringTurn of [false, true]) {
    await t.test(duringTurn ? "edit during Review" : "edit after Stop", async (caseTest) => {
      const { fx, sibling } = await sharedStoreAuthor(caseTest, false, false, { phase: "review" });
      const { run, attempt } = fx;
      const decision = { question: "Does the original prerequisite still apply?", evidence: "The prerequisite defines the baseline.", consequence: "The answer changes the review." };
      assert.equal((await fx.tool("begin")).isError, false);
      if (duringTurn) await writeFile(sibling, "- [x] Unclaimed work\n");
      assert.equal((await fx.tool("result", { kind: "blocked", decision, checks: [], findings: [], liveProcesses: [] })).isError, false);
      fx.controls.stop(run.parentId, run.id);
      fx.start();
      await fx.waitForHost(() => fx.current().state === "stopped");
      if (!duringTurn) await writeFile(sibling, "- [x] Unclaimed work\n");
      await fx.reload();
      fx.controls.resume(run.parentId, run.id);
      await fx.waitForHost(() => fx.current().state === "paused");
      const { id, attemptId, warning, ...question } = fx.current().decision!;
      assert.equal(attemptId, attempt.id);
      assert.deepEqual(question, decision);
      if (duringTurn) assert.match(warning ?? "", /changed during a read-only check/);
      else assert.equal(warning, undefined);
      await fx.reload();
      assert.equal(fx.current().decision?.id, id);
      assert.throws(() => fx.controls.resume(run.parentId, run.id), /pending decision/);
      fx.state.acceptAssignments = true;
      fx.controls.answer(run.parentId, run.id, attemptId, id, "Keep the prerequisite.");
      if (duringTurn) {
        assert.equal(fx.current().state, "paused");
        assert.equal(fx.state.assignmentSends, 0);
        fx.controls.resume(run.parentId, run.id);
      }
      await fx.waitForHost(() => fx.state.assignmentSends === 1);
      assert.equal(fx.current().phase, "review");
      assert.notEqual(fx.current().attemptId, attemptId);
      assert.match(fx.state.liveAssignment ?? "", /Keep the prerequisite/);
    });
  }
});

test("a legacy plan writer whose evidence cannot be compared pauses before independent Review", async (t) => {
  const fx = fixture(t, "revise");
  const earlier = { ...base, full: "legacy evidence", version: evidenceVersion - 1, implementation: "legacy digest", mainSpecsIndex: undefined };
  fx.runs.saveAttempt({ ...fx.assigned(), before: earlier, stopEvidence: { full: earlier.full, version: earlier.version },
    result: { kind: "done", checks: [], findings: [], liveProcesses: [] } });
  fx.runs.save({ ...fx.current(), state: "stopped", generation: fx.run.generation + 1 });
  fx.runs.release(fx.run.id);
  fx.state.displayStatus = "idle";
  fx.controls.resume(fx.run.parentId, fx.run.id);
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.equal(fx.current().phase, "review");
  assert.match(fx.current().blocker ?? "", /Inspect staged main specs/);
  assert.equal(fx.assigned().state, "settled");
  assert.equal(fx.state.assignmentSends, 0);
});

test("legacy saved Sync and Archive successes require host proof before closeout advances", async (t) => {
  for (const mode of ["confirmed Sync", "pending Sync", "missing Archive"] as const) {
    await t.test(mode, async (caseTest) => {
      const phase = mode === "missing Archive" ? "archive" : "sync";
      const fx = fixture(caseTest, phase);
      const path = "/work/openspec/specs/fixture/spec.md";
      const syncPlan: SyncPlan = {
        destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
        inventory: "inventory", omitted: false, specRulesChecked: true,
        updates: [{ path, delta: "/work/delta", baseline: null, expected: "new spec", creationMode: 0o644 }],
      };
      fx.runs.save({ ...fx.current(), state: "stopped", generation: fx.run.generation + 1, verified: base, syncPlan,
        synced: phase === "archive" ? base : undefined, archiveStarted: phase === "archive" ? Date.now() : undefined });
      fx.runs.release(fx.run.id);
      fx.runs.saveAttempt({ ...fx.assigned(), result: { kind: "done", checks: [], findings: [], liveProcesses: [] } });
      fx.state.syncPending = mode === "pending Sync" ? [path] : [];
      fx.state.displayStatus = "idle";
      fx.controls.resume(fx.run.parentId, fx.run.id);
      fx.start();
      if (mode === "confirmed Sync") {
        await until(() => fx.current().phase === "archive");
        assert.equal(fx.assigned().state, "settled");
      } else {
        await until(() => fx.current().state === "paused");
        assert.match(fx.current().blocker ?? "", mode === "pending Sync" ? /pending main-spec updates/ : /without a confirmed move/);
        assert.equal(fx.current().phase, phase);
        assert.equal(fx.current().attemptId, fx.attempt.id);
        assert.deepEqual(fx.current().syncPlan, syncPlan);
      }
      assert.equal(fx.state.assignmentSends, 0);
    });
  }
});

test("stop settles a child recovered after a claimed spawn lost its acknowledgement", async (t) => {
  const fx = fixture(t, "apply", false);
  fx.runs.saveAttempt({ ...fx.assigned(), state: "claimed", requestId: undefined });
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.runs.workers(fx.run.id).implementer, "worker");
  assert.equal(fx.state.displayStatus, "idle");
  assert.equal(fx.state.sent, 0);
});

test("recovery fences an unrecognized native retry before issuing a fresh assignment", async (t) => {
  const fx = fixture(t);
  fx.state.retry = true;
  fx.state.knownLineage = false;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  fx.start();
  await fx.reload();
  assert.equal(fx.current().attemptId, fx.attempt.id);
  fx.state.displayStatus = "idle";
  await until(() => !!fx.current().attemptId && fx.current().attemptId !== fx.attempt.id);
  assert.equal(fx.assigned().state, "settled");
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
});

test("distinct changed tasks can be reopened and presented for independent review", async (t) => {
  const fx = fixture(t, "revise");
  fx.runs.save({ ...fx.current(), reopenTasks: true, startedApply: true });
  fx.state.tasks = [
    { line: 3, description: "Revalidate changed behavior", done: false },
    { line: 4, description: "Keep unrelated documentation", done: true },
  ];
  fx.state.remaining = 1;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  await fx.tool("result", { kind: "done", checks: [], findings: [], liveProcesses: [],
    reopenedTasks: { lines: [3], rationale: "The documentation task does not depend on the changed requirement." } });
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().phase === "review");
  assert.match(assignment(fx.current(), base).input, /Verify the proposed revalidation set/);
  assert.deepEqual(fx.current().reopenedTasks?.lines, [3]);
});

test("native approval stays pending during resolution and clears only after BB accepts it", async (t) => {
  const fx = fixture(t);
  fx.state.interaction = { id: "native-approval", status: "resolving", payload: { kind: "approval" }, resolution: { decision: "allow_once" } };
  fx.start();
  await until(() => fx.current().decision?.interactionId === "native-approval");
  assert.equal(fx.current().state, "running");
  fx.state.interaction.status = "resolved";
  await until(() => !fx.current().decision);
  assert.equal(fx.current().state, "running");
  assert.equal(fx.current().attemptId, fx.attempt.id);
});

test("a lost acknowledgement for a queued worker send is recorded before stop cancels it", async (t) => {
  const fx = fixture(t);
  fx.runs.saveAttempt({ ...fx.assigned(), state: "claimed", requestId: undefined });
  fx.state.queue.push({
    id: "unacknowledged-send", content: [{ type: "text", text: fx.attempt.input }],
    payload: { kind: "inline" }, senderThreadId: null, originPluginId: "openspec-loop",
  });
  fx.controls.stop(fx.run.parentId, fx.run.id);
  fx.start();
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.assigned().state, "acknowledged");
  assert.equal(fx.assigned().queuedId, "unacknowledged-send");
  assert.deepEqual(fx.state.queue, []);
});

test("an unacknowledged dispatch stays fenced across reload until the owner verifies BB settlement", async (t) => {
  for (const bound of [false, true]) {
    const fx = fixture(t, "apply", bound);
    const { run, attempt } = fx;
    fx.state.workerListed = false;
    fx.state.workerHistory = [];
    fx.state.displayStatus = "idle";
    fx.runs.saveAttempt({ ...fx.assigned(), state: "claimed", requestId: undefined });
    fx.controls.stop(run.parentId, run.id);
    await fx.reload();
    await until(() => !!fx.current().blocker?.includes("settle-dispatch"));
    assert.throws(() => fx.controls.resume(run.parentId, run.id), /still stopping/);
    assert.throws(() => fx.controls.settleDispatch("other", run.id, attempt.id, "Checked"), /does not belong/);
    assert.throws(() => fx.controls.settleDispatch(run.parentId, run.id, "other-attempt", "Checked"), /not awaiting/);
    fx.controls.settleDispatch(run.parentId, run.id, attempt.id, "BB restarted and no matching dispatch remains.");
    await until(() => fx.current().state === "stopped");
    assert.equal(fx.assigned().state, "settled");
    assert.equal(fx.runs.existing(run.parentId, run.request), null);
    const late: QueueRow = { id: "late", content: [{ type: "text", text: attempt.input }],
      payload: { kind: "inline" }, senderThreadId: null, originPluginId: "openspec-loop" };
    assert.equal(fx.admit([late]).action, "reject");
    assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
    fx.controls.resume(run.parentId, run.id);
    assert.equal(fx.current().attemptId, undefined);
  }
});

test("assignment admission uses queue row provenance and clearance uses only the lead request group", async (t) => {
  const fx = fixture(t);
  const assignmentRow: QueueRow = { id: "assignment", content: [{ type: "text", text: fx.attempt.input }],
    payload: { kind: "inline" }, senderThreadId: "parent", originPluginId: "openspec-loop" };
  const human: QueueRow = { id: "human", content: [{ type: "text", text: "Please report your checks." }],
    payload: { kind: "inline" }, senderThreadId: null, originPluginId: null };
  fx.runs.saveAttempt({ ...fx.assigned(), requestId: undefined });
  assert.equal(fx.admit([assignmentRow, human]).action, "proceed");
  assert.equal(fx.admit([human, assignmentRow]).action, "wait");
  assert.equal(fx.admit([{ ...assignmentRow, content: [...assignmentRow.content, ...human.content] }]).action, "reject");
  fx.runs.bindWorker(fx.run.id, "reviewer", "wrong-role");
  assert.equal(fx.admit([assignmentRow], "wrong-role").action, "reject");
  fx.queueEvent("message.queued", { ...assignmentRow, originPluginId: "another-plugin" });
  assert.equal(fx.assigned().queuedId, undefined);
  fx.queueEvent("message.queued", assignmentRow);
  assert.equal(fx.assigned().queuedId, assignmentRow.id);
  assert.equal(fx.admit([{ ...assignmentRow, id: "copy" }, human]).action, "wait");

  const accepted = { type: "turn/input/accepted", seq: 4, data: { clientRequestId: "group" } };
  const request = (lead: typeof assignmentRow.content, tail: typeof assignmentRow.content) => ({
    type: "client/turn/requested", seq: 3, data: {
      requestId: "group", originPluginId: "openspec-loop", senderThreadId: "parent",
      inputGroups: [lead, tail], input: [...lead, ...tail], execution: { permissionMode: "auto" },
    },
  });
  fx.state.workerHistory = [accepted, request(human.content, assignmentRow.content)];
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  assert.equal(fx.assigned().requestId, undefined);
  fx.state.workerHistory = [accepted, request(assignmentRow.content, human.content)];
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal(fx.assigned().clearedRequest, "group");
});

test("BB cancellation settles only the selected undelivered worker assignment", async (t) => {
  const fx = fixture(t);
  fx.runs.saveAttempt({ ...fx.assigned(), requestId: undefined });
  fx.state.workerHistory = [];
  fx.state.displayStatus = "idle";
  const row: QueueRow = { id: "selected", content: [{ type: "text", text: fx.attempt.input }],
    payload: { kind: "inline" }, senderThreadId: "parent", originPluginId: "openspec-loop" };
  fx.queueEvent("message.queued", row);
  fx.queueEvent("message.cancelled", { ...row, id: "duplicate" });
  assert.equal(fx.assigned().dispatchCancelled, undefined);
  fx.queueEvent("message.cancelled", row);
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /BB cancelled/);
  fx.controls.stop(fx.run.parentId, fx.run.id);
  await until(() => fx.current().state === "stopped");
  assert.equal(fx.assigned().state, "settled");
});

test("a worker with no write clearance can report an exact scope blocker", async (t) => {
  const fx = fixture(t, "propose");
  fx.state.proposal = "unowned-directory";
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, true);
  const result = workerParameters.parse({
    run: fx.run.id, attempt: fx.attempt.id, action: "result", kind: "blocked",
    decision: { question: "Should we continue?", evidence: "The pinned directory already exists and has uncertain ownership.", consequence: "The worker will leave it untouched during review." },
  });
  assert.equal((await fx.tool("result", result)).isError, false);
  assert.equal(fx.assigned().result?.decision?.question, "Should we continue?");
  assert.equal(fx.assigned().clearedRequest, undefined);
});

test("Sync entry rejects a stale baseline even when dispatch captured the newer digest", async (t) => {
  const fx = fixture(t, "sync");
  const path = "/work/openspec/specs/fixture/spec.md";
  fx.runs.save({ ...fx.current(), verified: base, pendingSync: [path],
    syncPlan: { destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", omitted: false, specRulesChecked: true,
      updates: [{ path, delta: "/work/delta", baseline: "old", expected: "expected" }] } });
  fx.state.evidence = { ...base, full: "captured after drift", mainSpecs: "late edit" };
  fx.runs.saveAttempt({ ...fx.assigned(), before: fx.state.evidence });
  fx.state.syncDrift = true;

  const denied = await fx.tool("begin", { roots: ["/work"] });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /differs from its recorded baseline/);
  assert.equal(fx.assigned().clearedRequest, undefined);
  assert.equal((await fx.tool("sync_file", { path })).isError, true);
});

test("Sync file handoff checks for drift again and returns only the guarded command", async (t) => {
  const fx = fixture(t, "sync");
  const path = "/work/openspec/specs/fixture/spec.md";
  const other = "/work/openspec/specs/other/spec.md";
  fx.runs.save({ ...fx.current(), verified: base, pendingSync: [path],
    syncPlan: { destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", omitted: false, specRulesChecked: true,
      updates: [{ path, delta: "/work/delta", baseline: "old", expected: "expected", baselineMode: 0o644 },
        { path: other, delta: "/work/other-delta", baseline: "another old body", expected: null, baselineMode: 0o644 }] } });
  fx.state.syncPending = [path];
  fx.state.destinationOccupied = true;
  assert.match((await fx.tool("begin", { roots: ["/work"] })).content[0].text, /archive destination already exists/);
  assert.equal(fx.assigned().clearedRequest, undefined);
  assert.equal((await fx.tool("sync_file", { path })).isError, true);
  fx.state.destinationOccupied = false;
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  fx.state.evidence = { ...base, plan: "late artifact edit" };
  assert.match((await fx.tool("sync_file", { path })).content[0].text, /Verification evidence changed/);
  assert.equal(fx.assigned().syncStages, undefined);
  fx.state.evidence = base;
  fx.state.destinationOccupied = true;
  assert.match((await fx.tool("sync_file", { path })).content[0].text, /archive destination already exists/);
  assert.equal(fx.assigned().syncStages, undefined);
  fx.state.destinationOccupied = false;
  const safe = await fx.tool("sync_file", { path });
  assert.equal(safe.isError, false);
  assert.match(safe.content[0].text, /^node <<'OPEN_SPEC_LOOP_SYNC'/);
  assert.ok(safe.content[0].text.includes(`"verified":{"version":${evidenceVersion},"implementation":"checkout","plan":"plan","changeIndex":null,"mainSpecsIndex":"spec-index"}`));
  assert.ok(safe.content[0].text.includes('"guard":{"inventory":"specs","files":['));
  assert.ok(safe.content[0].text.includes('"destination":"/work/openspec/changes/archive/2026-11-25-fixture"'));
  assert.ok(safe.content[0].text.includes(other));
  assert.ok(!safe.content[0].text.includes("another old body"));
  const [stage] = fx.assigned().syncStages!;
  assert.equal(stage.path, path);
  assert.ok(safe.content[0].text.includes(stage.token));
  fx.state.syncPending = [];
  assert.match((await fx.tool("sync_file", { path })).content[0].text, /^Already synchronized/);
  fx.state.syncDrift = true;
  const denied = await fx.tool("sync_file", { path });
  assert.equal(denied.isError, true);
  assert.match(denied.content[0].text, /differs from its recorded baseline/);
});

test("mode drift during validation pauses before the Sync receipt is recorded", async (t) => {
  const fx = fixture(t, "sync");
  const syncPlan: SyncPlan = {
    destination: "/work/openspec/changes/archive/2026-11-25-fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true,
  };
  fx.runs.save({ ...fx.current(), attemptId: undefined, verified: base, syncPlan });
  fx.state.onSyncCheck = (validate) => {
    if (validate) fx.state.evidence = { ...base, full: "changed", mainSpecs: "spec mode drift" };
  };
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /Main-spec evidence changed while recording Sync/);
  assert.equal(fx.current().phase, "sync");
  assert.equal(fx.current().synced, undefined);
});

test("main-spec or plan drift during preparation reroutes to Verify before recording a Sync plan", async (t) => {
  for (const drift of ["main specs", "restored main specs", "restored plan", "host detected drift"]) {
    const fx = fixture(t, "sync");
    const path = "/work/openspec/specs/fixture/spec.md";
    fx.runs.save({ ...fx.current(), attemptId: undefined, verified: base });
    const changed = { ...base, full: "late edit", mainSpecs: "unverified main-spec contents" };
    fx.state.prepareSync = (verified) => {
      assert.deepEqual(verified, { plan: base.plan, mainSpecs: base.mainSpecs });
      if (drift === "host detected drift") return null;
      if (drift === "main specs") fx.state.evidence = changed;
      return {
        destination: "/archive/fixture", baselineDigest: drift === "restored plan" ? base.mainSpecs : changed.mainSpecs,
        planDigest: drift === "restored plan" ? "unverified delta bytes" : base.plan, inventory: "unverified inventory", omitted: false, specRulesChecked: true,
        updates: [{ path, delta: "/work/delta", baseline: "unverified", expected: "updated" }],
      };
    };
    fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
    fx.start();
    await until(() => fx.current().phase === "verify" && fx.state.sent === 1);
    assert.equal(fx.current().verified, undefined);
    assert.equal(fx.current().syncPlan, undefined);
    assert.equal(fx.current().pendingSync, undefined);
    assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.phase, "verify");
  }
});

test("captured spec rules that cannot be verified pause clean Review before assigning Apply", async (t) => {
  const fx = fixture(t, "review");
  fx.state.remaining = 1;
  fx.state.tasks = [{ line: 3, description: "Implement the reviewed plan", done: false }];
  fx.state.reviewSync = (reviewed) => {
    assert.deepEqual(reviewed, { plan: base.plan, mainSpecs: base.mainSpecs });
    throw new Error("Automatic Sync cannot verify compliance with OpenSpec rules.specs (1 configured) for fixture/spec.md.");
  };
  assert.equal((await fx.tool("begin")).isError, false);
  assert.equal((await fx.tool("result", { kind: "clean", checks: [], findings: [], liveProcesses: [] })).isError, false);
  fx.state.displayStatus = "idle";
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /OpenSpec rules\.specs.*fixture\/spec\.md/);
  assert.equal(fx.current().phase, "review");
  assert.equal(fx.current().attemptId, undefined);
  assert.equal(fx.current().reviewed, undefined);
  assert.equal(fx.state.assignmentSends, 0);
});

test("captured spec rules that cannot be verified stop closeout before assigning a writer", async (t) => {
  const fx = fixture(t, "sync");
  fx.runs.save({ ...fx.current(), attemptId: undefined, verified: base });
  fx.state.prepareSync = () => {
    throw new Error("Automatic Sync cannot verify compliance with OpenSpec rules.specs (1 configured) for fixture/spec.md.");
  };
  fx.start();
  await until(() => fx.current().state === "paused");
  assert.match(fx.current().blocker ?? "", /OpenSpec rules\.specs.*fixture\/spec\.md/);
  assert.equal(fx.current().attemptId, undefined);
  assert.equal(fx.current().syncPlan, undefined);
  assert.equal(fx.current().archiveStarted, undefined);
});

test("resuming a provably unwritten legacy Sync plan re-verifies after its old writer settles", async (t) => {
  const fx = fixture(t, "sync");
  const path = "/work/openspec/specs/fixture/spec.md";
  const already = "/work/openspec/specs/unchanged/spec.md";
  const legacy = { ...base, version: undefined, full: "legacy", implementation: "older implementation digest" };
  const syncPlan: SyncPlan = {
    destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "inventory", omitted: false, specRulesChecked: true, updates: [
      { path, delta: "/work/delta", baseline: null, expected: "new spec" },
      { path: already, delta: "/work/unchanged-delta", baseline: "identical", expected: "identical" },
    ],
  };
  fx.runs.save({ ...fx.current(), state: "paused", verified: legacy, syncPlan, pendingSync: [path] });
  fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
  fx.state.syncPending = [path];
  fx.state.displayStatus = "idle";
  fx.state.background = true;
  fx.start();
  fx.controls.resume("parent", fx.run.id);
  await until(() => !!fx.current().blocker?.includes("background commands"));
  assert.deepEqual(fx.current().syncPlan, syncPlan);
  assert.equal(fx.state.sent, 0);
  fx.state.background = false;
  await until(() => fx.current().phase === "verify" && fx.state.sent === 1);
  assert.equal(fx.current().syncPlan, undefined);
  assert.equal(fx.current().pendingSync, undefined);
  assert.equal(fx.current().verified, undefined);
  assert.equal(fx.state.syncRecoveryBaseline, legacy.mainSpecs);
  assert.equal(fx.assigned().state, "settled");
  assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.before.version, evidenceVersion);
});

test("an ordinary upgrade refreshes an unwritten Sync only when its saved staged records match", async (t) => {
  for (const restored of [true, false]) {
    await t.test(restored ? "equivalent legacy digest" : "newly staged changes", async (caseTest) => {
      const fx = fixture(caseTest, "sync");
      const legacy = { ...base, version: evidenceVersion - 1, mainSpecsIndex: "legacy external spec-index" };
      fx.runs.save({ ...fx.current(), state: "stopped", attemptId: undefined, verified: legacy,
        syncPlan: { destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
          inventory: "specs", omitted: true, specRulesChecked: true, updates: [] },
      });
      fx.runs.release(fx.run.id);
      fx.state.evidence = restored ? { ...base, legacyMainSpecsIndex: legacy.mainSpecsIndex } :
        { ...base, mainSpecsIndex: "changed index", legacyMainSpecsIndex: "changed legacy index" };
      fx.state.displayStatus = "idle";
      fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
      fx.controls.resume(fx.run.parentId, fx.run.id);
      fx.start();
      await until(() => fx.current().phase === "verify" || fx.current().state === "paused");
      if (restored) {
        assert.equal(fx.current().phase, "verify", fx.current().blocker);
        assert.equal(fx.current().syncPlan, undefined);
      } else {
        assert.equal(fx.current().phase, "sync");
        assert.match(fx.current().blocker ?? "", /unwritten baseline could not be confirmed/);
        assert.deepEqual(fx.current().verified, legacy);
        assert.equal(fx.state.assignmentSends, 0);
      }
    });
  }
});

test("legacy Sync recovery preserves plans with partial writes or uncertain baseline evidence", async (t) => {
  for (const drift of ["partial writes", "unexpected target", "inventory changed", "plan changed", "future version"] as const) {
    await t.test(drift, async (caseTest) => {
      const fx = fixture(caseTest, "sync");
      const path = "/work/openspec/specs/fixture/spec.md";
      const second = "/work/openspec/specs/second/spec.md";
      const syncPlan: SyncPlan = {
        destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
        inventory: "inventory", omitted: false, specRulesChecked: true,
        updates: [{ path, delta: "/work/delta", baseline: "before", expected: "expected" },
          { path: second, delta: "/work/second-delta", baseline: null, expected: "new spec" }],
      };
      const verified = { ...base, version: drift === "future version" ? evidenceVersion + 1 : undefined, full: "older" };
      fx.runs.save({ ...fx.current(), state: "paused", attemptId: undefined, verified, syncPlan, pendingSync: [path, second] });
      fx.state.syncPending = drift === "partial writes" || drift === "unexpected target" ? [second] : [path, second];
      if (drift === "partial writes") fx.state.evidence = { ...base, mainSpecs: "partially written tree" };
      if (drift === "inventory changed") fx.state.syncDrift = true;
      if (drift === "plan changed") fx.state.evidence = { ...base, plan: "edited delta" };
      fx.start();
      fx.controls.resume("parent", fx.run.id);
      await until(() => fx.current().state === "paused" && Boolean(fx.current().blocker));
      assert.match(fx.current().blocker!, drift === "future version" ? /evidence version changed/ : /unwritten baseline could not be confirmed/);
      assert.equal(fx.current().phase, "sync");
      assert.equal(fx.current().attemptId, undefined);
      assert.deepEqual(fx.current().syncPlan, syncPlan);
      assert.deepEqual(fx.current().pendingSync, [path, second]);
    });
  }
});

test("pre-Archive recovery re-verifies legacy omissions and already-synced no-op plans", async (t) => {
  for (const omitted of [true, false]) {
    await t.test(omitted ? "spec omission" : "already synchronized", async (caseTest) => {
      const fx = fixture(caseTest, "archive");
      const older = { ...base, version: evidenceVersion - 1, full: "older", implementation: "older digest" };
      const syncPlan: SyncPlan = {
        destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs",
        omitted, specRulesChecked: true,
        updates: omitted ? [] : [{ path: "/work/openspec/specs/fixture/spec.md", delta: "/work/delta", baseline: "same", expected: "same" }],
      };
      fx.runs.save({ ...fx.current(), state: "paused", attemptId: omitted ? undefined : fx.attempt.id,
        verified: older, synced: older, syncPlan, pendingSync: [] });
      fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
      fx.state.displayStatus = "idle";
      fx.start();
      fx.controls.resume("parent", fx.run.id);
      await until(() => fx.current().phase === "verify" && fx.state.sent === 1);
      assert.equal(fx.current().verified, undefined);
      assert.equal(fx.current().synced, undefined);
      assert.equal(fx.current().syncPlan, undefined);
      assert.equal(fx.current().pendingSync, undefined);
      assert.equal(fx.current().archiveStarted, undefined);
      assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.before.version, evidenceVersion);
      if (!omitted) assert.equal(fx.assigned().state, "settled");
    });
  }
});

test("legacy pre-Archive recovery preserves ambiguous Sync and Archive state", async (t) => {
  for (const caseName of ["Sync effects", "previous Archive clearance", "unconfirmed Archive move", "Sync receipt drift", "inventory drift"] as const) {
    await t.test(caseName, async (caseTest) => {
      const fx = fixture(caseTest, "archive");
      const older = { ...base, version: evidenceVersion - 1, full: "older", implementation: "older digest" };
      const syncPlan: SyncPlan = {
        destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs",
        omitted: false, specRulesChecked: true,
        updates: [{ path: "/work/openspec/specs/fixture/spec.md", delta: "/work/delta", baseline: "before",
          expected: caseName === "Sync effects" ? "after" : "before" }],
      };
      const archiveStarted = caseName === "unconfirmed Archive move" ? Date.now() : undefined;
      const synced = caseName === "Sync receipt drift" ? { ...older, mainSpecs: "changed" } : older;
      if (caseName === "previous Archive clearance") {
        fx.runs.saveAttempt({ ...fx.assigned(), state: "settled", clearedRequest: "request", clearedSequence: 2 });
      }
      if (caseName === "inventory drift") fx.state.syncDrift = true;
      fx.runs.save({ ...fx.current(), state: "paused", attemptId: archiveStarted ? fx.attempt.id : undefined,
        verified: older, synced, syncPlan, pendingSync: [], archiveStarted });
      fx.state.displayStatus = "idle";
      fx.start();
      fx.controls.resume("parent", fx.run.id);
      await until(() => fx.current().state === "paused" && !!fx.current().blocker);
      const ambiguousArchive = caseName === "previous Archive clearance" || caseName === "unconfirmed Archive move";
      assert.match(fx.current().blocker!, ambiguousArchive ? /Archive attempt may have started/ : /unwritten baseline could not be confirmed/);
      assert.equal(fx.current().phase, "archive");
      assert.equal(fx.current().attemptId, undefined);
      assert.equal(fx.current().archiveStarted, archiveStarted);
      assert.deepEqual(fx.current().synced, synced);
      assert.deepEqual(fx.current().syncPlan, syncPlan);
      assert.deepEqual(fx.current().pendingSync, []);
    });
  }
});

test("Archive clearance requires a saved rules check and current verification evidence", async (t) => {
  const fx = fixture(t, "archive");
  const syncPlan: SyncPlan = {
    destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", updates: [], omitted: true, specRulesChecked: true,
  };
  fx.runs.save({ ...fx.current(), verified: base, synced: base, syncPlan });
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  const { specRulesChecked: _, ...oldPlan } = syncPlan;
  fx.runs.save({ ...fx.current(), syncPlan: oldPlan as SyncPlan });
  assert.match((await fx.tool("archive_ready")).content[0].text, /no proof.*specs rules/);
  assert.equal(fx.current().archiveStarted, undefined);

  fx.runs.save({ ...fx.current(), syncPlan });
  fx.state.evidence = { ...base, implementation: "late drift" };
  assert.match((await fx.tool("archive_ready")).content[0].text, /Verification evidence changed/);
  assert.equal(fx.current().archiveStarted, undefined);
  fx.state.evidence = base;
  assert.match((await fx.tool("archive_ready")).content[0].text, /Archive clearance granted/);
  assert.ok(fx.current().archiveStarted);
});

test("Sync recovery waits for BB background commands before cleaning the recorded stage", async (t) => {
  const fx = fixture(t, "sync");
  const path = "/work/openspec/specs/fixture/spec.md";
  fx.runs.save({ ...fx.current(), verified: base, pendingSync: [path],
    syncPlan: { destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs, inventory: "specs", omitted: false, specRulesChecked: true,
      updates: [{ path, delta: "/work/delta", baseline: "old", baselineMode: 0o644, expected: "expected" }] } });
  fx.state.syncPending = [path];
  assert.equal((await fx.tool("begin", { roots: ["/work"] })).isError, false);
  assert.equal((await fx.tool("sync_file", { path })).isError, false);
  const stages = fx.assigned().syncStages;

  fx.state.displayStatus = "idle";
  fx.state.background = true;
  fx.start();
  await until(() => fx.current().blocker?.includes("background commands") === true);
  assert.deepEqual(fx.state.cleanedStages, []);
  fx.state.background = false;
  fx.wake(fx.run.id);
  await until(() => fx.current().state === "paused");
  assert.deepEqual(fx.state.cleanedStages, stages);
  assert.equal(fx.assigned().syncStages, undefined);
  assert.match(fx.current().blocker ?? "", /without a current structured result/);
  fx.controls.resume("parent", fx.run.id);
  await until(() => fx.current().state === "running" && !!fx.current().attemptId && fx.current().attemptId !== fx.attempt.id);
  assert.equal(fx.runs.getAttempt(fx.current().attemptId)?.phase, "sync");
  assert.equal(fx.current().syncPlan?.updates[0].baseline, "old");
  assert.deepEqual(fx.state.cleanedStages, stages);
});

test("a provider's JSON string scope decision is validated before recording it", async (t) => {
  const fields = { question: "Use Blue?", evidence: "The native answer was Blue.", consequence: "The fixture will use Blue." };
  for (const encoded of [JSON.stringify(fields), JSON.stringify(JSON.stringify(fields))]) {
    const fx = fixture(t, "propose");
    const params = { run: fx.run.id, attempt: fx.attempt.id, action: "result", kind: "blocked" };
    for (const invalid of ["{bad json", JSON.stringify({ ...fields, consequence: undefined, consequences: fields.consequence })]) {
      assert.equal((await fx.tool("result", workerParameters.parse({ ...params, decision: invalid }))).isError, true);
      assert.equal(fx.assigned().result, undefined);
    }
    assert.equal((await fx.tool("result", workerParameters.parse({ ...params, decision: encoded }))).isError, false);
    assert.deepEqual(fx.assigned().result?.decision, fields);
    assert.match(fx.state.workerConfig, /question, evidence, and consequence\./);
  }
});

test("each phase selects the documented skill or an independent read-only Review", async (t) => {
  const fx = fixture(t);
  const guide = await readFile(new URL("../README.md", import.meta.url), "utf8");
  const expected = {
    propose: "openspec-propose", review: null, revise: "openspec-update-change", apply: "openspec-apply-change",
    verify: "openspec-verify-change", sync: "openspec-sync-specs", archive: "openspec-archive-change",
  } as const;
  assert.deepEqual(phaseSkills, expected);
  for (const phase of Object.keys(expected) as Phase[]) {
    const name = expected[phase];
    const work = assignment({ ...fx.run, phase }, base, name ? { name, origin: "project", argumentHint: null } : undefined);
    const [part] = assignmentInput(work);
    const row = guide.split("\n").find((line) => line.toLowerCase().startsWith(`| ${phase} |`));
    assert.ok(row);
    if (name) {
      const [mention] = part.mentions;
      assert.equal(mention.start, 0, "The provider receives the change name as the first command argument");
      assert.equal(part.text.slice(mention.start, mention.end), `/${name}`);
      assert.equal(part.text.slice(mention.end).split("\n")[0], " fixture");
      assert.ok(row.includes(`/${name}`));
    } else {
      assert.equal(work.role, "reviewer");
      assert.match(part.text, /Independently review.*Read-only/);
      assert.equal(part.mentions.length, 0);
      assert.match(row, /read-only/);
    }
    if (phase === "propose") assert.match(part.text, /proposal_created immediately/);
    if (phase === "sync") assert.match(part.text, /main-spec writes only through these commands/);
    if (phase === "archive") assert.match(part.text, /archive_claim.*command once/);
  }
});

test("new worker spawn titles include the role and change name", async (t) => {
  const workspace = { checkout: "/work", planningRoot: "/work", changeDir: "/work/openspec/changes/add-search" };
  for (const [phase, role, title] of [
    ["propose", "author", "Author · add-search"],
    ["review", "reviewer", "Reviewer · add-search"],
    ["apply", "implementer", "Implementer · add-search"],
    ["verify", "verifier", "Verifier · add-search"],
  ] as const) {
    await t.test(role, async (ct) => {
      const fx = fixture(ct, phase, false, workspace, base, "add-search");
      fx.runs.save({ ...fx.current(), attemptId: undefined });
      fx.state.simulateWorkers = true;
      fx.start();
      await until(() => fx.state.spawnedWorkers.length > 0);
      assert.deepEqual(fx.state.spawnedWorkers, [{ role, title }]);
    });
  }
});

test("spawn and follow-up deliver the pinned skill despite a same-name command", async (t) => {
  for (const source of ["catalog", "native", "missing"]) {
    await t.test(source, async (ct) => {
      const workspace = { checkout: "/work", planningRoot: "/plans", store: "selected", changeDir: "/plans/openspec/changes/fix-two" };
      const fx = fixture(ct, "apply", source !== "catalog", workspace, base, "fix-two");
      fx.state.catalog = [{ name: "openspec-apply-change", source: "command", origin: "builtin", argumentHint: "wrong" }];
      if (source === "catalog") fx.state.catalog.push({ name: "openspec-apply-change", source: "skill", origin: "project", argumentHint: "CHANGE" });
      if (source === "native") fx.state.nativeOrigin = "user";
      fx.runs.save({ ...fx.current(), attemptId: undefined });
      fx.state.allowSpawn = true;
      fx.start();
      await until(() => fx.state.selections.length > 0 || fx.current().state === "paused");
      if (source === "missing") {
        assert.match(fx.current().blocker ?? "", /apply.*unavailable openspec-apply-change.*codex/);
        assert.equal(fx.state.selections.length, 0);
        assert.equal(fx.current().attemptId, undefined);
        return;
      }
      const [sent] = fx.state.selections;
      assert.equal(sent.threadId, source === "catalog" ? "spawned" : "worker");
      if (source === "catalog") assert.equal(sent.providerId, "codex");
      const [part] = sent.input;
      const [mention] = part.mentions;
      assert.equal(mention.resource.source, "skill");
      assert.equal(mention.resource.origin, source === "catalog" ? "project" : "user");
      assert.equal(mention.resource.argumentHint, source === "catalog" ? "CHANGE" : null);
      assert.equal(part.text.slice(mention.start).split("\n")[0], "/openspec-apply-change fix-two");
      assert.match(part.text, /"provider":"codex","checkout":"\/work"/);
      assert.match(part.text, /Keep --store "selected"/);
      assert.deepEqual(assignmentInput(fx.runs.getAttempt(fx.current().attemptId)!), sent.input);
    });
  }
});

const repairFindings = [
  { location: "reader.ts:12", expected: "Retain the thread ID", evidence: "The second page drops the ID." },
  { location: "reader.ts:29", expected: "Include the last reply", evidence: "The final reply is missing." },
];

test("checked tasks go through two independent repair rounds before Sync", async (t) => {
  const fx = fixture(t, "verify");
  fx.runs.bindWorker(fx.run.id, "implementer", "implementation");
  fx.runs.save({ ...fx.current(), startedApply: true, reviewedApplyStarted: true });
  fx.state.acceptAssignments = true;
  fx.state.distinctRequests = true;
  const path = "/work/openspec/specs/fixture/spec.md";
  fx.state.prepareSync = () => ({ destination: "/archive/fixture", planDigest: base.plan, baselineDigest: base.mainSpecs,
    inventory: "specs", omitted: false, specRulesChecked: true, updates: [{ path, delta: "/delta", baseline: null, expected: "fixed", creationMode: 0o644 }] });
  fx.state.syncPending = [path];
  const tasks = structuredClone(fx.state.tasks);
  const submit = async (worker: string, kind: string, findings = [] as typeof repairFindings, repair?: string) => {
    const attempt = fx.current().attemptId;
    const begin = await fx.tool("begin", { attempt, roots: ["/work"] }, worker);
    assert.equal(begin.isError, false, begin.content[0].text);
    if (repair) fx.state.evidence = { ...base, full: repair, implementation: repair };
    const result = await fx.tool("result", { attempt, kind, findings, checks: [repair ?? "checked both pages"], liveProcesses: [] }, worker);
    assert.equal(result.isError, false, result.content[0].text);
    fx.state.displayStatus = "idle";
    fx.wake(fx.run.id);
  };
  const delivered = async (count: number, phase: Phase, worker: string, findings: typeof repairFindings) => {
    await until(() => fx.state.selections.length >= count || fx.current().state === "paused");
    assert.equal(fx.current().phase, phase, fx.current().blocker);
    const sent = fx.state.selections[count - 1];
    assert.ok(sent, fx.current().blocker);
    assert.equal(sent.threadId, worker);
    assert.equal(sent.input[0].mentions[0].resource.name, phaseSkills[phase]);
    assert.deepEqual(fx.current().repairFindings ?? [], findings);
    if (findings.length) assert.ok(sent.input[0].text.includes(`Findings: ${JSON.stringify(findings)}`));
    if (phase === "apply") assert.match(sent.input[0].text, /Even with all tasks checked.*Keep the reviewed task text intact/);
    if (phase !== "sync") assert.equal(fx.state.selections.some(({ input }) => input[0].mentions[0]?.resource.name === phaseSkills.sync), false);
  };
  await submit("worker", "findings", repairFindings);
  fx.start();
  await delivered(1, "apply", "implementation", repairFindings);
  await submit("implementation", "done", [], "fixed thread ID; pagination regression passed");
  await delivered(2, "verify", "worker", repairFindings);
  const remaining = repairFindings.slice(1);
  await submit("worker", "findings", remaining);
  await delivered(3, "apply", "implementation", remaining);
  await fx.reload();
  await submit("implementation", "done", [], "fixed last reply; end-of-page regression passed");
  await delivered(4, "verify", "worker", remaining);
  await submit("worker", "clean");
  await delivered(5, "sync", "implementation", []);
  assert.deepEqual(fx.state.tasks, tasks);
  assert.deepEqual(fx.current().implementationRounds?.map((round) => round.findings), [repairFindings, remaining]);
  assert.equal(fx.runs.attempts(fx.run.id).filter((attempt) => attempt.phase === "apply" && attempt.result?.checks.length).length, 2);
});

test("changed recovery checkout returns outstanding findings to the original verifier", async (t) => {
  const fx = fixture(t, "apply");
  fx.runs.bindWorker(fx.run.id, "verifier", "verifier");
  fx.runs.save({ ...fx.current(), attemptId: undefined, followupEvidence: base, startedApply: true, reviewedApplyStarted: true, repairFindings });
  fx.state.evidence = { ...base, full: "recovered repair", implementation: "recovered repair" };
  await fx.reload();
  await until(() => fx.state.selections.length === 1);
  assert.equal(fx.state.selections[0].threadId, "verifier");
  assert.equal(fx.current().phase, "verify");
  assert.ok(fx.state.selections[0].input[0].text.includes(JSON.stringify(repairFindings)));
});

test("Verify retains the outstanding repairs when repetition or the eight-round limit pauses Apply", async (t) => {
  for (const repeat of [true, false]) {
    const fx = fixture(t, "verify");
    fx.runs.save({ ...fx.current(), implementationRounds: repeat ? [{ digest: base.full, findings: repairFindings }] :
      Array.from({ length: 7 }, (_, index) => ({ digest: String(index), findings: repairFindings })) });
    const work = fx.assigned();
    fx.runs.saveAttempt({ ...work, input: work.input + "\n\nFindings: " + JSON.stringify(repairFindings) });
    assert.equal((await fx.tool("begin")).isError, false);
    assert.equal((await fx.tool("result", { kind: "findings", findings: repairFindings, checks: [], liveProcesses: [] })).isError, false);
    fx.state.displayStatus = "idle";
    fx.start();
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker ?? "", repeat ? /same findings/ : /eight-round/);
    assert.equal(fx.current().phase, "apply");
    assert.deepEqual(fx.current().repairFindings, repairFindings);
    assert.equal(fx.state.selections.length, 0);
  }
});

test("reload preserves queued skill identity and legacy text, and fences stale retries", async (t) => {
  for (const structured of [true, false]) {
    await t.test(structured ? "selected skill" : "pre-upgrade text", async (ct) => {
      const fx = fixture(ct, "apply");
      const selected = structured ? { name: phaseSkills.apply, origin: "project" as const, argumentHint: "CHANGE" } : undefined;
      const work = assignment(fx.run, base, selected);
      work.state = "claimed";
      fx.runs.saveAttempt(work);
      fx.runs.save({ ...fx.current(), attemptId: work.id });
      fx.state.catalog = [];
      const content = assignmentInput(work);
      const row = { id: "original-queued", content, originPluginId: "openspec-loop", payload: { kind: "inline" }, senderThreadId: null };
      fx.state.queue.push(row);
      fx.state.workerHistory = [];
      await fx.reload();
      await until(() => fx.runs.getAttempt(work.id)?.queuedId === row.id);
      assert.equal(fx.admit([row]).action, "proceed");
      assert.equal(fx.state.selections.length, 0);
      if (structured) {
        assert.equal(fx.admit([{ ...row, content: [{ type: "text", text: work.input }] }]).action, "reject");
        const bad = structuredClone(content);
        bad[0].mentions[0].resource.origin = "user";
        assert.equal(fx.admit([{ ...row, content: bad }]).action, "reject");
        const prefix = "[bb message from thread:parent]\n\n";
        assert.equal(assignmentMatches([{ ...content[0], text: prefix + work.input }], work, "parent"), false);
      }
      const requested = { type: "client/turn/requested", seq: 1, data: {
        requestId: "original", originPluginId: "openspec-loop", senderThreadId: null, input: content,
        execution: { permissionMode: "auto" },
      } };
      const retry = (from: string) => [
        { type: "turn/input/accepted", seq: 4, data: { clientRequestId: "retry" } },
        { type: "client/turn/requested", seq: 3, data: { requestId: "retry", retryOfRequestId: from, execution: { permissionMode: "auto" } } },
        requested,
      ];
      fx.state.queue = [];
      fx.state.workerHistory = retry("obsolete-request");
      assert.equal((await fx.tool("begin", { attempt: work.id, roots: ["/work"] })).isError, true);
      assert.equal(fx.runs.getAttempt(work.id)?.clearedRequest, undefined);
      fx.state.workerHistory = retry("original");
      assert.equal((await fx.tool("begin", { attempt: work.id, roots: ["/work"] })).isError, false);
      assert.equal(fx.runs.getAttempt(work.id)?.clearedRequest, "retry");
      assert.equal(fx.state.selections.length, 0);
    });
  }
});

test("shared-store plan findings and a clean re-review preserve the original repair handoff", async (t) => {
  const fx = fixture(t, "apply", true, { checkout: "/work", planningRoot: "/plans", store: "shared", changeDir: "/plans/openspec/changes/fixture" });
  fx.runs.bindWorker(fx.run.id, "reviewer", "review-worker");
  fx.runs.bindWorker(fx.run.id, "author", "author-worker");
  fx.runs.bindWorker(fx.run.id, "verifier", "verify-worker");
  // Restore a saved pre-upgrade repair, then observe another change's updated main specs.
  fx.runs.save({ ...fx.current(), startedApply: true, reviewedApplyStarted: true, attemptId: undefined, followupEvidence: base,
    ...{ nextFindings: repairFindings } });
  fx.state.evidence = { ...base, mainSpecs: "peer Sync", full: "peer Sync" };
  fx.state.acceptAssignments = true;
  fx.state.distinctRequests = true;
  await fx.reload();
  const planFindings = [{ location: "spec.md", expected: "Use the shared name", evidence: "The main spec renamed the field." }];
  const round = async (index: number, phase: Phase, worker: string, assigned: typeof repairFindings,
    kind: string, findings: typeof repairFindings = []) => {
    await until(() => fx.state.selections.length >= index || fx.current().state === "paused");
    const sent = fx.state.selections[index - 1];
    assert.ok(sent, fx.current().blocker);
    assert.equal(fx.current().phase, phase);
    assert.equal(sent.threadId, worker);
    const line = sent.input[0].text.split("\n").find((line) => line.startsWith("Findings: "));
    assert.deepEqual(line ? JSON.parse(line.slice("Findings: ".length)) : [], assigned);
    assert.deepEqual(fx.current().repairFindings, repairFindings);
    const attempt = fx.current().attemptId!;
    const begin = await fx.tool("begin", { attempt, roots: ["/work", "/plans"] }, worker);
    assert.equal(begin.isError, false, begin.content[0].text);
    if (phase === "apply") {
      for (const checks of [[], ["  "]]) {
        const empty = await fx.tool("result", { attempt, kind, checks, findings, liveProcesses: [] }, worker);
        assert.match(empty.content[0].text, /regression checks/);
        assert.equal(fx.runs.getAttempt(attempt)?.result, undefined);
      }
      fx.state.evidence = { ...fx.state.evidence, implementation: "repaired", full: "repaired" };
    }
    const result = await fx.tool("result", { attempt, kind, checks: ["Both pagination regressions passed."], findings, liveProcesses: [] }, worker);
    assert.equal(result.isError, false, result.content[0].text);
    fx.state.displayStatus = "idle";
    fx.wake(fx.run.id);
  };
  await round(1, "review", "review-worker", [], "findings", planFindings);
  await round(2, "revise", "author-worker", planFindings, "done");
  await round(3, "review", "review-worker", [], "clean");
  await round(4, "apply", "worker", repairFindings, "done");
  await round(5, "verify", "verify-worker", repairFindings, "clean");
  await until(() => fx.current().phase === "sync");
  assert.deepEqual(fx.current().repairFindings, []);
});

test("a proposed acceptance change is decided before editing and only the revised plan returns through Review", async (t) => {
  for (const disposition of ["proceed", "reject"] as const) {
    await t.test(disposition, async (ct) => {
      const fx = fixture(ct, "apply");
      fx.runs.save({ ...fx.current(), startedApply: true, reviewedApplyStarted: true, approvedTasks: fx.state.tasks,
        repairFindings, attemptId: undefined });
      fx.runs.bindWorker(fx.run.id, "author", "author");
      fx.runs.bindWorker(fx.run.id, "reviewer", "reviewer");
      fx.state.acceptAssignments = true;
      fx.state.distinctRequests = true;
      fx.start();
      await until(() => fx.state.selections.length === 1);
      const attempt = fx.current().attemptId!;
      const question = { question: "May replies arrive out of order?", evidence: "The approved plan requires ordering.",
        consequence: "Replace clause 2.3 with stable thread IDs and allow duplicate sequence numbers." };
      const report = (decision: object) => fx.tool("result", { attempt, kind: "blocked", decision: JSON.stringify(decision),
        checks: [], findings: [], liveProcesses: [] });
      assert.equal((await report(question)).isError, true);
      assert.equal((await report({ ...question, planRevision: true })).isError, false);
      fx.state.displayStatus = "idle";
      await until(() => !!fx.current().decision);
      await fx.reload();
      const pending = fx.current().decision!;
      assert.equal(pending.planRevision, true);
      const answer = disposition === "proceed" ? "Approved as proposed." : "Keep the existing ordering.";
      assert.throws(() => fx.controls.answer("parent", fx.run.id, attempt, pending.id, answer), /disposition/);
      assert.deepEqual(fx.state.evidence, base);
      fx.controls.answer("parent", fx.run.id, attempt, pending.id, answer, disposition);
      await until(() => fx.state.selections.length === 2);
      const send = fx.state.selections[1];
      assert.ok(send.input[0].text.includes(answer));
      assert.ok(send.input[0].text.includes(question.evidence));
      assert.ok(send.input[0].text.includes(question.consequence));
      assert.ok(send.input[0].text.includes(`"planRevision":"${disposition}"`));
      assert.deepEqual(fx.current().repairFindings, repairFindings);
      if (disposition === "reject") {
        assert.equal(fx.current().phase, "apply");
        assert.equal(send.threadId, "worker");
        assert.deepEqual(fx.current().reviewed, base);
        return;
      }
      assert.equal(send.threadId, "author");
      assert.equal(send.input[0].mentions[0].resource.name, phaseSkills.revise);
      assert.equal(fx.current().reviewed, undefined);
      const revise = fx.current().attemptId!;
      assert.equal((await fx.tool("begin", { attempt: revise, roots: ["/work"] }, "author")).isError, false);
      fx.state.tasks = fx.state.tasks.map((task) => ({ ...task, done: false }));
      fx.state.remaining = fx.state.tasks.length;
      fx.state.evidence = { ...base, plan: "authorized revision", meaning: "unordered replies", full: "revised plan" };
      assert.equal((await fx.tool("result", { attempt: revise, kind: "done", checks: ["validated revised plan"], findings: [], liveProcesses: [] }, "author")).isError, false);
      fx.state.displayStatus = "idle";
      await until(() => fx.state.selections.length === 3);
      assert.equal(fx.state.selections[2].threadId, "reviewer");
      const review = fx.current().attemptId!;
      assert.equal((await fx.tool("begin", { attempt: review }, "reviewer")).isError, false);
      assert.equal((await fx.tool("result", { attempt: review, kind: "clean", checks: [], findings: [], liveProcesses: [] }, "reviewer")).isError, false);
      fx.state.displayStatus = "idle";
      await until(() => fx.state.selections.length === 4);
      assert.equal(fx.current().phase, "apply");
      assert.equal(fx.state.selections[3].threadId, "worker");
      assert.equal(fx.current().reviewed?.meaning, "unordered replies");
      assert.ok(fx.state.selections[3].input[0].text.includes(JSON.stringify(repairFindings)));
    });
  }
});

test("a pre-upgrade Verify checkpoint restores outstanding repairs and respects a subsequent clean verdict", async (t) => {
  for (const checkpoint of ["after Apply", "after clean and closeout", "after discarded clean"] as const) {
    await t.test(checkpoint, async (ct) => {
      const fx = fixture(ct, "verify");
      const run = { ...fx.current(), startedApply: true, reviewedApplyStarted: true, attemptId: undefined,
        implementationRounds: [{ digest: base.full, findings: repairFindings }] };
      const recorded = (phase: Phase, kind: "clean" | "done" | "findings") => {
        const attempt = assignment({ ...run, phase }, base);
        fx.runs.saveAttempt({ ...attempt, state: "settled", result: { kind, checks: ["checked"],
          findings: kind === "findings" ? repairFindings : [], liveProcesses: [] } });
      };
      recorded("verify", "findings");
      recorded("apply", "done");
      if (checkpoint !== "after Apply") recorded("verify", "clean");
      if (checkpoint === "after clean and closeout") recorded("sync", "done");
      fx.runs.save(run);
      fx.state.evidence = { ...base, implementation: "fixed ID", full: "fixed ID" };
      fx.state.acceptAssignments = true;
      await fx.reload();
      await until(() => fx.state.selections.length > 0);
      const input = fx.state.selections[0].input[0];
      assert.equal(input.mentions[0].resource.name, phaseSkills.verify);
      const pending = checkpoint !== "after clean and closeout";
      assert.equal(input.text.includes(JSON.stringify(repairFindings)), pending);
      assert.deepEqual(fx.current().repairFindings, pending ? repairFindings : []);
    });
  }
});

test("an already-issued Verify settles under its original identity and only a fully informed verdict clears Sync", async (t) => {
  for (const informed of [false, true]) {
    await t.test(informed ? "received findings" : "omitted findings", async (ct) => {
      const fx = fixture(ct, "verify");
      const attempt = fx.assigned();
      const input = informed ? attempt.input + "\n\nFindings: " + JSON.stringify(repairFindings) : attempt.input;
      fx.runs.saveAttempt({ ...attempt, input });
      fx.runs.save({ ...fx.current(), startedApply: true, reviewedApplyStarted: true,
        implementationRounds: [{ digest: base.full, findings: repairFindings }] });
      fx.state.acceptAssignments = true;
      fx.state.distinctRequests = true;
      await fx.reload();
      assert.equal((await fx.tool("begin")).isError, false);
      const clean = { kind: "clean", checks: ["independent checks"], findings: [], liveProcesses: [] };
      assert.equal((await fx.tool("result", clean)).isError, false);
      fx.state.displayStatus = "idle";
      fx.wake(fx.run.id);
      await until(() => fx.assigned().state === "settled");
      assert.equal(fx.assigned().input, input);
      if (!informed) {
        await until(() => fx.state.assignmentSends > 0);
        assert.equal(fx.current().phase, "verify");
        assert.equal(fx.current().verified, undefined);
        const replacement = fx.current().attemptId!;
        assert.notEqual(replacement, attempt.id);
        const [send] = fx.state.selections;
        assert.equal(send.threadId, "worker");
        assert.ok(send.input[0].text.includes(JSON.stringify(repairFindings)));
        assert.equal((await fx.tool("begin", { attempt: replacement })).isError, false);
        assert.equal((await fx.tool("result", { attempt: replacement, ...clean })).isError, false);
        fx.state.displayStatus = "idle";
        fx.wake(fx.run.id);
      }
      await until(() => fx.current().phase === "sync");
      assert.deepEqual(fx.current().repairFindings, []);
      assert.equal(fx.runs.attempts(fx.run.id).filter((work) => work.phase === "verify").length, informed ? 1 : 2);
    });
  }
});

function pendingHandoff(fx: ReturnType<typeof fixture>) {
  fx.state.proposal = "original directory";
  const { plan, mainSpecs } = fx.state.evidence;
  const run = { ...fx.current(), request: { ...fx.run.request, fromExistingPlan: true }, handoff: { identity: fx.state.proposal, plan, mainSpecs } };
  fx.runs.save(run);
  return run;
}

test("first Review compares admission evidence across reload, dispatch, entry and resume", async (t) => {
  for (const field of ["plan", "mainSpecs", "identity"] as const) {
    for (const boundary of ["intent", "delivered"]) {
      await t.test(field + " changed at " + boundary, async (c) => {
        const fx = fixture(c, "review");
        const run = pendingHandoff(fx);
        assert.match(assignment(run, base).input, /before reading the existing plan/);
        const drift = () => {
          if (field === "identity") fx.state.proposal = "replacement directory";
          else fx.state.evidence = { ...base, [field]: "changed", full: "changed" };
        };
        if (boundary === "intent") fx.runs.saveAttempt({ ...fx.assigned(), state: "intent", requestId: undefined });
        await fx.reload(drift);
        if (boundary === "delivered") {
          const denied = await fx.tool("begin");
          assert.ok(denied.isError);
          assert.match(denied.content[0].text, /accepted handoff/);
          assert.equal(fx.assigned().clearedRequest, undefined);
        }
        await until(() => fx.current().state === "paused");
        assert.match(fx.current().blocker!, /accepted handoff/);
        assert.equal(fx.state.assignmentSends, 0);
        assert.deepEqual(fx.current().handoff, run.handoff);
        if (boundary === "intent" && field === "mainSpecs") {
          fx.controls.resume(run.parentId, run.id);
          await until(() => fx.current().state === "paused");
          assert.equal(fx.state.assignmentSends, 0);
          fx.state.evidence = base;
          fx.state.acceptAssignments = true;
          fx.controls.resume(run.parentId, run.id);
          await until(() => fx.state.assignmentSends === 1);
          const allowed = await fx.tool("begin", { attempt: fx.current().attemptId });
          assert.equal(allowed.isError, false, allowed.content[0].text);
          assert.equal(fx.current().handoff, undefined);
        }
      });
    }
  }
});

function firstReviewPeer(fx: ReturnType<typeof fixture>) {
  const peer = fx.runs.start({ ...fx.run, parentId: "peer", workspace: { ...fx.run.workspace,
    checkout: "/peer", changeDir: "/work/openspec/changes/peer" } }, { change: "peer", brief: "Separate change" });
  fx.runs.save({ ...peer, phase: "sync", state: "paused" });
  fx.runs.claimCloseout(peer);
  return peer;
}

async function checkFirstReviewAfterPeerSync(fx: ReturnType<typeof fixture>, peer: Run, restored: boolean) {
  const run = fx.current();
  if (restored) {
    fx.state.evidence = base;
    fx.runs.save({ ...peer, phase: "sync", state: "stopped" });
    fx.runs.release(peer.id);
    await until(() => fx.state.assignmentSends === 1);
    assert.equal(fx.runs.syncWrite(peer.id), null);
    assert.equal(fx.runs.workers(run.id).reviewer, "worker");
    assert.deepEqual(fx.current().handoff, run.handoff);
    const allowed = await fx.tool("begin", { attempt: fx.current().attemptId });
    assert.equal(allowed.isError, false, allowed.content[0].text);
    assert.equal(fx.current().handoff, undefined);
  } else {
    fx.state.evidence = { ...base, mainSpecs: "changed", full: "changed" };
    fx.runs.recordMainSpecs({ ...peer, verified: base }, fx.state.evidence);
    fx.runs.clearSyncWrite(peer.id);
    fx.runs.releaseCloseout(peer);
    await until(() => fx.current().state === "paused");
    assert.match(fx.current().blocker!, /accepted handoff/);
    assert.deepEqual(fx.current().handoff, run.handoff);
    assert.equal(fx.state.assignmentSends, 0);
  }
}

test("first Review recovers when a peer writes during snapshot capture", async (t) => {
  for (const boundary of ["initial", "saved intent", "begin"]) {
    for (const restored of [true, false]) {
      await t.test(`${boundary}, ${restored ? "restored" : "changed"} baseline`, async (c) => {
        const fx = fixture(c, "review");
        const run = pendingHandoff(fx);
        const peer = firstReviewPeer(fx);
        if (boundary === "initial") fx.runs.save({ ...run, attemptId: undefined });
        if (boundary === "saved intent") {
          fx.runs.saveAttempt({ ...fx.assigned(), state: "intent", requestId: undefined });
          // A receipt since the saved intent makes dispatch recapture before checking the handoff.
          fx.runs.recordMainSpecs({ ...peer, verified: { ...base, mainSpecs: "older" } }, base);
        }
        fx.state.acceptAssignments = true;
        fx.state.onSnapshot = async () => {
          fx.state.onSnapshot = undefined;
          fx.runs.recordSyncWrite(peer.id, base);
          throw new Error("Worktree file changed before reading the main spec.");
        };
        if (boundary === "begin") {
          const denied = await fx.tool("begin");
          assert.equal(denied.isError, true);
          assert.equal(denied.content[0].text, peerSyncWait);
          fx.state.completedRequest = true;
          fx.state.displayStatus = "idle";
        }
        fx.start();
        await until(() => fx.current().blocker === peerSyncWait || fx.current().state === "paused");
        assert.equal(fx.current().state, "running", fx.current().blocker);
        assert.deepEqual(fx.current().handoff, run.handoff);
        assert.equal(fx.assigned().clearedRequest, undefined);
        assert.equal(fx.state.assignmentSends, 0);

        await checkFirstReviewAfterPeerSync(fx, peer, restored);
      });
    }
  }
});

test("first Review distinguishes a completed peer receipt from a stable capture failure", async (t) => {
  const fx = fixture(t, "review");
  const run = pendingHandoff(fx);
  const peer = firstReviewPeer(fx);
  let reads = 0;
  fx.state.onSnapshot = async () => {
    if (++reads === 1) {
      fx.runs.recordSyncWrite(peer.id, base);
      assert.ok(fx.runs.restoreSync(peer.id, fx.runs.syncWrite(peer.id)!));
      throw new Error("Main spec changed during capture.");
    }
    throw new Error("The checkout is unreadable.");
  };
  const denied = await fx.tool("begin");
  assert.ok(denied.isError);
  assert.equal(denied.content[0].text, peerSyncWait);
  assert.ok((await fx.tool("begin")).isError);
  assert.equal(reads, 2);
  assert.equal(fx.current().blocker, "The checkout is unreadable.");
  assert.equal(fx.current().state, "paused");
  assert.deepEqual(fx.current().handoff, run.handoff);
  assert.equal(fx.assigned().clearedRequest, undefined);
});

test("a delivered first reviewer denied begin waits for peer Sync settlement", async (t) => {
  for (const outcome of ["silent", "blocked", "scope decision"]) {
    for (const restored of outcome === "scope decision" ? [true] : [true, false]) {
      await t.test(`${outcome}, ${restored ? "restored" : "changed"} baseline`, async (c) => {
        const fx = fixture(c, "review");
        const run = pendingHandoff(fx);
        const peer = firstReviewPeer(fx);
        fx.runs.recordSyncWrite(peer.id, base);
        fx.state.evidence = { ...base, mainSpecs: "partial", full: "partial" };
        const waiting = await fx.tool("begin");
        assert.equal(waiting.isError, true);
        assert.equal(waiting.content[0].text, peerSyncWait);
        assert.equal(fx.assigned().clearedRequest, undefined);

        const decision = { question: "Which API version is in scope?", evidence: "The brief names two versions.", consequence: "Review scope differs." };
        if (outcome !== "silent") {
          const reported = await fx.tool("result", { kind: "blocked", checks: [peerSyncWait], findings: [], liveProcesses: [],
            decision: outcome === "scope decision" ? decision : undefined });
          assert.equal(reported.isError, false, reported.content[0].text);
        }
        fx.state.completedRequest = true;
        fx.state.displayStatus = "idle";
        fx.state.acceptAssignments = true;
        if (restored && outcome !== "scope decision") fx.state.evidence = base;
        fx.start();
        await until(() => fx.assigned().state === "settled" || fx.current().state === "paused");
        if (outcome === "scope decision") {
          const paused = fx.current();
          assert.equal(paused.state, "paused");
          assert.equal(paused.decision?.question, decision.question);
          fx.controls.answer(run.parentId, run.id, fx.attempt.id, paused.decision!.id, "Review v2.");
        }
        assert.equal(fx.current().state, "running");
        await until(() => fx.current().blocker === peerSyncWait);
        assert.deepEqual(fx.current().handoff, run.handoff);
        assert.equal(fx.state.assignmentSends, 0);

        await checkFirstReviewAfterPeerSync(fx, peer, restored);
      });
    }
  }
});

test("external plan rounds reuse the reviewer and author and bind first Apply to eligible reviewed tasks", async (t) => {
  for (const mode of ["clean", "two revisions", "checked during revision", "ordinary author"]) {
    await t.test(mode, async (c) => {
      const ordinary = mode === "ordinary author";
      const fx = fixture(c, "review", false);
      const run = ordinary ? fx.current() : pendingHandoff(fx);
      if (ordinary) fx.runs.bindWorker(run.id, "author", "worker");
      fx.runs.save({ ...run, attemptId: undefined });
      fx.state.simulateWorkers = true;
      fx.state.acceptAssignments = true;
      fx.state.remaining = 1;
      fx.state.tasks = [{ line: 3, description: "Add greeting", done: false }];
      fx.state.reviewSync = (reviewed, unstarted) => {
        assert.equal(reviewed.plan, fx.state.evidence.plan);
        if (ordinary) return true;
        assert.equal(unstarted, true);
        if (mode === "checked during revision") throw new Error("The reviewed tasks must be unchecked.");
        return [{ line: 3, description: "Add greeting" }];
      };
      fx.start();
      async function turn(phase: Phase, role: "reviewer" | "author", kind: string, round: number) {
        await until(() => fx.current().phase === phase && fx.runs.getAttempt(fx.current().attemptId)?.state === "acknowledged");
        const attempt = fx.current().attemptId!;
        const threadId = fx.runs.workers(run.id)[role]!;
        const entry = await fx.tool("begin", { attempt, roots: ["/work"] }, threadId);
        assert.equal(entry.isError, false, entry.content[0].text);
        if (phase === "revise") fx.state.evidence = { ...base, plan: "revision " + round, artifacts: "revision " + round, full: "revision " + round };
        const findings = kind === "findings" ? [{ location: "tasks.md", expected: "Clarify task " + round, evidence: "Missing detail" }] : [];
        const result = await fx.tool("result", { attempt, kind, checks: [], findings, liveProcesses: [] }, threadId);
        assert.equal(result.isError, false, result.content[0].text);
        fx.state.displayStatus = "idle";
        fx.wake(run.id);
      }
      if (mode !== "clean") {
        for (let round = 1; round <= (mode === "two revisions" ? 2 : 1); round++) {
          await turn("review", "reviewer", "findings", round);
          await turn("revise", "author", "done", round);
        }
      }
      await turn("review", "reviewer", "clean", 0);
      assert.equal(fx.current().handoff, undefined);
      if (mode === "checked during revision") {
        await until(() => fx.current().state === "paused");
        assert.match(fx.current().blocker!, /unchecked/);
        assert.equal(fx.current().phase, "review");
      } else {
        await until(() => fx.current().phase === "apply");
        assert.deepEqual(fx.current().approvedTasks, [{ line: 3, description: "Add greeting" }]);
        if (mode === "clean") {
          fx.state.evidence = { ...base, full: "drift after review", plan: "changed" };
          await until(() => fx.current().phase === "review" || fx.runs.workers(run.id).implementer !== undefined);
          if (fx.current().phase === "apply") assert.equal((await fx.tool("begin", { attempt: fx.current().attemptId, roots: ["/work"] }, "implementer")).isError, true);
          assert.ok(!fx.current().startedApply);
        }
      }
      assert.equal(fx.state.spawnedWorkers.filter(({ role }) => role === "reviewer").length, 1);
      assert.equal(fx.state.spawnedWorkers.filter(({ role }) => role === "author").length, ordinary || mode === "clean" ? 0 : 1);
    });
  }
});
