import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { experimental_BbHttpError, type BbPluginApi, type PluginCliContext } from "@get-bb/plugin-sdk";
import registerPlugin, { agentConfiguration } from "../server.ts";
import { loopCommand } from "../src/cli.ts";
import { closeoutContract } from "../src/closeout.ts";
import { registerExecutionUi } from "../src/execution-ui.ts";
import { directiveHandoffId, loopPreviewDirective, loopRunTabId, loopUiRpcContract, ownerExecutionsTag, panelHandoffId } from "../src/ui-contract.ts";
import { currentExecution, executionView, mergeDispatch, reserveExecution, type DispatchObservation } from "../src/execution-record.ts";
import { phaseInput } from "../src/loop.ts";
import { checkDispatches } from "../src/worker-settlement.ts";
import { advanceTo, harness, lifecycleEvents, phaseCall, request, runPhase, target } from "./fixtures/workflow-harness.ts";

const workerId = "thr_fixture_review";
const conflictingId = "thr_fixture_other";
const parentId = target.owner;
const permissionMode = "accept-edits";
const reviewModel = { provider: "codex", model: "fixture-review", reasoningLevel: "medium" };
const provider = { id: reviewModel.provider, available: true, capabilities: { permissionModes: [permissionMode] } };
type Spawn = Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0];
type Send = Parameters<BbPluginApi["sdk"]["threads"]["send"]>[0];
type Events = ReturnType<typeof lifecycleEvents>;

function deferred() {
  let done!: () => void;
  const promise = new Promise<void>(resolve => { done = resolve; });
  return { promise, done };
}

function afterDispatchRead(f: { bb: BbPluginApi }, threadId: string, read: number, after: () => Promise<unknown>) {
  const events = f.bb.sdk.threads.events;
  const list = events.list;
  events.list = async input => {
    const rows = await list(input);
    if (input.threadId === threadId && input.types?.includes("client/turn/requested") && --read === 0)
      await after();
    return rows;
  };
}

const competingHistories = ["competing start", "second input on the original turn"] as const;
const liveRefusal = /exact accepted BB spawn turn|conflicting BB dispatch evidence|evidence changed concurrently/;

function competingEvents(thread: string, originalTurn: Events[number]["scope"], history: typeof competingHistories[number], offset = 0) {
  const [request, start, input] = lifecycleEvents(thread, "fixture-competing", "completed", offset);
  if (history === "competing start") return [{ ...start, seq: offset + 1 }];
  Object.assign(input.scope, originalTurn);
  return [request, { ...input, seq: offset + 2 }];
}

function contradictoryProviderSession(events: Events) {
  const rows = structuredClone(events);
  Object.assign(rows[2].data, { providerThreadId: "fixture-other-provider-session" });
  return rows;
}

test("partial dispatch facts converge without clearing a contradiction", () => {
  const start: DispatchObservation = { kind: "observed", facts: {
    turnId: "fixture-turn", providerSession: "fixture-session", started: 2, startedAt: 2,
  } };
  const acceptance: DispatchObservation = { kind: "observed", facts: {
    requestId: "fixture-request", turnId: "fixture-turn", accepted: 3,
  } };
  const otherSession: DispatchObservation = { kind: "observed", facts: {
    providerSession: "fixture-other-session", accepted: 3,
  } };
  const compatible = mergeDispatch(start, acceptance);
  assert.deepEqual(compatible, mergeDispatch(acceptance, start));
  assert.deepEqual(mergeDispatch(compatible, undefined), compatible);
  const conflict = mergeDispatch(compatible, otherSession);
  assert.deepEqual(conflict, { kind: "conflict" });
  assert.deepEqual(conflict, mergeDispatch(start, mergeDispatch(otherSession, acceptance)));
  assert.deepEqual(mergeDispatch(conflict, compatible), conflict);
});

function fixture(t: TestContext) {
  const f = harness(t);
  f.hooks.stockAccess = () => assert.fail("direct Review used Workflows");
  f.hooks.providers = () => [provider];
  f.hooks.execution = () => ({ model: reviewModel.model, reasoningLevel: reviewModel.reasoningLevel, permissionMode });
  const spawned: Spawn[] = [];
  const spawnByWorker = new Map<string, Spawn>();
  const notices: Send[] = [];
  const stopped: string[] = [];
  const archived: string[] = [];
  const children = new Map<string, { archivedAt: number | null; deletedAt: number | null; status: string;
    metadata: NonNullable<Spawn["pluginMetadata"]>; environmentId: string; updatedAt: number }>();
  const events = new Map<string, Events>();
  const queue = new Map<string, unknown[]>();
  const sdk = f.bb.sdk.threads;
  const defaultGet = sdk.get;
  const defaultExecution = sdk.defaultExecutionOptions;
  const controls = {
    reply: async () => {},
    inventory: async () => {},
    queue: async () => {},
    notice: async (): Promise<{ delivery: "sent"; messageSequence: number | null } | { delivery: "queued" }> =>
      ({ delivery: "sent", messageSequence: 42 }),
    stop: async () => {},
    archive: async () => {},
  };
  function dispatch(input: Spawn, id: string, outcome?: string) {
    assert.ok(input.prompt);
    const rows = lifecycleEvents(id, "spawn", outcome);
    rows[0].data = { ...rows[0].data, originPluginId: f.bb.pluginId,
      input: [{ type: "text", text: input.prompt, mentions: [] }],
      execution: { model: input.model, permissionMode: input.permissionMode, reasoningLevel: input.reasoningLevel } } as never;
    return outcome ? rows : rows.slice(0, -1);
  }
  function finish(id: string, outcome = "completed", errors: { detail: string; errorInfo?: unknown }[] = []) {
    const full = dispatch(spawnByWorker.get(id)!, id, outcome);
    const end = full.pop()!;
    for (const [index, error] of errors.entries()) full.push({ ...end, id: "provider-" + index,
      type: "provider/error", data: { ...error, willRetry: false } as never, seq: full.length + 1, createdAt: end.createdAt });
    full.push({ ...end, seq: full.length + 1 });
    events.set(id, full);
    children.get(id)!.status = outcome === "failed" ? "error" : "idle";
  }
  const settle = async (id: string, outcome: "completed" | "failed" | "deleted" | "archived" = "completed") => {
    await f.api.execution.settled({ outcome, thread: await sdk.get({ threadId: id }),
      lastAssistantText: null, error: "Generic worker failure" } as never);
  };
  Object.assign(sdk, {
    spawn: async (input: Spawn) => {
      const childId = spawned.length ? `thr_fixture_successor_${spawned.length}` : workerId;
      spawned.push(input);
      spawnByWorker.set(childId, input);
      assert.deepEqual(input.environment, { type: "reuse", environmentId: target.environmentId });
      assert.equal(input.projectId, target.projectId);
      assert.equal(input.lifecycleOwnerThreadId, parentId);
      assert.equal(input.visibility, "hidden");
      assert.equal(input.permissionMode, permissionMode);
      assert.match(input.prompt!, /Call openspec_loop_phase begin/);
      children.set(childId, { metadata: input.pluginMetadata!, archivedAt: null, deletedAt: null,
        status: "active", environmentId: target.environmentId, updatedAt: 1 });
      events.set(childId, dispatch(input, childId));
      await controls.reply();
      return sdk.get({ threadId: childId });
    },
    get: async ({ threadId }: { threadId: string }) => {
      const row = children.get(threadId);
      if (!row) return defaultGet({ threadId });
      return { ...(await defaultGet({ threadId })), ...row, originKind: null, originPluginId: f.bb.pluginId,
        visibility: "hidden", queuedMessageCount: queue.get(threadId)?.length ?? 0, runtime: { displayStatus: row.status } };
    },
    defaultExecutionOptions: async ({ threadId }: { threadId: string }) => {
      if (!children.has(threadId)) return defaultExecution({ threadId });
      const selected = spawnByWorker.get(threadId)!;
      return f.hooks.workerExecution?.(threadId) ?? { model: selected.model, permissionMode: selected.permissionMode,
        reasoningLevel: selected.reasoningLevel };
    },
    getPluginMetadata: async ({ threadId }: { threadId: string }) => children.get(threadId)?.metadata,
    experimental_listPluginMetadata: async ({ pluginId, threadIds }: { pluginId: string; threadIds: string[] }) => {
      assert.equal(pluginId, f.bb.pluginId);
      return { threads: threadIds.filter(id => children.has(id)).map(threadId => ({ threadId, metadata: children.get(threadId)!.metadata })) };
    },
    list: async ({ originPluginId, projectId, includeHidden, offset, limit, ...filters }: {
      originPluginId: string; projectId: string; includeHidden: boolean; offset: number; limit: number }) => {
      assert.equal(originPluginId, f.bb.pluginId);
      assert.equal(projectId, target.projectId);
      assert.equal(includeHidden, true);
      assert.equal("archived" in filters, false);
      await controls.inventory();
      return Promise.all([...children.keys()].slice(offset, offset + limit).map(async threadId => ({
        ...(await sdk.get({ threadId })), hasPendingInteraction: false, queuedWork: queue.get(threadId)?.length ? "queued" : "none",
        activity: { activeBackgroundAgentCount: 0, activeBackgroundCommandCount: 0, activeWorkflowCount: 0 },
      })));
    },
    events: { list: async ({ threadId, afterSeq = 0, beforeSeq = Infinity, limit = 100, order, types }: {
      threadId: string; afterSeq?: number; beforeSeq?: number; limit?: number; order: string; types?: string[];
    }) => {
      const rows = (events.get(threadId) ?? []).filter(e => e.seq > Number(afterSeq) && e.seq < Number(beforeSeq) &&
        (!types || types.includes(e.type)));
      return (order === "desc" ? rows.reverse() : rows).slice(0, Number(limit));
    } },
    queue: { list: async ({ threadId }: { threadId: string }) => {
      const entries = queue.get(threadId) ?? [];
      await controls.queue();
      return entries;
    } },
    send: async (input: Send) => { notices.push(input); return controls.notice(); },
    stop: async ({ threadId }: { threadId: string }) => { stopped.push(threadId); await controls.stop(); },
    archive: async ({ threadId }: { threadId: string }) => {
      archived.push(threadId);
      children.get(threadId)!.archivedAt = 2;
      await controls.archive();
    },
  });
  const saved = () => f.store.latest(parentId)!;
  const begin = (thread = workerId) => f.api.phase(thread, phaseInput.parse({
    action: "begin", phase: "Review", handoff: saved().id, attempt: saved().args.attempt,
  }));
  const result = () => f.api.phase(workerId, phaseInput.parse({ action: "result", phase: "Review",
    handoff: saved().id, attempt: saved().args.attempt, result: { destination: "next", reason: "Agreed plan meets its brief." } }));
  return { ...f, controls, spawned, children, events, queue, notices, stopped, archived, finish, settle, saved, begin, result };
}

// The saved attempt as the executor projects it, for facts the delivery view does not carry.
function savedView(f: { store: ReturnType<typeof harness>["store"] }, runId: string) {
  const row = f.store.execution(runId);
  return row && executionView(row.handoff, row.attempt);
}

function uiClient(api: ReturnType<typeof fixture>["api"], store: ReturnType<typeof harness>["store"]) {
  const handlers = new Map<string, { call(input: unknown): unknown; parse(input: unknown): unknown; output(value: unknown): unknown }>();
  registerExecutionUi({
    register(contract, registered) {
      for (const [name, method] of Object.entries(contract)) {
        const input = method.input as typeof loopUiRpcContract.loopDeliveryView.input;
        const output = method.output as typeof loopUiRpcContract.loopDeliveryView.output;
        handlers.set(name, { call: registered[name] as (input: unknown) => unknown,
          parse: value => input.parse(value), output: value => output.parse(value) });
      }
    },
  }, api.execution);
  const call = async (method: string, input: unknown) => {
    const handler = handlers.get(method);
    if (!handler) throw Object.assign(new Error("RPC method is unavailable"), { code: "unknown_method" });
    let parsed;
    try { parsed = handler.parse(input); }
    catch (error) { throw Object.assign(new Error("RPC input did not match its contract", { cause: error }), { code: "invalid_input" }); }
    return handler.output(await handler.call(parsed));
  };
  const delivery = async (handoffId: string | undefined, runId?: string, cursor?: string, ownerThreadId = parentId) =>
    loopUiRpcContract.loopDeliveryView.output.parse(await call("loopDeliveryView",
      { ownerThreadId, handoffId, runId, cursor })).delivery;
  // The run's own handoff, or the owner's open handoff for an unknown run ID.
  const handoffOf = (runId: string, ownerThreadId: string) =>
    store.execution(runId)?.handoff.id ?? store.held(ownerThreadId).handoffs[0]?.id;
  const details = async (runId: string, ownerThreadId = parentId) =>
    (await delivery(handoffOf(runId, ownerThreadId), runId, undefined, ownerThreadId))?.selected ?? null;
  return {
    details,
    delivery,
    stop: async (runId: string, worker = workerId, ownerThreadId = parentId) => {
      const shown = (await details(runId, ownerThreadId))!;
      return call("loopStopRun", { ownerThreadId, runId, workerId: worker, handoffId: shown.handoffId,
        target: shown.state === "queued" ? "queued" : "running" });
    },
    call,
  };
}

test("Loop preview and panel parsers bind only exact handoff IDs", () => {
  const handoffId = "12345678-4321-4321-8321-123456789abc";
  const runId = "loop_" + handoffId;
  assert.equal(loopPreviewDirective(handoffId), '::openspec-loop-preview{handoff="' + handoffId + '"}');
  assert.equal(loopRunTabId, "openspec-loop-run");
  assert.equal(directiveHandoffId({ handoff: handoffId }), handoffId);
  assert.equal(panelHandoffId({ handoffId }), handoffId);
  for (const invalid of [runId, "wfr_other", " " + handoffId, ""]) {
    assert.equal(directiveHandoffId({ handoff: invalid }), undefined);
    assert.equal(panelHandoffId({ handoffId: invalid }), undefined);
  }
  assert.equal(directiveHandoffId({ handoff: handoffId, ownerThreadId: parentId }), undefined);
  assert.equal(panelHandoffId({ handoffId, workerId }), undefined);
  assert.equal(panelHandoffId(null), undefined);
  assert.deepEqual(loopUiRpcContract.loopDeliveryView.tags?.({ ownerThreadId: parentId, handoffId, runId }, { delivery: null }),
    [ownerExecutionsTag(parentId)]);
});

test("saved active and exact historical views follow verified attachment and acceptance", async t => {
  const f = fixture(t);
  f.hooks.execution = () => ({ model: "claude-opus-5-5", reasoningLevel: reviewModel.reasoningLevel, permissionMode });
  const reached = deferred(), release = deferred();
  f.controls.reply = async () => { reached.done(); await release.promise; };
  const launch = f.api.start(parentId, request);
  const ui = uiClient(f.reload(), f.store);
  let runId: string;
  try {
    await reached.promise;
    runId = currentExecution(f.saved())!.id;
    const pending = (await ui.details(runId))!;
    assert.equal(pending.state, "dispatching");
    assert.equal(pending.workerId, null);
    assert.equal(pending.modelLabel, undefined);
    assert.equal(pending.canStop, false);
    assert.equal(pending.active, true);
    assert.deepEqual((await ui.delivery(f.saved().id))!.current, pending);
    assert.equal(await ui.delivery(f.saved().id, undefined, undefined, conflictingId), null);
    assert.deepEqual(await ui.stop(runId), { cancellationRecorded: false });
    assert.equal(await ui.details(runId, conflictingId), null);
    assert.equal(await ui.details("loop_12345678-4321-4321-8321-123456789abc"), null);
    await assert.rejects(ui.details("wfr_other"), { code: "invalid_input" });
    await assert.rejects(ui.call("loopDeliveryView", { ownerThreadId: parentId, handoffId: f.saved().id, runId, workerId }),
      { code: "invalid_input" });
  } finally {
    release.done();
    await launch;
  }
  const receipt = (await launch)!;
  assert.equal("previewDirective" in receipt && receipt.previewDirective, loopPreviewDirective(receipt.handoff));
  const attached = (await ui.details(runId!))!;
  assert.equal(attached.state, "running");
  assert.equal(attached.modelLabel, "Opus 5.5");
  assert.equal(attached.workerId, workerId);
  assert.equal(attached.canStop, true);
  assert.equal(attached.outcome, null);
  assert.equal(attached.startedAt, 2);

  f.invalidated.length = 0;
  await f.begin();
  await f.result();
  assert.equal((await ui.details(runId!))?.outcome, "next");
  f.finish(workerId);
  await f.settle(workerId);
  const reloadedUi = uiClient(f.reload(), f.store);
  const historical = (await reloadedUi.details(runId!))!;
  assert.equal(historical.state, "completed");
  assert.equal(historical.modelLabel, undefined);
  assert.equal(historical.workerId, workerId);
  assert.equal(historical.outcome, "next");
  assert.equal(historical.canStop, false);
  assert.equal((await reloadedUi.delivery(f.saved().id))!.current.active, false);
  assert.ok(f.invalidated.some(tags => tags.includes(ownerExecutionsTag(parentId))));

  f.store.update(f.saved(), r => {
    r.args.attempt = "fixture-next";
    r.predecessor = runId!;
    r.executions!.push(reserveExecution(r, "Review"));
  });
  assert.deepEqual(await reloadedUi.details(runId!), historical);
  assert.equal((await reloadedUi.delivery(f.saved().id))!.current.state, "reserved");
  assert.deepEqual(await reloadedUi.stop(runId!), { cancellationRecorded: false });
});

test("historical Review retains its outcome and timestamps when its verified worker is deleted", async t => {
  for (const evidence of ["thread_not_found", "deletedAt", "deleted event", "event timestamp", "unavailable"]) await t.test(evidence, async t => {
    const f = fixture(t);
    const { handoff, runId } = (await f.api.start(parentId, request))!;
    await f.begin();
    await f.result();
    f.finish(workerId);
    await f.settle(workerId);
    await f.api.advance(parentId, runId);
    const before = f.store.execution(runId)!.attempt;
    const review = (await uiClient(f.api, f.store).delivery(handoff, runId))!.selected;
    assert.equal(review.state, "completed");
    assert.equal(review.outcome, "next");
    assert.equal(review.workerId, workerId);
    assert.equal(review.startedAt, before.dispatch!.startedAt);
    assert.equal(review.finishedAt, before.completion!.at);
    const thread = await f.bb.sdk.threads.get({ threadId: workerId });
    if (evidence === "deletedAt") f.children.get(workerId)!.deletedAt = Date.now();
    else f.hooks.thread = id => {
      if (id === workerId) throw new experimental_BbHttpError({
        status: 404, code: evidence, message: "Thread not found", body: null,
      });
    };
    await f.api.execution.settled({
      outcome: evidence === "deleted event" ? "deleted" : "archived",
      thread: evidence === "event timestamp" ? { ...thread, deletedAt: Date.now() } : thread,
    });
    const after = (await uiClient(f.reload(), f.store).delivery(handoff, runId))!;
    const deleted = evidence !== "unavailable";
    assert.deepEqual(after.selected, { ...review, workerDeleted: deleted });
    assert.deepEqual(after.history[0], after.selected);
    assert.deepEqual(f.store.execution(runId)!.attempt, deleted ? { ...before, workerDeleted: true } : before);
    assert.equal(after.current.phase, "Apply");
    assert.equal(after.current.canStop, true);
    assert.equal(f.notices.length, 1);
    assert.deepEqual(f.archived, [workerId]);
  });
});

test("only exact worker deletion during cleanup removes navigation", async t => {
  for (const source of ["lookup", "deletedAt", "archive", "environment", "metadata"]) await t.test(source, async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    const missing = () => { throw new experimental_BbHttpError({
      status: 404, code: "thread_not_found", message: "Thread not found", body: null,
    }); };
    f.controls.notice = async () => {
      if (source === "lookup") f.hooks.thread = id => { if (id === workerId) missing(); };
      if (source === "deletedAt") f.children.get(workerId)!.deletedAt = Date.now();
      if (source === "archive") f.controls.archive = missing;
      if (source === "environment") f.hooks.environment = missing;
      if (source === "metadata") f.bb.sdk.threads.getPluginMetadata = async () => missing();
      return { delivery: "sent", messageSequence: 42 };
    };
    f.finish(workerId);
    await f.settle(workerId);
    const review = (await uiClient(f.reload(), f.store).details(runId))!;
    assert.equal(review.state, "completed");
    assert.equal(review.workerDeleted, ["lookup", "deletedAt", "archive"].includes(source));
    assert.deepEqual(f.archived, source === "archive" ? [workerId] : []);
    assert.equal(f.notices.length, 1);
  });
});

test("workerless rejection and hold both keep their receipt and expose only scoped diagnostics", async t => {
  for (const state of ["rejected", "held"]) await t.test(state, async t => {
    const f = fixture(t);
    const privateText = "fixture@example.invalid internal checkout input";
    if (state === "rejected") {
      let reads = 0;
      f.hooks.providers = () => {
        if (++reads !== 1) throw new Error(privateText);
        return [provider];
      };
    } else {
      f.controls.reply = async () => { throw new Error(privateText); };
    }
    const cli = loopCommand(f.api);
    const result = await cli(["start", request.change, "--json"], { threadId: parentId } as PluginCliContext);
    const receipt = JSON.parse(result.stdout!);
    assert.equal(result.exitCode, 0);
    assert.equal(receipt.execution.state, state);
    assert.ok(receipt.execution.diagnostic.includes(privateText));
    assert.equal(receipt.previewDirective, loopPreviewDirective(receipt.handoff));
    assert.equal(receipt.failedDispatch === true, state === "rejected");
    const reloaded = f.reload();
    const ui = uiClient(reloaded, f.store);
    const run = (await ui.details(receipt.runId))!;
    assert.equal(run.state, state);
    assert.equal(run.workerId, null);
    assert.equal(run.canStop, false);
    assert.ok(run.diagnostic);
    assert.doesNotMatch(JSON.stringify(run), /fixture@example.invalid|promptDigest|permissionMode|workspace|acknowledgedWorker|attemptId/);
    let readCloseout: ((input: { threadId: string }) => unknown) | undefined;
    registerPlugin({
      ...f.bb,
      rpc: { ...f.bb.rpc, register(contract, handlers) {
        if ("closeout" in contract) readCloseout = handlers.closeout as typeof readCloseout;
      } },
      cli: { ...f.bb.cli, register() {} },
      agents: { ...f.bb.agents, registerTool() {}, configure() {} },
      events: { ...f.bb.events, on() {} },
      experimental_hooks: { ...f.bb.experimental_hooks, on() {} },
    });
    assert.ok(readCloseout);
    const card = closeoutContract.closeout.output.parse(await readCloseout(
      closeoutContract.closeout.input.parse({ threadId: parentId })));
    assert.deepEqual(card.rows, [{ kind: "handoff", id: receipt.handoff, change: request.change,
      reason: state === "rejected" ? "launch-rejected" : "submission-unproven" }]);
    assert.doesNotMatch(JSON.stringify(card), /fixture@example.invalid/);
    const status = await loopCommand(reloaded)(["status", receipt.runId, "--json"], { threadId: parentId } as PluginCliContext);
    assert.equal(status.exitCode, 0);
    assert.match(JSON.parse(status.stdout!).execution.diagnostic, /fixture@example.invalid/);
    const current = (await ui.delivery(receipt.handoff))!.current;
    assert.equal(current.runId, receipt.runId);
    assert.equal(current.active, false);
    assert.deepEqual(await ui.stop(receipt.runId), { cancellationRecorded: false });
    assert.equal("previewDirective" in JSON.parse(status.stdout!), false);
    if (state === "rejected") {
      await reloaded.close(parentId, receipt.runId);
      assert.deepEqual(await ui.details(receipt.runId), run);
    }
    assert.deepEqual(f.stopped, []);
  });
});

test("client RPC lookup IDs grant neither delivery controls nor native helper access", async t => {
  const f = fixture(t);
  const r = (await f.api.start(parentId, request))!;
  const runId = r.runId!;
  const before = f.saved();
  const ui = uiClient(f.api, f.store);
  assert.equal((await ui.details(runId))?.workerId, workerId);
  assert.equal(await ui.details(runId, workerId), null);
  const input = { ownerThreadId: parentId, runId, workerId, handoff: r.handoff, attempt: r.attempt };
  for (const method of ["stop", "advance", "answer", "resume", "close", "release", "resolve", "phase", "archive-info", "authorize"])
    await assert.rejects(ui.call(method, input), { code: "unknown_method" });
  await assert.rejects(ui.call("loopStopRun", input), { code: "invalid_input" });
  const cli = loopCommand(f.api);
  for (const ctx of [{}, { threadId: conflictingId }, { threadId: workerId }] as PluginCliContext[]) {
    for (const command of ["stop", "advance", "resume", "close", "status"])
      assert.equal((await cli([command, runId, "--json"], ctx)).exitCode, 1, command);
  }
  assert.deepEqual(f.saved(), before);
  assert.deepEqual(await ui.stop(runId), { cancellationRecorded: true });
  assert.equal(f.saved().ownerStopped, undefined);
  assert.equal(f.saved().intent, undefined);
  assert.deepEqual(f.stopped, [workerId]);
});

test("panel Stop and owner stop make one cancellation request regardless of the claim winner", async t => {
  for (const winner of ["external", "owner"]) await t.test(winner, async t => {
    const f = fixture(t);
    const runId = (await f.api.start(parentId, request))!.runId!;
    const ui = uiClient(f.api, f.store);
    const entered = deferred(), release = deferred();
    f.controls.stop = async () => { entered.done(); await release.promise; throw new Error("fixture@example.invalid stop error"); };
    const first = winner === "external" ? ui.stop(runId) : f.api.stop(parentId, runId);
    try {
      await entered.promise;
      if (winner === "external") await f.api.stop(parentId, runId);
      else assert.deepEqual(await ui.stop(runId), { cancellationRecorded: false });
      assert.deepEqual(await ui.stop(runId), { cancellationRecorded: false });
      const pending = (await ui.details(runId))!;
      assert.equal(pending.cancellation, "requested");
      assert.equal(pending.canStop, false);
      assert.equal(f.saved().ownerStopped, true);
    } finally {
      release.done();
      await first;
    }
    const saved = (await ui.details(runId))!;
    assert.equal(saved.cancellation, "uncertain");
    assert.doesNotMatch(JSON.stringify(saved), /fixture@example.invalid/);
    assert.equal(f.saved().executions?.[0].cancellation?.source, winner);
    assert.equal(f.saved().closed, undefined);
    assert.deepEqual(f.stopped, [workerId]);
  });
});

test("a worker deletion event fences an overlapping panel Stop before any follow-up read", async t => {
  for (const source of ["deleted", "purge", "foreign project", "foreign plugin"]) await t.test(source, async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    const thread = await f.bb.sdk.threads.get({ threadId: workerId });
    const deleted = source === "deleted" || source === "purge";
    let immediate: boolean | undefined;
    afterDispatchRead(f, workerId, 1, async () => {
      const api = f.reload();
      f.hooks.version = () => undefined; // No qualified teardown proof.
      f.hooks.thread = id => { if (id === workerId) throw new Error("Lookup unavailable"); };
      const observed = source === "purge" || source === "foreign project"
        ? api.observeWorkerPurge({ threadId: workerId, projectId: source === "purge" ? target.projectId : "other" })
        : api.execution.settled({ outcome: "deleted", thread: { ...thread, deletedAt: Date.now(),
          originPluginId: source === "deleted" ? f.bb.pluginId : "other" } });
      immediate = !!currentExecution(f.saved())!.workerDeleted;
      await observed;
    });
    const result = await uiClient(f.api, f.store).stop(runId);
    const saved = currentExecution(f.saved())!;
    assert.equal(immediate, deleted);
    assert.equal(!!saved.workerDeleted, deleted);
    assert.equal(saved.deletionProof, undefined);
    assert.equal(saved.completion, undefined);
    assert.equal(saved.cancellation?.state, deleted ? undefined : "acknowledged");
    assert.deepEqual(result, { cancellationRecorded: !deleted });
    assert.deepEqual(f.stopped, deleted ? [] : [workerId]);
  });
});

test("status records deletion before it waits for the worker's dispatch history", async t => {
  const f = fixture(t);
  const { runId } = (await f.api.start(parentId, request))!;
  const entered = deferred(), release = deferred();
  let inspection: ReturnType<typeof f.api.status> | undefined;
  afterDispatchRead(f, workerId, 1, async () => {
    f.children.get(workerId)!.deletedAt = Date.now();
    afterDispatchRead(f, workerId, 1, async () => { entered.done(); await release.promise; });
    inspection = f.reload().status(parentId, runId);
    await entered.promise;
  });
  try {
    const result = await uiClient(f.api, f.store).stop(runId);
    const saved = currentExecution(f.saved())!;
    assert.equal(saved.workerDeleted, true);
    assert.equal(saved.completion, undefined);
    assert.equal(saved.cancellation, undefined);
    assert.deepEqual(result, { cancellationRecorded: false });
    assert.deepEqual(f.stopped, []);
  } finally {
    release.done();
    await inspection;
  }
});

test("an exact missing worker reply to Stop records deletion and keeps the acknowledgement uncertain", async t => {
  for (const code of ["thread_not_found", "not_found"]) await t.test(code, async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    f.controls.stop = async () => {
      throw new experimental_BbHttpError({ status: 404, code, message: "Thread not found", body: null });
    };
    assert.deepEqual(await uiClient(f.api, f.store).stop(runId), { cancellationRecorded: true });
    const view = (await uiClient(f.reload(), f.store).details(runId))!;
    assert.equal(view.workerDeleted, code === "thread_not_found");
    assert.equal(view.state, view.workerDeleted ? "deleted" : "cancelling");
    assert.equal(view.cancellation, "uncertain");
    assert.equal(view.finishedAt, null);
    assert.deepEqual(f.stopped, [workerId]);
  });
});

test("panel Stop with a missed settlement event leaves completed Review eligible for advance", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  await f.begin();
  await f.result();
  f.finish(workerId);
  const reloaded = f.reload();
  const ui = uiClient(reloaded, f.store);
  assert.equal((await ui.details(started.runId))?.canStop, true);
  assert.deepEqual(await ui.stop(started.runId), { cancellationRecorded: false });
  assert.equal(currentExecution(f.saved())?.cancellation, undefined);
  assert.deepEqual(f.stopped, []);
  const next = await reloaded.advance(parentId, started.runId);
  assert.equal(next.phase, "Apply");
  assert.equal(f.spawned.length, 2);
});

test("a notice reply during advance qualification or successor launch preserves the one Apply dispatch", async t => {
  for (const during of ["snapshot", "selection"] as const) await t.test(during, async t => {
    const f = fixture(t);
    const review = (await f.api.start(parentId, request))!;
    await f.begin();
    await f.result();
    f.finish(workerId);
    // Isolate notice bookkeeping from the separate cleanup acknowledgement.
    f.children.get(workerId)!.archivedAt = 2;
    const entered = deferred(), release = deferred();
    f.controls.notice = async () => {
      entered.done();
      await release.promise;
      return { delivery: "sent", messageSequence: 42 };
    };
    const settlement = f.settle(workerId);
    try {
      await entered.promise;
      if (during === "snapshot") f.hooks.snapshot = async () => {
        release.done();
        await settlement;
        return f.snapshots.value;
      };
      else f.hooks.providers = async () => {
        if (currentExecution(f.saved())?.phase === "Apply") {
          release.done();
          await settlement;
        }
        return [provider];
      };
      const reloaded = f.reload();
      const next = await reloaded.advance(parentId, review.runId);
      assert.equal(next.execution.state, "running");
      assert.equal(next.phase, "Apply");
      assert.equal(next.execution.predecessor, review.runId);
      assert.equal(f.spawned.length, 2);
      assert.equal(f.store.execution(review.runId)?.attempt.notice?.state, "sent");
      assert.equal(f.store.execution(review.runId)?.attempt.notice?.messageSequence, 42);
      assert.equal(f.store.execution(next.runId)?.attempt.notice, undefined);
      assert.equal((await reloaded.advance(parentId, review.runId)).runId, next.runId);
      assert.equal(f.spawned.length, 2);
      assert.equal(f.notices.length, 1);
    } finally {
      release.done();
      await settlement;
    }
  });
});

test("a cleanup reply during overlapping advances preserves the one Apply dispatch and checkout claim", async t => {
  for (const during of ["snapshot", "selection"] as const) await t.test(during, async t => {
    const f = fixture(t);
    const review = (await f.api.start(parentId, request))!;
    await f.begin();
    await f.result();
    f.finish(workerId);
    const archivedInBb = deferred(), acknowledge = deferred();
    f.controls.archive = async () => { archivedInBb.done(); await acknowledge.promise; };
    const settlement = f.settle(workerId);
    const advances: ReturnType<typeof f.api.advance>[] = [];
    const reached = deferred(), proceed = deferred();
    try {
      await archivedInBb.promise;
      const before = f.store.execution(review.runId)!.attempt;
      assert.equal(before.cleanup?.state, "archiving");
      assert.equal(before.notice?.state, "sent");
      assert.equal(f.children.get(workerId)?.archivedAt, 2);
      let snapshots = 0;
      if (during === "snapshot") f.hooks.snapshot = async () => {
        if (++snapshots === 2) reached.done();
        await proceed.promise;
        return f.snapshots.value;
      };
      else f.hooks.providers = async () => {
        if (currentExecution(f.saved())?.phase === "Apply") {
          reached.done();
          await proceed.promise;
        }
        return [provider];
      };

      const reloaded = f.reload();
      advances.push(reloaded.advance(parentId, review.runId));
      if (during === "snapshot") advances.push(reloaded.advance(parentId, review.runId));
      await reached.promise;
      if (during === "selection") {
        advances.push(reloaded.advance(parentId, review.runId));
        assert.equal((await advances[1]).state, "reserved");
      }
      acknowledge.done();
      await settlement;
      const retired = f.store.execution(review.runId)!.attempt;
      assert.equal(retired.cleanup?.state, "archived");
      assert.deepEqual(retired, { ...before, cleanup: retired.cleanup });
      proceed.done();
      const receipts = await Promise.all(advances);
      const next = await reloaded.status(parentId, review.handoff);
      assert.equal(next?.state, "running");
      assert.equal(next?.phase, "Apply");
      assert.equal(next?.execution.predecessor, review.runId);
      assert.equal(next?.checkoutReleased, false);
      assert.ok(receipts.every(receipt => receipt.runId === next?.runId && !receipt.checkoutReleased));
      assert.equal(f.store.held(parentId).handoffs[0]?.id, review.handoff);
      assert.deepEqual(f.store.execution(review.runId)!.attempt, retired);
      assert.equal(f.spawned.length, 2);
      assert.equal(f.notices.length, 1);
      assert.deepEqual(f.archived, [workerId]);
    } finally {
      acknowledge.done();
      proceed.done();
      await settlement;
      await Promise.allSettled(advances);
    }
  });
});

test("successor reservation and dispatch still fence changed acceptance and settlement evidence", async t => {
  for (const during of ["snapshot", "selection"] as const) await t.test(during, async t => {
    const f = fixture(t);
    const review = (await f.api.start(parentId, request))!;
    await f.begin();
    await f.result();
    f.finish(workerId);
    await f.settle(workerId);
    if (during === "snapshot") f.hooks.snapshot = () => {
      f.store.update(f.saved(), row => { row.latest!.fingerprint = "fixture-changed"; });
      return f.snapshots.value;
    };
    else f.hooks.providers = () => {
      if (currentExecution(f.saved())?.phase === "Apply") {
        f.store.updateExecution(review.runId, (_row, old) => {
          old.completion!.at++;
          return true;
        });
      }
      return [provider];
    };
    const advance = f.reload().advance(parentId, review.runId);
    if (during === "snapshot") await assert.rejects(advance, /evidence changed concurrently/);
    else assert.equal((await advance).state, "reserved");
    assert.equal(f.spawned.length, 1);
  });
});

test("owner Stop on an older run cannot stop its successor", async t => {
  const f = fixture(t);
  const phase = (await f.api.start(parentId, request))!;
  await f.begin();
  await f.result();
  f.finish(workerId);
  await f.settle(workerId);
  const successor = await f.api.advance(parentId, phase.runId);
  assert.notEqual(successor.runId, phase.runId);
  await assert.rejects(f.api.stop(parentId, phase.runId), /current Loop run/);
  assert.equal(f.saved().ownerStopped, undefined);
  assert.deepEqual(f.stopped, []);
});

test("owner Stop retries only with positive BB evidence for the same active worker", async t => {
  for (const control of ["running", "idle", "unavailable", "different turn"]) await t.test(control, async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    f.controls.stop = async () => { throw new Error("fixture lost Stop reply"); };
    const failed = await f.api.stop(parentId, runId);
    assert.equal(failed.execution.cancellation?.state, "uncertain");
    if (control === "idle") f.children.get(workerId)!.status = "idle";
    if (control === "unavailable") f.hooks.thread = id => { if (id === workerId) throw new Error("fixture unavailable"); };
    if (control === "different turn") f.events.set(workerId, []);
    const status = await f.reload().status(parentId, runId);
    assert.equal(status?.execution.cancellation?.retry, control === "running" ? "bb openspec-loop stop " + runId + " --json" : undefined);
    f.controls.stop = async () => {};
    const second = await f.reload().stop(parentId, runId);
    assert.equal(second.execution.cancellation?.state, control === "running" ? "acknowledged" : "uncertain");
    assert.equal(second.execution.cancellation?.retry, undefined);
    await f.api.stop(parentId, runId);
    assert.deepEqual(f.stopped, control === "running" ? [workerId, workerId] : [workerId]);
    assert.equal(f.saved().ownerStopped, true);
  });
});

test("an expired Stop claim can be rechecked once and a late reply cannot overwrite its successor", async t => {
  const f = fixture(t);
  const { runId } = (await f.api.start(parentId, request))!;
  const firstEntered = deferred(), firstRelease = deferred(), secondEntered = deferred(), secondRelease = deferred();
  f.controls.stop = async () => { firstEntered.done(); await firstRelease.promise; };
  const first = f.api.stop(parentId, runId);
  let second;
  try {
    await firstEntered.promise;
    await f.api.stop(parentId, runId);
    assert.deepEqual(f.stopped, [workerId]);
    assert.equal((await f.api.status(parentId, runId))?.execution.cancellation?.retry, undefined);
    f.store.update(f.saved(), r => { currentExecution(r)!.cancellation!.claim!.until = 0; });
    f.controls.stop = async () => { secondEntered.done(); await secondRelease.promise; throw new Error("second reply lost"); };
    second = f.reload().stop(parentId, runId);
    await secondEntered.promise;
    await f.api.stop(parentId, runId);
    assert.deepEqual(f.stopped, [workerId, workerId]);
    firstRelease.done();
    assert.equal((await first).execution.cancellation?.state, "requested");
  } finally {
    firstRelease.done();
    secondRelease.done();
    await Promise.all([first, second]);
  }
  assert.equal((await second)!.execution.cancellation?.error, "second reply lost");
  assert.equal(f.saved().ownerStopped, true);
});

test("launch snapshots the inherited selection and reuses an exact environment before granting Review", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  const record = f.saved();
  const e = currentExecution(record)!;
  assert.equal(e.id, started.runId);
  assert.equal(e.attempt, started.attempt);
  assert.equal(e.call, started.execution.callId);
  assert.equal(e.attachment?.workerId, workerId);
  assert.equal(e.dispatch?.requestId, "spawn");
  assert.deepEqual(e.selection, reviewModel);
  assert.equal(f.spawned[0].parentNotifications, "off");
  assert.equal(f.spawned[0].title, "Review: feature");
  assert.ok(f.invalidated.some(tags => tags.includes(ownerExecutionsTag(parentId))));
  f.hooks.workerExecution = () => ({ ...reviewModel, permissionMode: "full" });
  await assert.rejects(f.begin(), /frozen Loop selection/);
  assert.equal(f.saved().beginRefusal?.worker, workerId);
  assert.equal(f.saved().beginRefusal?.call, e.call);
  f.hooks.thread = id => id === parentId ? { environmentId: "moved" } : {};
  delete f.hooks.workerExecution;
  await assert.rejects(f.begin(), /no longer in the pinned project and environment/);
  delete f.hooks.thread;
  await assert.rejects(f.begin(conflictingId), /verified Loop attachment/);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
  const clearance = await f.begin();
  assert.ok("clearance" in clearance && clearance.clearance);
  assert.deepEqual(currentExecution(f.saved())?.dispatch, {
    requestId: "spawn", turnId: "spawn-turn", startedAt: 2, providerSession: workerId + "-session",
  });
  assert.equal((await f.result()).accepted, true);
  f.finish(workerId);
  await f.settle(workerId);
  const completed = savedView(f, e.id)!;
  assert.equal(completed.state, "completed");
  assert.equal(completed.acceptance?.call, e.call);
  assert.equal(completed.completion?.requestId, "spawn");
  assert.equal(completed.completion?.turnId, "spawn-turn");
  assert.deepEqual(f.archived, [workerId]);
  f.reload();
  assert.equal(savedView(f, e.id)?.workerId, workerId);
  assert.equal(await uiClient(f.api, f.store).delivery(f.store.execution(e.id)!.handoff.id, e.id, undefined, "foreign"), null);
  const cli = loopCommand(f.reload());
  const advance = ["advance", e.id, "--json"];
  assert.equal((await cli(advance, {} as PluginCliContext)).exitCode, 1);
  assert.equal((await cli(advance, { threadId: workerId } as PluginCliContext)).exitCode, 1);
  assert.equal((await cli(advance, { threadId: parentId } as PluginCliContext)).exitCode, 0);
  assert.equal(f.spawned.length, 2);
  assert.equal(f.saved().args.entry, "apply");
  assert.equal(f.saved().closed, undefined);
});

test("explicit project picks beat all-project picks and known-empty reasoning can be sent explicitly", async t => {
  const f = fixture(t);
  f.hooks.projects = () => [{ id: target.projectId }];
  const knownEmpty = { ...reviewModel, model: "fixture-selected-model", reasoningLevel: "default" };
  await f.preferences.savePreferences({ projectId: null, phases: ["Review"], selection: reviewModel });
  await f.preferences.savePreferences({ projectId: target.projectId, phases: ["Review"], selection: { ...knownEmpty, serviceTier: "fast" } });
  f.hooks.models = ({ selectedModel }: { selectedModel: string }) => ({ modelLoadError: null,
    models: [], selectedOnlyModels: [{ id: selectedModel, model: selectedModel, reasoningDiscovery: "known",
      defaultReasoningEffort: "default", supportedReasoningEfforts: selectedModel === reviewModel.model ? [{ reasoningEffort: "medium" }] : [] }] });
  await f.api.start(parentId, request);
  assert.deepEqual(currentExecution(f.saved())?.selection, knownEmpty);
  assert.equal(f.spawned[0].model, knownEmpty.model);
  assert.equal(f.spawned[0].reasoningLevel, "default");
  assert.equal(f.spawned[0].serviceTier, undefined);
});

test("unsupported selections fail before reserving or spawning", async t => {
  for (const control of ["unknown", "missing", "permission", "placement"]) await t.test(control, async t => {
    const f = fixture(t);
    if (control === "unknown" || control === "missing") f.hooks.models = () => ({ modelLoadError: null,
      models: control === "missing" ? [] : [{ id: reviewModel.model, model: reviewModel.model, reasoningDiscovery: "unknown",
        defaultReasoningEffort: "default", supportedReasoningEfforts: [] }], selectedOnlyModels: [] });
    if (control === "permission") f.hooks.providers = () => [{ ...provider, capabilities: { permissionModes: ["full"] } }];
    if (control === "placement") f.hooks.providers = () => [{ ...provider, placement: "server" }];
    await assert.rejects(f.api.start(parentId, request), /reasoning level|model is unavailable|inherited permission mode|cannot reuse/);
    assert.equal(f.store.rows().length, 0);
    assert.equal(f.spawned.length, 0);
  });
});

test("an overlapping start returns the inherited reservation and early begin waits read-only", async t => {
  const f = fixture(t);
  const reached = deferred(), release = deferred();
  f.controls.reply = async () => { reached.done(); await release.promise; };
  const launch = f.api.start(parentId, request);
  await reached.promise;
  const before = currentExecution(f.saved())!;
  const replay = await f.reload().start(parentId, request);
  assert.equal(replay?.runId, before.id);
  assert.equal(replay?.execution?.workerId, undefined);
  const early = f.begin();
  assert.equal(f.saved().clearance, undefined);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
  release.done();
  assert.equal((await launch)?.runId, before.id);
  const clearance = await early;
  assert.ok("clearance" in clearance && clearance.clearance);
  assert.equal(f.spawned.length, 1);
});

test("a selection rejected after reservation keeps its exact workerless receipt and can be closed explicitly", async t => {
  const f = fixture(t);
  let reads = 0;
  f.hooks.providers = () => ++reads === 1 ? [provider] : [{ ...provider, available: false }];
  const started = (await f.api.start(parentId, request))!;
  assert.equal(started.state, "rejected");
  assert.match(started.submissionDiagnostic!, /provider is unavailable/);
  assert.equal(started.execution.workerId, undefined);
  assert.equal(f.spawned.length, 0);
  assert.equal(f.notices.length, 1);
  const reloaded = f.reload();
  assert.equal((await reloaded.status(parentId, started.runId))?.state, "rejected");
  assert.equal((await reloaded.start(parentId, request))?.runId, started.runId);
  assert.equal(await reloaded.execution.cancelExternal({ ownerThreadId: parentId, runId: started.runId!, workerId, handoffId: started.handoff, target: "running" as const }), false);
  await assert.rejects(reloaded.close("wrong-parent", started.runId!), /owning parent/);
  await assert.rejects(reloaded.close(parentId, started.handoff, started.attempt), /rejected before spawn/);
  const closed = await reloaded.close(parentId, started.runId!);
  assert.equal(closed.checkoutReleased, true);
  assert.equal(closed.runId, started.runId);
  assert.equal(closed.execution?.state, "rejected");
});

test("a lost spawn acknowledgement never binds the surviving metadata match or resends", async t => {
  const f = fixture(t);
  f.controls.reply = async () => { throw new Error("lost spawn reply"); };
  const started = (await f.api.start(parentId, request))!;
  assert.equal(f.children.size, 1);
  assert.equal(started.state, "held");
  assert.match(started.execution?.diagnostic ?? "", /lost spawn reply/);
  assert.equal(started.execution.workerId, undefined);
  f.expireLease(started.handoff);
  const reloaded = f.reload();
  assert.equal((await reloaded.start(parentId, request))?.runId, started.runId);
  assert.equal((await reloaded.resume(parentId, started.runId!))?.runId, started.runId);
  assert.equal((await reloaded.status(parentId, started.runId))?.quarantine?.reason, "ambiguous-dispatch");
  await assert.rejects(f.begin(), /quarantined/);
  await assert.rejects(reloaded.close(parentId, started.runId!), /unproven quarantine/);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
  assert.equal(f.spawned.length, 1);
  assert.equal(f.notices.length, 0);
});

test("a late acknowledgement after Stop or exact initial abandonment cannot grant clearance", async t => {
  for (const control of ["stop", "abandon"]) await t.test(control, async t => {
    const f = fixture(t);
    const reached = deferred(), release = deferred();
    f.controls.reply = async () => { reached.done(); await release.promise; };
    const launch = f.api.start(parentId, request);
    await reached.promise;
    const r = f.saved();
    const e = currentExecution(r)!;
    if (control === "stop") await f.api.stop(parentId, e.id);
    else await f.api.close(parentId, r.id, r.args.attempt);
    release.done();
    const receipt = await launch;
    assert.equal(receipt?.runId, e.id);
    assert.equal(receipt?.execution?.workerId, workerId);
    assert.deepEqual(f.stopped, [workerId]);
    await assert.rejects(f.begin(), /bound Loop submission/);
    assert.equal(f.saved().writerEvidence.grants.length, 0);
    assert.equal(f.saved().closed === true, control === "abandon");
    assert.equal(f.saved().ownerStopped === true, control === "stop");
    if (control === "stop") await assert.rejects(f.api.close(parentId, r.id, r.args.attempt), /without execution evidence/);
    assert.equal(f.spawned.length, 1);
  });
});

test("owner Stop races the dispatch claim without treating a lost in-flight reply as cancelled", async t => {
  for (const during of ["selection", "spawn"] as const) await t.test(during, async t => {
    const f = fixture(t);
    const entered = deferred(), release = deferred();
    if (during === "selection") f.hooks.providers = async () => {
      if (f.store.latest(parentId)) { entered.done(); await release.promise; }
      return [provider];
    };
    else f.controls.reply = async () => {
      entered.done();
      await release.promise;
      throw new Error("fixture lost spawn reply");
    };
    const pending = f.api.start(parentId, request);
    try {
      await entered.promise;
      const e = currentExecution(f.saved())!;
      const stopped = await f.api.stop(parentId, e.id);
      assert.equal(stopped.state, during === "selection" ? "cancelled" : "held");
      assert.equal(!!stopped.execution.dispatchedAt, during === "spawn");
      if (during === "spawn") await assert.rejects(f.api.close(parentId, e.id), /Missing or conflicting BB identity/);
    } finally {
      release.done();
      await pending;
    }
    const saved = currentExecution(f.saved())!;
    assert.equal(saved.completion?.kind, during === "selection" ? "cancelled" : undefined);
    assert.equal(f.spawned.length, during === "selection" ? 0 : 1);
    if (during === "spawn") {
      assert.equal((await f.reload().resume(parentId, saved.id)).state, "held");
      assert.equal(f.spawned.length, 1);
    } else assert.equal((await f.reload().close(parentId, saved.id)).checkoutReleased, true);
  });
});

test("a conflicting child defeats attachment and a child in a different environment cannot substitute", async t => {
  for (const control of ["duplicate", "environment"]) await t.test(control, async t => {
    const f = fixture(t);
    f.controls.reply = async () => {
      const row = f.children.get(workerId)!;
      if (control === "duplicate") f.children.set(conflictingId, { ...row });
      else row.environmentId = "unrelated";
    };
    const started = (await f.api.start(parentId, request))!;
    assert.equal(started.state, "held");
    assert.match(started.execution?.diagnostic ?? "", /conflict/i);
    assert.equal(currentExecution(f.saved())?.acknowledgedWorker, workerId);
    assert.equal(f.saved().boundRunId, undefined);
    assert.equal(f.saved().writerEvidence.grants.length, 0);
    assert.equal((await f.reload().status(parentId, started.runId))?.execution.workerId, undefined);
    assert.equal(f.spawned.length, 1);
  });
});

test("fresh admission accounts for exact initial abandonment before quarantine", async t => {
  for (const conflicting of [false, true]) await t.test(conflicting ? "conflicting metadata" : "exact metadata", async t => {
    const f = fixture(t);
    f.controls.reply = async () => { throw new Error("fixture lost spawn reply"); };
    const old = (await f.api.start(parentId, request))!;
    f.finish(workerId);
    const closed = await f.api.close(parentId, old.handoff, old.attempt);
    assert.equal(closed.checkoutReleased, true);
    const previous = f.store.execution(old.runId)!;
    assert.equal(previous.handoff.quarantine, undefined);
    assert.equal(previous.attempt.attachment, undefined);
    await assert.rejects(f.begin(), /bound Loop submission/);
    if (conflicting) f.children.get(workerId)!.metadata.callId = "fixture-conflicting-call";
    f.controls.reply = async () => {};
    const reloaded = f.reload();
    const fresh = (await reloaded.start(parentId, request))!;
    assert.notEqual(fresh.handoff, old.handoff);
    assert.equal(fresh.state, conflicting ? "held" : "running");
    if (conflicting) assert.match(fresh.execution.diagnostic!, /conflicting BB identity/);
    else {
      assert.ok(fresh.execution.workerId);
      await f.begin(fresh.execution.workerId);
    }
    assert.equal(f.store.execution(old.runId)?.attempt.attachment, undefined);
    assert.equal(f.store.get(old.handoff).writerEvidence.grants.length, 0);
    assert.equal(f.spawned.length, 2);
  });
});

test("completion before attachment or missed during restart emits one exact notice and preserves navigation", async t => {
  for (const control of ["early", "missed", "queued", "null-sequence", "notice-loss"]) await t.test(control, async t => {
    const f = fixture(t);
    if (control === "early") f.controls.reply = async () => { f.finish(workerId); await f.settle(workerId); };
    if (control === "notice-loss") f.controls.notice = async () => { throw new Error("lost notification reply"); };
    if (control === "queued") f.controls.notice = async () => ({ delivery: "queued" });
    if (control === "null-sequence") f.controls.notice = async () => ({ delivery: "sent", messageSequence: null });
    const started = (await f.api.start(parentId, request))!;
    if (control !== "early") f.finish(workerId);
    const reloaded = f.reload();
    const [result] = await Promise.all([
      reloaded.status(parentId, started.runId), reloaded.advance(parentId, started.runId!),
    ]);
    await f.settle(workerId);
    assert.equal(result?.execution?.completion?.kind, "completed");
    const settled = savedView(f, started.runId!)!;
    assert.equal(settled.notice?.state, control === "notice-loss" ? "uncertain" : "sent");
    const status = await reloaded.status(parentId, started.runId);
    assert.equal(status?.execution?.notice?.messageSequence, ["early", "missed"].includes(control) ? 42 : undefined);
    assert.equal(settled.workerId, workerId);
    assert.equal(settled.acceptance, undefined);
    assert.equal(f.notices.length, 1);
    assert.equal(f.notices[0].threadId, parentId);
    assert.equal(f.notices[0].mode, "steer-if-active");
    const message = f.notices[0].input[0];
    assert.ok(message.type === "text");
    assert.equal(message.visibility, "agent-only");
    assert.ok(message.text.includes(started.runId!));
    assert.equal(f.spawned.length, 1);
  });
});

test("a structured terminal provider error only supplies a cause for the exact failed turn", async t => {
  const controls = ["exact", "matching-session", "other-session", "ambiguous", "blank-candidate", "unrelated"];
  for (const control of controls) await t.test(control, async t => {
    const f = fixture(t);
    const started = (await f.api.start(parentId, request))!;
    const error = { detail: "Model quota was exhausted", errorInfo: { category: "rate_limit", httpStatusCode: 429,
      providerCode: "quota" } };
    const errors = control === "ambiguous" ? [error, { ...error, detail: "A different terminal failure" }]
      : control === "blank-candidate" ? [error, { detail: "" }] : [error];
    f.finish(workerId, "failed", errors);
    const rows = f.events.get(workerId)!;
    if (control === "matching-session" || control === "other-session")
      Object.assign(rows[3].data, { providerThreadId: control === "matching-session" ? workerId + "-session" : "fixture-other-session" });
    if (control === "unrelated") {
      rows[3] = { ...rows[3], scope: { kind: "turn", turnId: "unrelated" } };
    }
    await f.settle(workerId, "failed");
    const view = savedView(f, started.runId!)!;
    assert.equal(view.state, "failed");
    assert.equal(view.completion?.requestId, "spawn");
    assert.equal(view.completion?.turnId, "spawn-turn");
    assert.match(view.completion?.error ?? "", /worker turn failed/);
    const attributable = control === "exact" || control === "matching-session";
    assert.equal(view.completion?.providerCause, attributable ? "Model quota was exhausted (rate_limit, HTTP 429, quota)" : undefined);
    if (control === "other-session") {
      const status = await f.reload().status(parentId, started.runId);
      assert.match(status?.settlement ?? "", /Conflicting provider session/);
    }
  });
});

test("only the original start and acceptance can supply live authority", async t => {
  for (const action of ["begin", "result"] as const) for (const control of ["start", "acceptance"] as const)
    await t.test(`${action} / foreign ${control}`, async t => {
      const f = fixture(t);
      await f.api.start(parentId, request);
      if (action === "result") await f.begin();
      const original = f.events.get(workerId)!;
      const foreign = lifecycleEvents(workerId, "foreign", "completed", original.length)[control === "start" ? 1 : 2];
      f.events.set(workerId, [...original, { ...foreign, seq: original.length + 1 }]);
      const execute = action === "begin" ? f.begin : f.result;
      await assert.rejects(execute, liveRefusal);
      f.events.set(workerId, original);
      await assert.rejects(execute, liveRefusal);
      assert.equal(f.saved().writerEvidence.grants.length, Number(action === "result"));
      assert.equal(f.saved().latest, undefined);
    });
});

test("an acceptance missing its request link cannot supply fresh clearance", async t => {
  const f = fixture(t);
  const { runId } = (await f.api.start(parentId, request))!;
  const original = f.events.get(workerId)!;
  const incomplete = structuredClone(original);
  Object.assign(incomplete[2].data, { clientRequestId: undefined });
  f.events.set(workerId, incomplete);
  await f.reload().status(parentId, runId);
  await assert.rejects(() => f.begin(), liveRefusal);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
  f.events.set(workerId, original);
  await f.begin();
  assert.equal(f.saved().writerEvidence.grants.length, 1);
});

// A second panel's failed Stop can prove deletion without recording a terminal outcome.
async function observeDeletion(f: ReturnType<typeof harness>, runId: string, worker: string) {
  f.hooks.thread = id => {
    if (id === worker) throw new experimental_BbHttpError({
      status: 404, code: "thread_not_found", message: "Thread not found", body: null,
    });
  };
  try {
    assert.deepEqual(await uiClient(f.reload(), f.store).stop(runId, worker), { cancellationRecorded: false });
  } finally {
    delete f.hooks.thread;
  }
}

test("deletion after the final dispatch read blocks live Review actions and panel Stop", async t => {
  for (const action of ["begin", "result", "queued", "running"] as const) await t.test(action, async t => {
    const f = action === "queued" ? (await queuedFixture(t)).f : fixture(t);
    if (action !== "queued") await f.api.start(parentId, request);
    if (action === "result") await f.begin();
    const runId = f.saved().boundRunId!;
    const before = currentExecution(f.saved())!;
    afterDispatchRead(f, workerId, action === "running" ? 1 : 2, () => observeDeletion(f, runId, workerId));
    if (action === "begin" || action === "result") await assert.rejects(f[action](), liveRefusal);
    else assert.deepEqual(await uiClient(f.api, f.store).stop(runId), { cancellationRecorded: false });
    const saved = f.saved();
    const attempt = currentExecution(saved)!;
    assert.equal(attempt.workerDeleted, true);
    assert.deepEqual(attempt.dispatch, before.dispatch);
    assert.equal(attempt.completion, undefined);
    assert.equal(attempt.deletionProof, undefined);
    assert.equal(attempt.cancellation, undefined);
    assert.equal(saved.writerEvidence.grants.length, Number(action === "result"));
    assert.equal(saved.acceptances?.length ?? 0, 0);
    assert.equal(saved.closed, undefined);
    assert.deepEqual(f.stopped, []);
    const reloaded = uiClient(f.reload(), f.store);
    const view = (await reloaded.details(runId))!;
    assert.equal(view.workerDeleted, true);
    assert.equal(view.state, "deleted");
    assert.equal(view.active, false);
    assert.equal(view.canStop, false);
    assert.equal(view.startedAt, before.dispatch?.startedAt ?? null);
    assert.equal(view.finishedAt, null);
    const current = (await reloaded.delivery(f.saved().id))!.current;
    assert.equal(current.runId, runId);
    assert.equal(current.active, false);
  });
});

test("live Review actions use current dispatch evidence at commit", async t => {
  for (const action of ["begin", "result", "stop"] as const) {
    for (const history of ["unchanged", "request only", ...competingHistories] as const) await t.test(`${action} / ${history}`, async t => {
      const f = fixture(t);
      const { runId } = (await f.api.start(parentId, request))!;
      const original = f.events.get(workerId)!;
      if (action === "result") await f.begin();
      const grants = f.saved().writerEvidence.grants.length;
      const run = () => action === "begin" ? f.begin() : action === "result" ? f.result() : f.api.stop(parentId, runId);
      let inspected = false;
      if (history === "request only") f.events.set(workerId, original.slice(0, 1));
      else if (history !== "unchanged") {
        afterDispatchRead(f, workerId, action === "stop" ? 1 : 2, async () => {
          f.events.set(workerId, [...original, ...competingEvents(workerId, original[2].scope, history, original.length)]);
          await f.reload().status(parentId, runId);
          inspected = true;
        });
      }
      const eligible = history === "unchanged";
      if (action === "stop" || eligible) await run();
      else await assert.rejects(run, liveRefusal);
      assert.equal(inspected, history !== "unchanged" && history !== "request only");
      assert.equal(f.saved().writerEvidence.grants.length, grants + Number(action === "begin" && eligible));
      assert.equal(f.saved().latest?.phase, action === "result" && eligible ? "Review" : undefined);
      assert.deepEqual(f.stopped, action === "stop" && eligible ? [workerId] : []);
      assert.equal(currentExecution(f.saved())?.cancellation?.state, action === "stop" && eligible ? "acknowledged" : undefined);
      assert.equal(f.saved().ownerStopped === true, action === "stop");
    });
  }
});

test("an older status read preserves a competing dispatch and later exact completion", async t => {
  for (const history of [...competingHistories, "provider contradiction without request"] as const) await t.test(history, async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    const original = f.events.get(workerId)!;
    const sparse = history === "provider contradiction without request";
    const competing = sparse ? contradictoryProviderSession(original).slice(1)
      : competingEvents(workerId, original[2].scope, history, original.length);
    let inspected = false;
    afterDispatchRead(f, workerId, 1, async () => {
      f.events.set(workerId, sparse ? competing : [...original, ...competing]);
      await f.reload().status(parentId, runId);
      inspected = true;
    });
    await f.reload().status(parentId, runId);
    assert.equal(inspected, true);

    f.events.set(workerId, original);
    await assert.rejects(phaseCall({ ...f, api: f.reload() }, workerId, {
      action: "begin", phase: "Review", handoff: f.saved().id, attempt: f.saved().args.attempt,
    }), liveRefusal);
    assert.equal(f.saved().writerEvidence.grants.length, 0);

    f.finish(workerId);
    const completed = f.events.get(workerId)!;
    if (sparse) {
      const otherSession = structuredClone(completed);
      for (const event of otherSession.slice(1)) Object.assign(event.data, { providerThreadId: "fixture-other-provider-session" });
      f.events.set(workerId, otherSession);
      await f.settle(workerId);
      assert.equal(currentExecution(f.saved())?.completion, undefined);
      f.events.set(workerId, completed);
    } else {
      const seq = original.length + competing.length + 1;
      f.events.set(workerId, [...original, ...competing, { ...completed.at(-1)!, seq, createdAt: seq }]);
    }
    await f.settle(workerId);
    f.reload();
    const terminal = savedView(f, runId!);
    assert.equal(terminal?.completion?.kind, "completed");
    assert.equal(terminal?.completion?.turnId, "spawn-turn");
    assert.equal(terminal?.acceptance, undefined);
  });
});

test("sparse session observations fence Review grants and results", async t => {
  for (const action of ["begin", "result"] as const) for (const conflict of [false, true]) {
    await t.test(`${action} / ${conflict ? "conflicting" : "matching"}`, async t => {
      const f = fixture(t);
      const { runId } = (await f.api.start(parentId, request))!;
      const original = f.events.get(workerId)!;
      if (action === "result") await f.begin();
      const grants = f.saved().writerEvidence.grants.length;
      let inspected = false;
      afterDispatchRead(f, workerId, 2, async () => {
        f.events.set(workerId, (conflict ? contradictoryProviderSession(original) : original).slice(1));
        if (action === "begin") await f.reload().status(parentId, runId);
        else await f.settle(workerId);
        f.events.set(workerId, original);
        await f.reload().status(parentId, runId);
        inspected = true;
      });
      const execute = action === "begin" ? f.begin : f.result;
      if (conflict) await assert.rejects(execute, liveRefusal);
      else await execute();
      assert.equal(inspected, true);
      assert.equal(f.saved().writerEvidence.grants.length, grants + Number(!conflict && action === "begin"));
      assert.equal(f.saved().acceptances?.length ?? 0, Number(!conflict && action === "result"));
      assert.equal(currentExecution(f.saved())?.completion, undefined);
      assert.deepEqual(f.notices, []);
      assert.deepEqual(f.archived, []);
    });
  }
});

test("native Archive can authorize only with the same unique live dispatch", async t => {
  const histories = ["matching start", "matching request", "missing start", "request only", "deleted", ...competingHistories,
    "partial competing start", "duplicate acceptance", "matching sessions without request", "provider contradiction without request"] as const;
  for (const history of histories) await t.test(history, async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start(parentId, request))!;
    const clean = { destination: "next", reason: "Accepted", checks: ["fixture checks"] };
    await runPhase(f, handoff, clean);
    for (const phase of ["apply", "verify"]) {
      await advanceTo(f, handoff, phase);
      await runPhase(f, handoff, clean);
    }
    await advanceTo(f, handoff, "archive");
    const { h, r, thread } = await runPhase(f, handoff);
    const authorize = () => phaseCall(f, thread, { handoff, attempt: r.args.attempt,
      action: "authorize", phase: "Archive", pid: 4321 });
    const eligible = history === "matching start" || history === "matching request" || history === "missing start" ||
      history === "matching sessions without request";
    let inspected = false;
    if (history === "request only") {
      f.hooks.rewriteEvents = ({ threadId, rows }) => threadId === thread ? rows.slice(0, 1) : rows;
    } else if (history === "deleted") {
      f.hooks.processIdentity = async () => {
        await observeDeletion(f, h.run.id, thread);
        inspected = true;
        return {};
      };
    } else {
      f.hooks.processIdentity = async () => {
        if (history === "matching request" || history === "partial competing start" || history === "duplicate acceptance" ||
            history === "provider contradiction without request" || history === "matching sessions without request" || history === "missing start") {
          f.hooks.rewriteEvents = ({ threadId, rows }) => {
            if (threadId !== thread) return rows;
            if (history === "matching request") return rows.slice(0, 1);
            if (history === "missing start") return [rows[0], rows[2]];
            if (history === "duplicate acceptance") return [...rows, { ...rows[2], seq: 4, createdAt: 4 }];
            if (history === "matching sessions without request") return rows.slice(1);
            if (history === "provider contradiction without request") return contradictoryProviderSession(rows).slice(1);
            const foreign = lifecycleEvents(thread, "fixture-other")[1];
            return [rows[0], { ...foreign, seq: 4, createdAt: 4 }];
          };
        } else if (history !== "matching start") {
          f.hooks.events = worker => worker === thread ? competingEvents(thread, lifecycleEvents(thread)[2].scope, history) : [];
        }
        await f.reload().status(parentId, h.run.id);
        delete f.hooks.rewriteEvents;
        delete f.hooks.events;
        if (!eligible) await f.reload().status(parentId, h.run.id);
        inspected = true;
        return {};
      };
    }
    if (eligible) assert.ok("invocation" in await authorize());
    else await assert.rejects(authorize(), liveRefusal);
    assert.equal(inspected, history !== "request only");
    const saved = f.store.get(handoff);
    if (history === "deleted") {
      assert.equal(currentExecution(saved)?.workerDeleted, true);
      assert.equal(currentExecution(saved)?.completion, undefined);
      assert.equal(currentExecution(saved)?.cancellation, undefined);
    }
    assert.equal(!!saved.intent, eligible);
    assert.equal(saved.nativePid, eligible ? 4321 : undefined);
    assert.equal(f.store.archiveHold(saved.hostId, saved.workspace.planningRoot)?.handoff, eligible ? handoff : undefined);
  });
});

test("settlement still attributes an exact completed retry independently of live authority", async t => {
  const f = fixture(t);
  await f.api.start(parentId, request);
  f.finish(workerId, "failed");
  const original = f.events.get(workerId)!;
  const retry = lifecycleEvents(workerId, "retry", "completed", original.length);
  Object.assign(retry[0].data, { source: "retry", retryOfRequestId: "spawn", retryAttempt: 2 });
  const proof = await checkDispatches(f.bb.sdk, workerId, [...original, ...retry] as never, f.bb.pluginId);
  assert.deepEqual(proof, { declines: [], possibleContinuation: true });
});

test("worker archival and terminal evidence can arrive in either order", async t => {
  for (const archiveFirst of [true, false]) await t.test(archiveFirst ? "archive first" : "terminal first", async t => {
    const f = fixture(t);
    const { runId } = (await f.api.start(parentId, request))!;
    await f.begin();
    await f.result();
    f.children.get(workerId)!.archivedAt = 2;
    const reloaded = f.reload();
    if (archiveFirst) {
      f.children.get(workerId)!.status = "idle";
      await f.settle(workerId, "archived");
      const saved = await reloaded.status(parentId, runId);
      assert.equal(saved?.execution?.completion, undefined);
      assert.equal(saved?.execution?.workerArchivedAt, 2);
      assert.equal(f.notices.length, 0);
      assert.equal((await reloaded.advance(parentId, runId)).runId, runId);
      await assert.rejects(reloaded.close(parentId, runId), /Missing exact terminal dispatch/);
      assert.equal(f.saved().closed, undefined);
      const active = f.events.get(workerId)!;
      f.finish(workerId);
      const terminal = f.events.get(workerId)!;
      terminal.push({ ...terminal.at(-1)!, seq: terminal.length + 1 });
      await f.settle(workerId);
      assert.equal((await reloaded.status(parentId, runId))?.execution?.completion, undefined);
      f.events.set(workerId, active);
    }
    f.finish(workerId);
    const saved = await reloaded.status(parentId, runId);
    assert.equal(saved?.execution?.completion?.kind, "completed");
    await f.settle(workerId, "archived");
    assert.equal(f.notices.length, 1);
    assert.equal((await reloaded.advance(parentId, runId)).phase, "Apply");
  });
});

test("owner Stop uses individual evidence during an inventory outage", async t => {
  for (const control of ["active", "queued", "unproven"] as const) await t.test(control, async t => {
    const f = fixture(t);
    f.controls.inventory = async () => { throw new Error("Inventory unavailable"); };
    if (control !== "active") f.controls.reply = async () => {
      f.events.delete(workerId);
      if (control === "queued") {
        f.queue.set(workerId, [{ id: "fixture-queue", threadId: workerId, originPluginId: f.bb.pluginId,
          payload: { kind: "inline" }, model: reviewModel.model, reasoningLevel: reviewModel.reasoningLevel,
          permissionMode, content: [{ type: "text", text: f.spawned[0].prompt, mentions: [] }] }]);
        f.children.get(workerId)!.status = "pending";
      }
    };
    const started = (await f.api.start(parentId, request))!;
    assert.equal(started.execution.workerId, undefined);
    const reloaded = f.reload();
    await Promise.all([f.api.stop(parentId, started.runId), reloaded.stop(parentId, started.runId)]);
    assert.deepEqual(f.stopped, control === "unproven" ? [] : [workerId]);
    assert.equal(f.saved().ownerStopped, true);
    assert.equal(f.saved().boundRunId, undefined);
    assert.equal(f.saved().writerEvidence.grants.length, 0);
    if (control === "queued") {
      const [entry] = f.queue.get(workerId)!;
      f.queue.delete(workerId);
      f.children.get(workerId)!.status = "idle";
      const view = await reloaded.status(parentId, started.runId);
      assert.equal(view?.execution?.evidenceGap, "queue-cancellation-unproven");
      assert.equal(view?.execution?.completion, undefined);
      assert.equal(f.saved().closed, undefined);
      await f.api.execution.settled({
        thread: await f.bb.sdk.threads.get({ threadId: workerId }), outcome: "cancelled", entry,
      } as never);
      assert.equal((await reloaded.status(parentId, started.runId))?.execution?.completion?.kind, "cancelled");
    }
  });
});

test("external cancellation is exact, leaves owner stop unset, and fences a stale attempt", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  const input = { ownerThreadId: parentId, runId: started.runId!, workerId, handoffId: started.handoff, target: "running" as const };
  assert.equal(await f.api.execution.cancelExternal({ ...input, ownerThreadId: "other" }), false);
  assert.equal(await f.api.execution.cancelExternal({ ...input, workerId: conflictingId }), false);
  const entered = deferred(), release = deferred();
  f.controls.stop = async () => { entered.done(); await release.promise; throw new Error("lost stop reply"); };
  const stop = f.api.execution.cancelExternal(input);
  await entered.promise;
  assert.equal(await f.api.execution.cancelExternal(input), false);
  await assert.rejects(f.begin(), /current, verified Loop attachment/);
  assert.equal(f.saved().ownerStopped, undefined);
  let successor;
  try {
    f.store.update(f.saved(), r => {
      r.args.attempt = "fixture-successor";
      r.predecessor = input.runId;
      r.executions!.push(reserveExecution(r, "Review"));
    });
    successor = currentExecution(f.saved());
    assert.equal(await f.api.execution.cancelExternal(input), false);
  } finally { release.done(); await stop; }
  assert.equal(await stop, true);
  assert.deepEqual(f.stopped, [workerId]);
  assert.equal(savedView(f, input.runId)?.cancellation?.state, "uncertain");
  assert.equal(savedView(f, input.runId)?.completion, undefined);
  assert.deepEqual(currentExecution(f.saved()), successor);
  f.finish(workerId, "interrupted");
  await f.settle(workerId);
  assert.equal(savedView(f, input.runId)?.state, "interrupted");
  assert.equal(f.notices.length, 0);
  assert.equal(f.saved().args.attempt, "fixture-successor");
});

test("Loop offers the direct phase tool only to its own seeded worker origin", () => {
  type Config = Parameters<typeof agentConfiguration>[0];
  const context = { thread: { parentThreadId: null }, pluginMetadata: { loopWorker: 1 },
    origin: { kind: null, pluginId: "openspec-loop" } } as unknown as Config;
  assert.deepEqual(agentConfiguration(context).tools, ["openspec_loop_phase"]);
  assert.deepEqual(agentConfiguration({ ...context, pluginMetadata: {} }).tools, []);
  assert.deepEqual(agentConfiguration({ ...context, origin: { kind: "fork", pluginId: "openspec-loop" } }).tools, []);
  assert.deepEqual(agentConfiguration({ ...context, origin: { kind: null, pluginId: "unrelated" } }).tools, []);
});


async function queuedFixture(t: TestContext) {
  const f = fixture(t);
  let original: Events = [];
  const queued = { id: "queued-fixture", threadId: workerId, originPluginId: f.bb.pluginId,
    payload: { kind: "inline" }, model: reviewModel.model, reasoningLevel: reviewModel.reasoningLevel,
    permissionMode, content: [{ type: "text", text: "", mentions: [] }] };
  f.controls.reply = async () => {
    original = f.events.get(workerId)!;
    queued.content[0].text = f.spawned[0].prompt!;
    f.events.delete(workerId);
    f.queue.set(workerId, [queued]);
    f.children.get(workerId)!.status = "pending";
  };
  const started = (await f.api.start(parentId, request))!;
  return { f, queued, started, original };
}

test("queued cancellation requires the exact attached first message", async t => {
  const { f, queued, started } = await queuedFixture(t);
  const thread = await f.bb.sdk.threads.get({ threadId: workerId });
  const run = { ownerThreadId: parentId, runId: started.runId! };
  const projection = await uiClient(f.api, f.store).details(started.runId);
  assert.equal(projection?.state, "queued");
  assert.equal(projection?.startedAt, null);
  assert.equal(projection?.canStop, true);
  assert.equal(savedView(f, run.runId)?.workerId, workerId);
  assert.equal(currentExecution(f.saved())?.attachment?.queueId, queued.id);
  f.queue.set(workerId, [{ ...queued, id: "another-queue-row" }]);
  assert.deepEqual(await uiClient(f.api, f.store).stop(started.runId), { cancellationRecorded: false });
  assert.deepEqual(f.stopped, []);
  f.queue.set(workerId, [queued]);
  assert.deepEqual(await uiClient(f.api, f.store).stop(started.runId), { cancellationRecorded: true });
  assert.deepEqual(f.stopped, [workerId]);
  f.queue.delete(workerId);
  await f.api.execution.settled({ thread, outcome: "cancelled", entry: { ...queued, id: "another-queue-row" } } as never);
  assert.equal(savedView(f, run.runId)?.completion, undefined);
  const foreignAcceptance = lifecycleEvents(workerId, "another-turn")[2];
  f.events.set(workerId, [{ ...foreignAcceptance, seq: 1 }]);
  await f.api.execution.settled({ thread, outcome: "cancelled", entry: queued } as never);
  assert.equal(savedView(f, run.runId)?.completion, undefined);
  f.events.delete(workerId);
  await f.api.execution.settled({ thread, outcome: "cancelled", entry: queued } as never);
  assert.equal(savedView(f, run.runId)?.completion?.queueId, queued.id);
  assert.equal(savedView(f, run.runId)?.state, "cancelled");
  assert.equal(f.notices.length, 1);
  assert.equal(f.saved().closed, undefined);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
});

test("queued Stop remembers activity seen before or after its queue read", async t => {
  for (const afterQueue of [false, true]) await t.test(afterQueue ? "after queue" : "before queue", async t => {
    const { f, started } = await queuedFixture(t);
    const observe = async () => { f.events.set(workerId, lifecycleEvents(workerId, "another-turn").slice(0, 2)); };
    if (afterQueue) f.controls.queue = observe;
    else await observe();
    assert.deepEqual(await uiClient(f.api, f.store).stop(started.runId), { cancellationRecorded: false });
    f.controls.queue = async () => {};
    f.events.delete(workerId);
    assert.deepEqual(await uiClient(f.reload(), f.store).stop(started.runId), { cancellationRecorded: false });
    assert.equal(currentExecution(f.saved())?.cancellation, undefined);
    assert.deepEqual(f.stopped, []);
  });
});

test("concurrent status can confirm an inspected turn and invalidate an inspected queue or turn", async t => {
  const controls = [
    ["begin", "request only"], ["begin", "matching start"],
    ["stop", "request only"], ["stop", "matching start"], ["stop", "different turn"],
    ["queued stop", "matching start"], ["queued stop", "unchanged"],
  ] as const;
  for (const [action, progress] of controls) await t.test(`${action} / ${progress}`, async t => {
    const f = fixture(t);
    let original: Events = [];
    f.controls.reply = async () => {
      const spawned = f.spawned[0];
      original = f.events.get(workerId)!;
      f.events.delete(workerId);
      f.queue.set(workerId, [{ id: "fixture-queue", threadId: workerId, originPluginId: f.bb.pluginId,
        payload: { kind: "inline" }, model: reviewModel.model, reasoningLevel: reviewModel.reasoningLevel,
        permissionMode, content: [{ type: "text", text: spawned.prompt, mentions: [] }] }]);
      f.children.get(workerId)!.status = "pending";
    };
    const started = (await f.api.start(parentId, request))!;
    assert.equal(currentExecution(f.saved())?.dispatch, undefined);
    if (action !== "queued stop") {
      f.events.set(workerId, original);
      f.queue.delete(workerId);
      f.children.get(workerId)!.status = "active";
    }
    let inspected: ReturnType<typeof f.saved> | undefined;
    if (progress !== "unchanged") {
      afterDispatchRead(f, workerId, action === "queued stop" ? 2 : 1, async () => {
        const observed = progress === "request only" ? original.slice(0, 1) : structuredClone(original);
        if (progress === "different turn")
          for (const { scope } of observed) if (scope.kind === "turn") Object.assign(scope, { turnId: "fixture-other-turn" });
        f.events.set(workerId, observed);
        f.queue.delete(workerId);
        f.children.get(workerId)!.status = "active";
        await f.reload().status(parentId, started.runId);
        inspected = f.saved();
        f.events.set(workerId, original);
      });
    }
    if (action === "begin") {
      assert.ok("clearance" in await f.begin());
      assert.equal(f.saved().writerEvidence.grants.length, 1);
    } else {
      await f.api.stop(parentId, started.runId);
      const eligible = action === "queued stop" ? progress === "unchanged" : progress !== "different turn";
      assert.deepEqual(f.stopped, eligible ? [workerId] : []);
      assert.equal(currentExecution(f.saved())?.cancellation?.state, eligible ? "acknowledged" : undefined);
      assert.equal(f.saved().ownerStopped, true);
    }
    if (progress !== "unchanged") {
      assert.ok(inspected);
      const observed = currentExecution(inspected)?.dispatch;
      assert.equal(observed?.requestId, "spawn");
      assert.equal(observed?.turnId,
        progress === "request only" ? undefined : progress === "different turn" ? "fixture-other-turn" : "spawn-turn");
      assert.equal(inspected.writerEvidence.grants.length, 0);
    }
  });
});

test("owner and panel Stop respect partial dispatch evidence committed by status", async t => {
  const cases = [[false, "compatible"], [false, "competing start"], [false, "provider contradiction"],
    [true, "compatible"], [true, "competing start"]] as const;
  for (const actor of ["owner", "panel"] as const) for (const [queued, history] of cases) {
    await t.test(`${actor} / ${queued ? "queued" : "live"} / ${history}`, async t => {
      const f = fixture(t);
      let original: Events = [];
      f.controls.reply = async () => {
        original = f.events.get(workerId)!;
        if (!queued) return;
        f.events.delete(workerId);
        f.queue.set(workerId, [{ id: "fixture-queue", threadId: workerId, originPluginId: f.bb.pluginId,
          payload: { kind: "inline" }, model: reviewModel.model, reasoningLevel: reviewModel.reasoningLevel,
          permissionMode, content: [{ type: "text", text: f.spawned[0].prompt, mentions: [] }] }]);
        f.children.get(workerId)!.status = "pending";
      };
      const { runId } = (await f.api.start(parentId, request))!;
      const competing = history !== "compatible";
      let inspected = false;
      afterDispatchRead(f, workerId, queued ? 2 : 1, async () => {
        if (!queued) {
          const foreign = lifecycleEvents(workerId, "fixture-other")[1];
          const observed = history === "provider contradiction" ? contradictoryProviderSession(original).slice(1)
            : competing ? [original[0], { ...foreign, seq: 4, createdAt: 4 }] : original.slice(1);
          f.events.set(workerId, observed);
        } else if (competing) {
          f.events.set(workerId, [original[1]]);
          f.queue.delete(workerId);
          f.children.get(workerId)!.status = "starting";
        }
        await f.reload().status(parentId, runId);
        if (!queued) {
          f.events.set(workerId, original);
          await f.reload().status(parentId, runId);
        }
        inspected = true;
      });
      if (actor === "owner") await f.api.stop(parentId, runId);
      else await uiClient(f.api, f.store).stop(runId);
      assert.equal(inspected, true);
      assert.equal(f.saved().ownerStopped === true, actor === "owner");
      assert.equal(currentExecution(f.saved())?.cancellation?.state, competing ? undefined : "acknowledged");
      assert.deepEqual(f.stopped, competing ? [] : [workerId]);
    });
  }
});

test("reload can finish an exact saved acknowledgement after evidence becomes available", async t => {
  for (const conflict of [false, true]) await t.test(conflict ? "contradictory partial evidence" : "compatible partial evidence", async t => {
    const f = fixture(t);
    let original: Events = [];
    f.controls.reply = async () => {
      original = f.events.get(workerId)!;
      f.events.set(workerId, (conflict ? contradictoryProviderSession(original) : original).slice(1));
    };
    const first = (await f.api.start(parentId, request))!;
    assert.equal(first.state, "held");
    assert.equal(currentExecution(f.saved())?.acknowledgedWorker, workerId);
    assert.equal(f.saved().boundRunId, undefined);
    assert.equal(first.execution.workerId, undefined);
    f.events.set(workerId, original);
    const restored = await f.reload().status(parentId, first.runId);
    assert.equal(restored?.runId, first.runId);
    assert.equal(restored?.execution.workerId, workerId);
    assert.equal(f.saved().boundRunId, first.runId);
    if (conflict) await assert.rejects(() => f.begin(), liveRefusal);
    else await f.begin();
    assert.equal(f.saved().writerEvidence.grants.length, Number(!conflict));
    assert.equal(f.spawned.length, 1);
  });
});

test("a late verified attachment restores quarantine proof while explicit resume controls the successor", async t => {
  const f = fixture(t);
  let original: Events = [];
  f.controls.reply = async () => {
    original = f.events.get(workerId)!;
    f.events.delete(workerId);
  };
  const first = (await f.api.start(parentId, request))!;
  f.expireLease(first.handoff);
  const reloaded = f.reload();
  assert.equal((await reloaded.status(parentId, first.runId))?.quarantine?.reason, "ambiguous-dispatch");
  f.controls.reply = async () => {};
  f.events.set(workerId, original);
  const restored = await reloaded.status(parentId, first.runId);
  assert.equal(restored?.execution.workerId, workerId);
  assert.match(restored?.quarantine?.restored?.evidence ?? "", /Verified exact BB worker/);
  assert.equal(restored?.execution.active, false);
  await assert.rejects(f.begin(), /quarantined/);
  f.finish(workerId);
  await f.settle(workerId);
  assert.equal((await reloaded.advance(parentId, first.runId)).runId, first.runId);
  assert.equal(f.spawned.length, 1);
  const resumed = await reloaded.resume(parentId, first.handoff);
  assert.notEqual(resumed.runId, first.runId);
  assert.equal(resumed.execution.predecessor, first.runId);
  assert.equal(resumed.quarantine, undefined);
  assert.equal(f.spawned.length, 2);
});

test("clearance rechecks hidden worker inventory and retains native permission denial on the saved result", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  f.children.set(conflictingId, { ...f.children.get(workerId)! });
  await assert.rejects(f.begin(), /conflicting BB identity/);
  assert.equal(f.saved().writerEvidence.grants.length, 0);
  f.children.delete(conflictingId);
  await f.begin();
  const rows = f.events.get(workerId)!;
  rows.push({ ...rows.at(-1)!, seq: 4, createdAt: 4, type: "system/permissionGrant/lifecycle",
    data: { interactionId: "fixture-denial", status: "resolved", resolution: { decision: "deny" } } as never });
  await f.result();
  const acceptance = savedView(f, started.runId!)?.acceptance;
  assert.equal(acceptance?.blocker?.kind, "permission");
  assert.match(acceptance!.blocker!.evidence, /BB permission denied.*fixture-denial/);
  assert.equal(acceptance?.stop, true);
});

test("saved progress projects the exact native permission blocker after a result replay", async t => {
  const f = fixture(t);
  const { runId } = (await f.api.start(parentId, request))!;
  await f.begin();
  await f.result();
  const ui = uiClient(f.reload(), f.store);
  const before = await ui.details(runId);
  assert.equal(before?.outcome, "next");
  assert.equal(before?.blocker, null);
  const rows = f.events.get(workerId)!;
  rows.push({ ...rows.at(-1)!, seq: 4, createdAt: 4, type: "system/permissionGrant/lifecycle",
    data: { interactionId: "fixture-private-denial", status: "resolved", resolution: { decision: "deny" } } as never });
  assert.deepEqual(await f.result(), { accepted: true });
  assert.equal((await f.reload().status(parentId, runId))?.stopReason?.kind, "permission");
  const after = await ui.details(runId);
  assert.equal(after?.outcome, "next");
  assert.equal(after?.blocker, "permission");
  assert.doesNotMatch(JSON.stringify(after), /fixture-private-denial|Use the original BB interaction/);
});

test("a native denial discovered at advance is retained on its exact attempt without result replay", async t => {
  for (const timing of ["first proof", "second proof", "final read", "predecessor worker"] as const) await t.test(timing, async t => {
    const f = harness(t);
    const { handoff } = (await f.api.start(parentId, request))!;
    const clean = { destination: "next", reason: "Accepted", checks: ["fixture checks"] };
    const review = await runPhase(f, handoff, clean);
    await advanceTo(f, handoff, "apply");
    const apply = await runPhase(f, handoff, clean);
    const runId = apply.h.run.id;
    const ui = uiClient(f.reload(), f.store);
    assert.equal((await ui.details(runId))?.blocker, null);
    const exact = timing !== "predecessor worker";
    let visible = timing === "first proof" || !exact;
    let observed = false;
    f.hooks.events = thread => {
      if (!visible || thread !== (exact ? apply.thread : review.thread)) return [];
      observed = true;
      return [{
        id: "fixture-denial", seq: 1, threadId: thread, type: "system/permissionGrant/lifecycle", createdAt: 3,
        scope: lifecycleEvents(thread)[1].scope,
        data: { interactionId: "fixture-private-denial", status: "resolved", resolution: { decision: "deny" } },
      }];
    };
    if (timing === "second proof") f.hooks.openspec = () => {
      visible = true;
      return { path: "/fixture/openspec" };
    };
    if (timing === "second proof" || timing === "final read") f.hooks.snapshot = () => {
      visible = timing === "final read";
      return f.snapshots.value;
    };
    const advanced = await f.reload().advance(parentId, runId);
    assert.equal(observed, true);
    delete f.hooks.openspec;
    delete f.hooks.snapshot;
    delete f.hooks.events;
    const blocker = advanced.stopReason;
    const observedPanel = await ui.details(runId);
    if (exact) {
      assert.equal(advanced.runId, runId);
      assert.equal(f.dispatches.length, 2);
      assert.equal(blocker?.kind, "permission");
      assert.ok(blocker && "interactionId" in blocker);
      assert.equal(blocker.interactionId, "fixture-private-denial");
      assert.deepEqual((await ui.delivery(handoff, runId))?.phases.flatMap(p => p.planned), []);
      assert.equal(blocker.worker, apply.thread);
      assert.equal(blocker.call, apply.h.calls[0].id);
      await f.reload().resume(parentId, handoff);
    } else {
      assert.equal(advanced.phase, "Verify");
      assert.equal(blocker, undefined);
    }
    assert.equal(f.dispatches.length, 3);
    const historical = (await f.reload().status(parentId, runId))!;
    assert.equal(historical.execution.current, false);
    assert.deepEqual(historical.execution.acceptance?.result, { ...clean, findings: [] });
    assert.deepEqual({ stopReason: historical.stopReason, blocker: observedPanel?.blocker },
      { stopReason: exact ? blocker : undefined, blocker: exact ? "permission" : null });
    assert.equal(f.store.get(handoff).acceptances?.filter(entry => entry.run === runId && !entry.superseded).length, 1);
    const panel = await ui.details(runId);
    assert.equal(panel?.outcome, "next");
    assert.equal(panel?.blocker, exact ? "permission" : null);
    assert.doesNotMatch(JSON.stringify(panel), /fixture-private-denial|Use the original BB interaction/);
  });
});


test("only explicit resume can dispatch an expired untouched reservation after rechecking the plan", async t => {
  const f = fixture(t);
  f.hooks.intake = ({ identify }) => {
    if (!identify) f.hooks.environment = () => ({ status: "provisioning" });
    return { workspace: target.workspace, change: request.change, ...(identify ? {} : { handoff: target.admitted }) };
  };
  const started = (await f.api.start(parentId, request))!;
  assert.equal(started.state, "reserved");
  assert.match(started.submissionDiagnostic!, /environment is not ready/);
  assert.equal(f.spawned.length, 0);
  f.expireLease(started.handoff);
  delete f.hooks.environment;
  const previous = f.snapshots.value;
  f.snapshots.value = { ...previous, mainSpecs: "changed" };
  const reloaded = f.reload();
  assert.equal((await reloaded.start(parentId, request))?.runId, started.runId);
  assert.equal((await reloaded.advance(parentId, started.runId!)).runId, started.runId);
  await assert.rejects(reloaded.resume(parentId, started.runId!), /admitted plan or canonical specs changed/);
  assert.equal(f.spawned.length, 0);
  f.snapshots.value = previous;
  f.hooks.providers = () => {
    f.snapshots.value = { ...previous, mainSpecs: "changed during launch qualification" };
    return [provider];
  };
  await assert.rejects(reloaded.resume(parentId, started.runId!), /admitted plan or canonical specs changed/);
  assert.equal(f.spawned.length, 0);
  f.hooks.providers = () => [provider];
  // Implementation edits do not change the inputs for the initial independent Review.
  f.snapshots.value = { ...previous, implementation: "owner edits", full: "owner edits" };
  assert.equal((await reloaded.resume(parentId, started.runId!))?.runId, started.runId);
  assert.equal(f.spawned.length, 1);
  assert.equal(f.saved().boundRunId, started.runId);
});

test("recovery of an expired ordinary resume rechecks the exact workspace inputs before spawn", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  await f.begin();
  f.finish(workerId, "interrupted");
  await f.settle(workerId);

  // The existing partial implementation is part of the inputs for the fresh Review.
  const qualified = { ...f.snapshots.value, implementation: "partial implementation", full: "qualified inputs" };
  f.snapshots.value = qualified;
  f.hooks.environment = () => ({ status: "provisioning" });
  const reserved = await f.api.resume(parentId, started.handoff);
  assert.equal(reserved.state, "reserved");
  assert.equal(reserved.execution.predecessor, started.runId);
  assert.equal(f.spawned.length, 1);
  f.expireLease(started.handoff);
  delete f.hooks.environment;
  const reloaded = f.reload();

  await assert.rejects(reloaded.resume(parentId, reserved.runId, true), /same resume form/);
  for (const key of ["plan", "mainSpecs", "implementation"] as const) {
    f.snapshots.value = { ...qualified, [key]: "changed", full: "drift in " + key };
    await assert.rejects(reloaded.resume(parentId, reserved.runId), /inputs changed since the resume was reserved/i);
    assert.equal(f.spawned.length, 1);
    assert.equal(currentExecution(f.saved())?.id, reserved.runId);
    assert.equal(currentExecution(f.saved())?.dispatchedAt, undefined);
  }
  f.snapshots.value = qualified;
  f.hooks.providers = () => {
    f.snapshots.value = { ...qualified, plan: "changed during launch qualification", full: "late drift" };
    return [provider];
  };
  await assert.rejects(reloaded.resume(parentId, reserved.runId), /inputs changed since the resume was reserved/i);
  assert.equal(f.spawned.length, 1);
  f.hooks.providers = () => [provider];
  f.snapshots.value = qualified;
  for (const move of ["parent", "host"]) {
    f.hooks.snapshot = () => {
      if (move === "parent") f.hooks.thread = id => id === parentId ? { environmentId: "moved" } : {};
      else f.hooks.environment = () => ({ hostId: "moved" });
      return qualified;
    };
    const held = await reloaded.resume(parentId, reserved.runId);
    assert.equal(held.state, "reserved");
    assert.match(held.submissionDiagnostic!, /no longer in the pinned project and environment|now runs on another host/);
    assert.equal(f.spawned.length, 1);
    delete f.hooks.thread;
    delete f.hooks.environment;
  }
  delete f.hooks.snapshot;
  const recovered = await reloaded.resume(parentId, reserved.runId);
  assert.equal(recovered.runId, reserved.runId);
  assert.equal(recovered.execution.predecessor, started.runId);
  assert.equal(f.spawned.length, 2);
  assert.equal(f.saved().boundRunId, reserved.runId);
});

test("delivery pages follow predecessor order and pin an exact selection without live reads", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  const id = started.handoff;
  const ids = [started.runId];
  f.store.update(f.saved(), r => {
    for (let i = 1; i <= 21; i++) {
      r.args.attempt = "fixture-attempt-" + i;
      r.predecessor = ids.at(-1)!;
      const next = reserveExecution(r, "Apply");
      ids.push(next.id);
      r.executions!.unshift(next);
    }
    r.decision = { id: "fixture", question: "private question", evidence: "private evidence",
      consequence: "private consequence", planRevision: true, answer: "private answer" };
    r.beginRefusal = { attempt: r.args.attempt, worker: workerId, call: "private call", phase: "Apply",
      at: 1, error: "private refusal" };
  });
  const ui = uiClient(f.reload(), f.store);
  const before = f.saved();
  f.reads.length = 0;
  const noLive = () => { throw Error("unexpected BB read"); };
  Object.assign(f.bb.sdk.threads, { get: noLive, list: noLive, spawn: noLive });
  const first = (await ui.delivery(id, started.runId))!;
  assert.equal(first.incomplete, false);
  assert.equal(first.current.runId, ids.at(-1));
  assert.equal(first.selected.runId, started.runId);
  assert.equal(first.selected.canStop, false);
  assert.equal(first.decision, "answered");
  assert.doesNotMatch(JSON.stringify(first), /private|permissionMode|workspace|promptDigest/);
  assert.equal(first.nextCursor, ids[20]);
  const last = (await ui.delivery(id, started.runId, first.nextCursor!))!;
  assert.equal(last.nextCursor, null);
  assert.deepEqual([...first.history, ...last.history].map(e => e.runId), ids);
  assert.deepEqual(first.history.find(e => e.runId === started.runId), first.selected);
  assert.equal(await ui.delivery(id, undefined, undefined, conflictingId), null);
  assert.equal(await ui.delivery(id, "loop_12345678-4321-4321-8321-123456789abc"), null);
  await assert.rejects(ui.delivery("other"), { code: "invalid_input" });
  assert.deepEqual(f.saved(), before);
  assert.deepEqual(f.reads, []);
  assert.equal(f.spawned.length, 1);
  assert.deepEqual(f.stopped, []);
});

test("consecutive repairs and a return to Review stay under the four headings in predecessor order", async t => {
  const f = fixture(t);
  const started = (await f.api.start(parentId, request))!;
  const id = started.handoff;
  // Review, Apply, Verify, two repairs in a row, Verify, then an authorized plan revision back to Review.
  const path = [["Apply", false], ["Verify", false], ["Apply", true], ["Apply", true], ["Verify", false],
    ["Revise", false], ["Review", false]] as const;
  f.store.update(f.saved(), r => {
    path.forEach(([phase, repair], i) => {
      r.args.attempt = "fixture-attempt-" + i;
      r.predecessor = r.executions!.at(0)!.id;
      if (repair) r.args.rechecks = { Verify: { verdict: {} as never, repairs: [] } };
      else delete r.args.rechecks;
      r.executions!.unshift(reserveExecution(r, phase));
    });
  });
  const view = (await uiClient(f.reload(), f.store).delivery(id))!;
  assert.equal(view.incomplete, false);
  assert.deepEqual(view.history.map(run => run.heading),
    ["Review", "Apply", "Verify", "Verify", "Verify", "Verify", "Review", "Review"]);
  assert.deepEqual(view.history.map(run => run.title.split(":")[0]),
    ["Review", "Apply", "Verify", "Repair", "Repair", "Verify", "Revise", "Review"]);
  // Only the attempt that went back to an earlier heading says where it returned from.
  assert.deepEqual(view.history.map(run => run.from), [null, null, null, null, null, null, "Verify", null]);
  // Work under later headings predates the return, so none of it can read as current proof.
  assert.deepEqual(view.phases.map(row => [row.phase, row.status]),
    [["Review", "active"], ["Apply", "recheck"], ["Verify", "recheck"], ["Archive", "planned"]]);
  assert.equal(view.current.launch, "waiting");
  assert.ok(view.history.every(run => !run.recheck), "no later result was accepted");
});

test("incomplete or conflicting delivery history cannot fabricate order or select a sibling", async t => {
  const f = fixture(t);
  const first = (await f.api.start(parentId, request))!;
  const next = reserveExecution({ ...f.saved(), predecessor: first.runId,
    args: { ...f.saved().args, attempt: "second" } }, "Verify");
  const ui = uiClient(f.api, f.store);
  for (const corrupt of ["missing", "cycle", "disconnected", "duplicate"]) {
    f.store.update(f.saved(), r => {
      const original = r.executions!.find(e => e.id === first.runId)!;
      r.args.attempt = next.attempt;
      r.predecessor = corrupt === "cycle" ? next.id : corrupt === "missing" ? "missing" :
        corrupt === "disconnected" ? null : first.runId;
      r.executions = [original, { ...next, predecessor: r.predecessor }];
      if (corrupt === "duplicate") r.executions.push({ ...original });
    });
    const view = (await ui.delivery(first.handoff))!;
    assert.equal(view.incomplete, true);
    assert.deepEqual(view.history, []);
    assert.equal(view.current.canStop, false);
    const detail = await ui.delivery(first.handoff, first.runId);
    if (corrupt === "duplicate") assert.equal(detail, null);
    else assert.equal(detail?.selected.runId, first.runId);
  }
  f.store.quarantine(first.handoff, r => {
    r.quarantine = { at: 1, reason: "ambiguous-dispatch", missing: ["private"],
      recheck: { command: "private command", instruction: "private instruction" } };
  });
  const other = f.store.create({ ...target, workspace: { ...target.workspace, checkout: "/other",
    planningRoot: "/other", changeDir: "/other/feature" } }, { ...request, checkout: "/other" }).record;
  assert.notEqual(other.id, first.handoff);
  assert.equal(await ui.delivery(other.id, first.runId), null);
  assert.equal(await ui.delivery(first.handoff, currentExecution(other)!.id), null);
  assert.equal((await ui.delivery(other.id))!.current.handoffId, other.id);
});

test("a click on the original queue cannot cancel the now running turn", async t => {
  const { f, started, original } = await queuedFixture(t);
  f.events.set(workerId, original);
  f.queue.delete(workerId);
  f.children.get(workerId)!.status = "active";
  const input = { ownerThreadId: parentId, runId: started.runId, workerId, handoffId: started.handoff };
  const ui = uiClient(f.api, f.store);
  assert.deepEqual(await ui.call("loopStopRun", { ...input, target: "queued" }), { cancellationRecorded: false });
  assert.equal(currentExecution(f.saved())!.cancellation, undefined);
  assert.deepEqual(f.stopped, []);
  assert.deepEqual(await ui.call("loopStopRun", { ...input, target: "running" }), { cancellationRecorded: true });
  assert.deepEqual(f.stopped, [workerId]);
});
