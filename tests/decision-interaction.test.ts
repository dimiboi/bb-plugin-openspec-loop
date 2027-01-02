import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { PluginInteractionRequest, PluginAgentToolContext } from "@get-bb/plugin-sdk";
import { loopCommand } from "../src/cli.ts";
import { deliveryView } from "../src/execution-ui.ts";
import { advanceTo, current, harness, lifecycleEvents, phaseCall, request, runPhase } from "./fixtures/workflow-harness.ts";

const question = { kind: "scope", planRevision: false, question: "Which date format?",
  evidence: "Dates cross time zones.", consequence: "A local date may differ." };
const choices = {
  options: [{ id: "local", label: "Local date", consequence: "Depends on the viewer." },
    { id: "utc", label: "UTC", consequence: "Consistent across zones." }],
  recommended: "utc", rationale: "Reports should agree.",
};
const context: PluginAgentToolContext = { threadId: "parent", projectId: "project", signal: new AbortController().signal };

async function waiting(t: TestContext, kind = "scope", verify = false) {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  if (verify) {
    for (const phase of ["apply", "verify"]) {
      await runPhase(f, handoff, { destination: "next", reason: "Ready", checks: ["covered"] });
      await advanceTo(f, handoff, phase);
    }
  }
  const { r, thread } = await runPhase(f, handoff, { destination: "escalate", reason: "Choose" }, { ...question, kind });
  const saved = () => current(f, handoff);
  const record = () => saved().decisions![0];
  const target = { handoff, run: r.boundRunId!, attempt: r.args.attempt, decision: saved().decision?.id ?? "missing" };
  const ask = (extra: object = choices, ctx = context) => f.reload().present({ ...target, ...extra }, ctx);
  const cli = (...args: string[]) => loopCommand(f.reload())(
    ["answer", handoff, target.attempt, target.decision, ...args, "--json"], context);
  const forms: PluginInteractionRequest[] = [];
  Object.assign(f.bb, { ui: { requestInput: async (req: PluginInteractionRequest, options: { signal: AbortSignal }) => {
    forms.push(req);
    return f.hooks.respond?.({ ...req.payload as object, signal: options.signal }) ?? { outcome: "cancelled", reason: "user" };
  } } });
  return { f, target, saved, record, ask, cli, forms, thread };
}

test("only the current eligible parent can present a human question and options", async t => {
  const { ask, forms, f, thread, record, target } = await waiting(t, "routine");
  await assert.rejects(ask());
  f.api.question("parent", target.run, target.attempt, { elevate: target.decision });
  for (const ctx of [{ threadId: thread }, { threadId: "thr_fixture_sibling" }, { projectId: "other" }])
    await assert.rejects(ask(choices, { ...context, ...ctx }));
  for (const bad of [{ run: "stale" }, { attempt: "other" }, { decision: "unknown" }, { answer: "yes" }, { phase: "Apply" },
    { recommended: "other" }, { rationale: " " }, { options: [] }, { options: [choices.options[0], choices.options[0]] },
    { options: [choices.options[0], { ...choices.options[1], consequence: " " }] }])
    await assert.rejects(ask({ ...choices, ...bad }));
  for (const bad of [{ originPluginId: "openspec-loop" }, { originPluginId: "workflows" }, { deletedAt: 1 },
    { archivedAt: 1 }, { environmentId: null }, { projectId: "other" }]) {
    f.hooks.thread = () => bad;
    await assert.rejects(ask());
  }
  f.hooks.thread = () => ({ parentThreadId: "thr_fixture_root" });
  for (const bad of [{ hostId: "moved" }, { id: "other" }, { hostLifecycle: "offline" }, { path: null }]) {
    f.hooks.environment = () => bad;
    await assert.rejects(ask());
  }
  assert.equal(forms.length, 0);
  assert.equal(record().presentations, undefined);
  delete f.hooks.environment;
  await assert.rejects(ask(), /cancelled/);
  assert.equal(forms.length, 1);
  assert.equal(record().presentations![0].openings[0].outcome, "cancelled");
  assert.equal(f.dispatches.length, 1);
});

test("receipt survives loss of the detached result and only the latest clarification resolves it", async t => {
  const { f, target, ask, forms, record, saved, cli } = await waiting(t);
  const text = "  Keep 'today'\n  as shown. ";
  f.hooks.respond = ({ opening, signal }) => {
    assert.equal(signal, context.signal);
    assert.equal(record().presentations?.[0].openings[0].opening, opening);
    assert.equal(record().presentations?.[0].openings[0].response, undefined);
    return { outcome: "submitted", value: { opening, text } };
  };
  await ask();
  const status = (await f.reload().status("parent", target.run))!;
  const response = status.decisions[0].presentations![0].openings[0].response!;
  assert.equal(status.decisions[0].state, "received");
  assert.equal(response.text, text);
  assert.equal(response.source, "composer");
  assert.equal(forms[0].threadId, "parent");
  assert.equal(forms[0].rendererId, "openspec-loop-decision");
  const { kind, planRevision, ...display } = question;
  assert.deepEqual(forms[0].payload, { ...display, ...choices, ...target, phase: "Review", call: record().call,
    change: "feature", opening: response.receipt });
  assert.equal(record().answer, undefined);
  await assert.rejects(ask());
  const interpretation = "  Use UTC for today's date. ";
  const resolve = (id: string, ...args: string[]) => cli("--receipt", id, "--interpretation", interpretation, ...args);
  for (const result of [await cli("--source", "human", "--answer", "replace"),
    await resolve(response.receipt, "--source", "human"), await resolve(response.receipt, "--answer", text),
    await resolve(response.receipt, "--adopt", "x"), await cli("--receipt", response.receipt, "--interpretation", " ")])
    assert.equal(result.exitCode, 1);
  f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, option: "utc" } });
  const result = await ask({ ...choices, receipt: response.receipt, clarification: "Which zone defines today?" });
  assert.deepEqual(result, { ...target, receipt: record().presentations![1].openings[0].opening });
  assert.equal((await resolve(response.receipt)).exitCode, 1);
  assert.equal((await resolve(result.receipt)).exitCode, 0);
  assert.equal((await resolve(result.receipt)).exitCode, 1);
  assert.equal(saved().answers?.length, 1);
  assert.equal(record().answer, "UTC");
  assert.equal(record().interpretation, interpretation);
  assert.equal(record().source, "human");
  assert.deepEqual(record().presentations![1].openings[0].response!.option, choices.options[1]);
  assert.ok(record().answeredAt! >= response.receivedAt);
  await f.api.advance("parent", target.run);
  assert.equal(f.dispatches.length, 1);
  const scope = { attempt: target.attempt, decisions: [target.decision], operation: "continue" as const };
  const next = await f.reload().resume("parent", target.run, false, scope);
  assert.equal(next.phase, "Review");
  assert.equal(f.dispatches.length, 2);
  const proof = await phaseCall(f, next.execution.workerId!, { handoff: target.handoff,
    attempt: next.attempt, phase: "Review", action: "begin" });
  assert.ok("clearance" in proof);
  const answer = proof.answers![0];
  assert.equal(answer.interpretation, interpretation);
  assert.equal(answer.receipt, result.receipt);
  assert.equal(answer.responses![0].text, text);
  assert.deepEqual(answer.responses![1].option, choices.options[1]);
  assert.equal(answer.responses![1].clarification, "Which zone defines today?");
});

test("strict submission keeps cancellation, blank, mixed, unknown and stale choices unresolved", async t => {
  const { f, forms, ask, record, saved, cli } = await waiting(t);
  const latest = () => record().presentations!.at(-1)!.openings.at(-1)!;
  await assert.rejects(ask(), /cancelled/);
  const original = latest().opening;
  await assert.rejects(ask());
  await assert.rejects(ask({ ...choices, reopen: original }));
  for (const bad of [{ text: " \n" }, { option: "other" }, { option: "utc", text: "local" },
    { option: "utc", source: "human" }, {}, { opening: original, option: "utc" }]) {
    const reopen = latest().opening;
    f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, ...bad } });
    await assert.rejects(ask({ reopen }), /Invalid decision response/);
    assert.equal(latest().outcome, "invalid");
    assert.notEqual(latest().opening, reopen);
    assert.equal(saved().answers, undefined);
    await assert.rejects(ask({ reopen }));
  }
  assert.equal(record().presentations!.length, 1);
  assert.equal(forms.length, 7);
  const text = "  Keep local 'day'.  ";
  const direct = (...flags: string[]) => cli("--source", "human", "--answer", text, ...flags);
  assert.equal((await direct()).exitCode, 1);
  assert.equal((await direct("--opening", original)).exitCode, 1);
  assert.equal((await direct("--opening", latest().opening, "--interpretation", "Local dates")).exitCode, 0);
  assert.equal(record().answer, text);
  assert.equal(record().interpretation, "Local dates");
  assert.equal(record().receipt, undefined);
  assert.equal(f.dispatches.length, 1);
});

for (const reason of ["timeout", "plugin-disposed", "thread-stopped", "thread-deleted", "server-restarted"]) {
  test("interruption leaves the claim and no receipt on " + reason, async t => {
    const { ask, f, record, saved } = await waiting(t);
    f.hooks.respond = () => ({ outcome: "cancelled", reason });
    await assert.rejects(ask(), /cancelled/);
    const last = record().presentations![0].openings[0];
    assert.equal(last.reason, reason);
    assert.equal(last.response, undefined);
    assert.equal(f.store.held("parent").handoffs[0].id, saved().id);
    assert.equal(f.dispatches.length, 1);
  });
}

function interaction(payload: unknown, status: string) {
  return { threadId: "parent", origin: { kind: "plugin", pluginId: "openspec-loop", rendererId: "openspec-loop-decision" },
    payload: { kind: "plugin", data: payload }, status };
}

test("a second coordinator cannot open or bypass a live form even with an empty BB inventory", async t => {
  const { f, ask, record, forms, saved, cli, target } = await waiting(t);
  function pending<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(fulfilled => { resolve = fulfilled; });
    return { resolve, promise };
  }
  const opened = pending<string>();
  const returned = pending<unknown>();
  f.hooks.respond = ({ opening }) => { opened.resolve(opening); return returned.promise; };
  const submit = ask();
  const reopen = await opened.promise;
  const inspect = async () => (await f.reload().status("parent", target.run))!.decisions[0];
  assert.equal((await inspect()).interaction, "in-flight");
  assert.equal((await inspect()).state, "presented");
  await assert.rejects(ask());
  await assert.rejects(ask({ reopen }));
  for (const status of ["pending", "resolving"]) {
    f.hooks.interactions = id => id === "parent" ? [interaction(forms[0].payload, status)] : [];
    assert.equal((await inspect()).interaction, status);
    await assert.rejects(ask({ reopen }));
  }
  delete f.hooks.interactions;
  assert.equal((await cli("--source", "human", "--answer", "bypass", "--opening", reopen)).exitCode, 1);
  assert.equal(record().answer, undefined);
  assert.equal(forms.length, 1);
  f.store.updateExecution(target.run, (_, e) => { e.notice = { state: "sent", at: 5 }; return true; });
  returned.resolve({ outcome: "submitted", value: { opening: reopen, option: "utc" } });
  assert.equal((await submit).receipt, reopen);
  assert.equal(saved().executions![0].notice?.at, 5);
  await assert.rejects(ask({ reopen }));
  assert.equal(record().presentations![0].openings.length, 1);
  assert.equal(f.dispatches.length, 1);
});

test("restart before local receipt requires affirmative absence and an explicit new reference", async t => {
  const { ask, f, record, forms, target, saved } = await waiting(t);
  let interrupted = saved();
  f.hooks.respond = () => { interrupted = saved(); throw new Error("transport lost"); };
  await assert.rejects(ask(), /transport lost/);
  assert.equal(record().presentations![0].openings[0].outcome, "interrupted");
  // Restore exactly the persisted bytes from before any local handling of the transport failure.
  f.store.update(saved(), r => Object.assign(r, interrupted));
  const reopen = record().presentations![0].openings[0].opening;
  for (const rows of [undefined, [{}], [interaction({}, "pending")], [interaction(forms[0].payload, "resolving")]]) {
    f.hooks.interactions = () => rows;
    await assert.rejects(ask({ reopen }));
  }
  f.hooks.interactions = id => id === "parent" ? [interaction({ ...forms[0].payload as object,
    handoff: "different", opening: "different" }, "pending")] : [];
  assert.equal((await f.reload().status("parent", target.run))!.decisions[0].interaction, "absent");
  await assert.rejects(ask());
  f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text: "Decided" } });
  const result = await ask({ reopen });
  assert.notEqual(result.receipt, reopen);
  assert.equal(forms.length, 2);
  assert.deepEqual(forms[1].payload, { ...forms[0].payload as object, opening: result.receipt });
  assert.deepEqual(record().presentations![0].openings.map(o => o.outcome), ["interrupted", "received"]);
  assert.equal(f.dispatches.length, 1);
});

for (const race of ["owner stop", "abort", "moved", "deleted", "denial", "source", "option", "closed"] as const) {
  test("no receipt when the original presentation races " + race, async t => {
    const { f, ask, saved, record, target, cli, forms } = await waiting(t);
    const controller = new AbortController();
    f.hooks.respond = async ({ opening }) => {
      if (race === "owner stop") await f.reload().stop("parent", target.run);
      if (race === "abort") controller.abort();
      if (race === "moved") f.hooks.environment = () => ({ hostId: "new" });
      if (race === "deleted") f.hooks.thread = id => id === "parent" ? { deletedAt: 1 } : {};
      if (race === "closed") await f.reload().close("parent", target.handoff);
      if (race === "source" || race === "option" || race === "denial") f.hooks.environment = () => {
        delete f.hooks.environment;
        f.store.updateExecution(target.run, (r, e) => {
          if (race === "source") r.acceptances![0].result = { destination: "next" };
          if (race === "option") r.decisions![0].presentations![0].options[0].label = "Changed";
          if (race === "denial") e.latePermission = { kind: "permission", denied: true, interactionId: "denial",
            evidence: "Denied", worker: e.attachment!.workerId, call: e.call };
          return true;
        });
      };
      return { outcome: "submitted", value: { opening, option: "local" } };
    };
    await assert.rejects(ask(choices, { ...context, signal: controller.signal }));
    const last = record().presentations![0].openings[0];
    assert.equal(last.response, undefined);
    assert.equal(saved().answers, undefined);
    assert.equal(f.dispatches.length, 1);
    assert.equal(forms.length, 1);
    assert.equal(!!saved().closed, race === "closed");
    if (race === "owner stop") {
      assert.equal((await cli("--opening", last.opening, "--answer", "UTC", "--source", "human")).exitCode, 0);
      assert.equal(saved().ownerStopped, true);
      const scope = { attempt: target.attempt, decisions: [target.decision], operation: "continue" as const };
      await assert.rejects(f.reload().resume("parent", target.run, false, scope), /after-stop/);
      await f.reload().resume("parent", target.run, false, { ...scope, afterStop: true });
      assert.equal(f.dispatches.length, 2);
    }
  });
}

test("a material Verify answer reaches fresh independent workers only after explicit revision", async t => {
  const { f, target, saved, record, ask, cli, thread: original } = await waiting(t, "scope", true);
  const { handoff, run, attempt, decision } = target;
  const text = "  Use 'UTC'\n  Keep filenames.  ";
  const interpretation = "Change the displayed date only.";
  f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text } });
  const result = await ask();
  const scope = { attempt, decisions: [decision], operation: "revise" as const };
  const resume = () => f.reload().resume("parent", run, false, scope);
  await assert.rejects(resume(), /pending decision/);
  assert.equal(f.dispatches.length, 3);
  const resolve = () => cli("--receipt", result.receipt, "--interpretation", interpretation);
  assert.deepEqual((await Promise.all([resolve(), resolve()])).map(r => r.exitCode).sort(), [0, 1]);
  assert.equal(saved().answers?.length, 1);
  await f.api.advance("parent", run);
  assert.equal(f.dispatches.length, 3);
  await Promise.all([resume(), resume()]);
  assert.equal(f.dispatches.length, 4);
  assert.equal(record().reserved?.run, saved().boundRunId);
  assert.equal(record().delivered, undefined);
  const workers = new Set([original]);
  for (const phase of ["Revise", "Review", "Apply", "Verify"] as const) {
    const current = saved();
    const worker = f.publish(handoff, phase).calls[0].childThreadId;
    assert.equal(workers.has(worker), false);
    workers.add(worker);
    assert.ok(!f.workers.get(worker)!.prompt!.includes(interpretation));
    const input = { handoff, attempt: current.args.attempt, phase };
    const proof = await phaseCall(f, worker, { ...input, action: "begin" });
    assert.ok("clearance" in proof);
    assert.equal(proof.answers?.[0].answer, text);
    assert.equal(proof.answers?.[0].interpretation, interpretation);
    assert.equal(proof.answers?.[0].receipt, result.receipt);
    assert.equal(proof.answers?.[0].operation, "revise");
    assert.equal(proof.answers?.[0].source, "human");
    if (phase !== "Review") await phaseCall(f, worker, { ...input, action: "opened" });
    if (phase === "Revise") f.snapshots.value = { ...f.snapshots.value, meaning: "UTC", full: "new" };
    await phaseCall(f, worker, { ...input, action: "result",
      result: { destination: "next", reason: "Ready", checks: ["date and filenames"] } });
    f.publish(handoff, phase).calls[0].status = "succeeded";
    if (phase !== "Verify") await f.api.advance("parent", current.boundRunId!);
  }
  assert.equal(workers.size, 5);
  assert.equal(f.dispatches.length, 7);
  assert.equal(record().delivered?.run, record().reserved?.run);
  await assert.rejects(ask());
  assert.equal((await resolve()).exitCode, 1);
});

for (const stage of ["resolve", "reserve", "begin"] as const) {
  test("a changed receipt prevents " + stage + " without a new grant", async t => {
    const { f, target, saved, ask, cli } = await waiting(t);
    const { handoff, run, attempt, decision } = target;
    const damage = () => f.store.update(saved(), r => {
      r.decisions![0].presentations![0].openings[0].response!.option!.consequence = "Changed";
    });
    f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, option: "local" } });
    const { receipt } = await ask();
    if (stage === "resolve") damage();
    assert.equal((await cli("--receipt", receipt, "--interpretation", "Local")).exitCode, stage === "resolve" ? 1 : 0);
    const scope = { attempt, decisions: [decision], operation: "continue" as const };
    if (stage === "reserve") damage();
    const reservation = f.reload().resume("parent", run, false, scope);
    if (stage === "begin") {
      const next = await reservation;
      damage();
      await assert.rejects(phaseCall(f, next.execution.workerId!, { handoff, attempt: next.attempt, phase: "Review",
        action: "begin" }), /Decision answer changed/);
    } else await assert.rejects(reservation, /pending decision|Decision answer changed/);
    assert.equal(f.dispatches.length, stage === "begin" ? 2 : 1);
    assert.equal(saved().writerEvidence.grants.length, 1);
  });
}

test("a native permission has no answerable Loop target", async t => {
  const { ask, cli, forms, saved, f } = await waiting(t, "permission");
  await assert.rejects(ask());
  assert.equal((await cli("--source", "human", "--answer", "Approve")).exitCode, 1);
  assert.equal(saved().latest?.blocker?.kind, "permission");
  assert.equal(saved().decisions, undefined);
  assert.equal(forms.length, 0);
  assert.equal(f.dispatches.length, 1);
});

async function applying(t: TestContext) {
  const f = harness(t);
  const { handoff } = (await f.api.start("parent", request))!;
  await runPhase(f, handoff, { destination: "next", reason: "Ready" });
  const apply = await advanceTo(f, handoff, "apply");
  const { h, thread } = await runPhase(f, handoff);
  const { attempt } = apply.args;
  const input = { handoff, attempt, phase: "Apply" };
  return { f, handoff, attempt, h, thread, input };
}

async function earlyApply(t: TestContext, requestDecision = question) {
  const { f, handoff, attempt, h, thread, input } = await applying(t);
  await phaseCall(f, thread, { ...input, action: "result", decision: requestDecision,
    result: { destination: "escalate", reason: "Check format" } });
  const decision = current(f, handoff).decision!.id;
  return { f, handoff, attempt, h, thread, input, decision };
}

test("Apply completes during the receipt permission read without losing the response", async t => {
  const { f, handoff, attempt, h, thread, decision } = await earlyApply(t);
  const run = h.run.id;
  const text = "  Local dates. ";
  Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
    // The harness has captured the running worker for this read. The next page includes its completion.
    f.hooks.events = worker => {
      assert.equal(worker, thread);
      delete f.hooks.events;
      h.calls[0].status = "succeeded";
      return [];
    };
    return { outcome: "submitted", value: { opening: payload.opening, text } };
  } } });
  const { receipt } = await f.api.present({ handoff, run, attempt, decision, ...choices }, context);
  const status = (await f.reload().status("parent", run))!;
  assert.equal(status.execution.state, "completed");
  const openings = status.decisions[0].presentations![0].openings;
  assert.deepEqual(openings.map(o => [o.response?.receipt, o.response?.text]), [[receipt, text]]);
  assert.equal(current(f, handoff).answers, undefined);
  assert.equal(f.dispatches.length, 2);
});

for (const outcome of ["completion", "interruption", "interruption without provider ID", "interruption without start"] as const) {
  test("Apply " + outcome + " reaches the form before status", async t => {
    const { f, handoff, attempt, h, decision, thread } = await earlyApply(t);
    const interrupted = outcome !== "completion";
    const run = h.run.id;
    let forms = 0;
    Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
      forms++;
      h.calls[0].status = interrupted ? "cancelled" : "succeeded";
      f.hooks.rewriteEvents = ({ threadId, rows }) => {
        if (threadId !== thread) return rows;
        if (outcome === "interruption without start") return rows.filter(row => row.type !== "turn/started");
        if (outcome === "interruption without provider ID")
          Object.assign(rows.find(row => row.type === "turn/completed")!.data, { providerThreadId: null });
        return rows;
      };
      return { outcome: "submitted", value: { opening: payload.opening, option: "utc" } };
    } } });
    const submit = f.api.present({ handoff, run, attempt, decision, ...choices }, context);
    if (interrupted) await assert.rejects(submit, /Stale|interrupted/);
    else await submit;
    const saved = () => current(f, handoff);
    const [opening] = saved().decisions![0].presentations![0].openings;
    assert.equal(opening.outcome, interrupted ? "interrupted" : "received");
    assert.equal(!!opening.response, !interrupted);
    assert.equal(saved().answers, undefined);
    if (interrupted) {
      await assert.rejects(f.reload().present({ handoff, run, attempt, decision, reopen: opening.opening }, context),
        /Stale|interrupted/);
      await f.reload().answer("parent", handoff, attempt, decision, "UTC", "human", { opening: opening.opening });
      assert.deepEqual(saved().answers?.map(a => a.answer), ["UTC"]);
      if (outcome !== "interruption") {
        await assert.rejects(f.reload().resume("parent", run, false, { attempt, decisions: [decision], operation: "continue" }),
          /settlement is unavailable/);
        assert.equal(saved().decisions![0].reserved, undefined);
      }
    }
    assert.equal(forms, 1);
    assert.equal(f.dispatches.length, 2);
  });
}

for (const outcome of ["completed", "interrupted", "denied", "rewritten", "conflict"] as const) {
  test("Apply form when worker evidence is " + outcome, async t => {
    const { f, handoff, attempt, h, thread, decision } = await earlyApply(t);
    const run = h.run.id;
    const view = () => deliveryView(current(f, handoff))!;
    Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
      h.calls[0].status = outcome === "interrupted" ? "cancelled" : "succeeded";
      await f.reload().status("parent", run);
      assert.equal(view().current.cancellation, null);
      assert.equal(view().current.state, outcome === "interrupted" ? "interrupted" : "completed");
      assert.equal(view().decision, outcome === "interrupted" ? "blocked" : "presented");
      assert.equal(view().decisionId, outcome === "interrupted" ? undefined : decision);
      f.hooks.events = worker => {
        if (worker !== thread) return [];
        if (outcome === "conflict") return lifecycleEvents(worker, "another");
        const event = { id: "fixture-event", seq: 1, threadId: worker, createdAt: 3, scope: lifecycleEvents(worker)[1].scope };
        if (outcome === "rewritten") return [{ ...event, type: "system/operation", data: { operation: "edit_message" } }];
        if (outcome === "denied") return [{ ...event, type: "system/permissionGrant/lifecycle",
          data: { interactionId: "fixture-denial", status: "resolved", resolution: { decision: "deny" } } }];
        return [];
      };
      return { outcome: "submitted", value: { opening: payload.opening, option: "utc" } };
    } } });
    const submit = f.api.present({ handoff, run, attempt, decision, ...choices }, context);
    if (outcome === "completed") await submit;
    else await assert.rejects(submit, /Stale|denied|rewritten|conflict/i);
    const saved = current(f, handoff);
    assert.equal(!!saved.decisions![0].presentations![0].openings[0].response, outcome === "completed");
    if (outcome === "denied") {
      assert.equal(saved.executions![1].latePermission?.interactionId, "fixture-denial");
      assert.equal(view().decision, "blocked");
      assert.equal(view().decisionId, undefined);
    }
    assert.equal(f.dispatches.length, 2);
  });
}

for (const source of ["worker escalation", "native approval"] as const) {
  test("the separate Apply drift form stays visible after " + source, async t => {
    const { f, handoff, attempt, h, thread, input } = await applying(t);
    const run = h.run.id;
    const interaction = { id: "fixture-approval", payload: { kind: "approval" }, status: "pending" };
    if (source === "native approval") f.hooks.events = worker => worker === thread ? [{
      type: "system/interaction/lifecycle", seq: 1, id: "fixture-event", threadId: worker, createdAt: 3,
      scope: lifecycleEvents(worker)[1].scope, data: { interaction },
    }] : [];
    f.snapshots.value = { ...f.snapshots.value, meaning: "changed plan", full: "drift" };
    await phaseCall(f, thread, { ...input, action: "result", ...(source === "worker escalation"
      ? { decision: { ...question, kind: "permission" }, result: { destination: "escalate", reason: "Permission required" } }
      : { result: { destination: "next", reason: "Ready" } }) });
    const [drift] = current(f, handoff).decisions!;
    const decision = drift.id;
    assert.equal(drift.origin, "drift");
    const view = () => deliveryView(current(f, handoff))!;
    const ask = () => f.reload().present({ handoff, run, attempt, decision, ...choices }, context);
    if (source === "native approval") {
      await assert.rejects(ask(), /permission pending/);
      Object.assign(interaction, { status: "resolved", resolution: { decision: "allow_once" } });
    }
    h.calls[0].status = "succeeded";
    await f.reload().status("parent", run);
    assert.equal(view().current.blocker, "permission");
    Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
      assert.equal(view().decision, "presented");
      assert.equal(view().decisionId, decision);
      return { outcome: "submitted", value: { opening: payload.opening, option: "utc" } };
    } } });
    const { receipt } = await ask();
    assert.equal(view().decision, "received");
    assert.equal(view().decisionId, undefined);
    assert.equal(f.dispatches.length, 2);
    await f.api.answer("parent", handoff, attempt, decision, undefined, "human", { receipt, interpretation: "Use UTC." });
    const fresh = await f.reload().resume("parent", run, false, { attempt, decisions: [decision], operation: "revise" });
    assert.equal(fresh.phase, "Revise");
    assert.equal(f.dispatches.length, 3);
  });
}

for (const denied of [true, false]) {
  test("a routine Apply answer leaves native approval pending until BB " + (denied ? "denies" : "allows"), async t => {
    const { f, handoff, attempt, h, thread, decision } = await earlyApply(t,
      { ...question, kind: "routine", planRevision: true });
    const run = h.run.id;
    const interaction = { id: "fixture-approval", payload: { kind: "approval" }, status: "pending" };
    f.hooks.events = worker => worker === thread ? [{ type: "system/interaction/lifecycle", seq: 1,
      id: "fixture-event", threadId: worker, createdAt: 3, scope: { kind: "turn", turnId: "spawn-turn" },
      data: { interaction } }] : [];
    const resume = () => f.reload().resume("parent", run, false, { attempt, decisions: [decision], operation: "revise" });
    const answer = "Add the missing date test.";
    await f.api.answer("parent", handoff, attempt, decision, answer, "parent");
    const pending = (await f.reload().status("parent", run))!;
    assert.equal(pending.execution.completion, undefined);
    assert.equal(interaction.status, "pending");
    assert.equal(pending.decisions[0].answer, answer);
    await assert.rejects(resume(), /running|settle|active|permission pending/i);
    assert.equal(f.dispatches.length, 2);
    Object.assign(interaction, { status: "resolved", resolution: { decision: denied ? "deny" : "allow_once" } });
    h.calls[0].status = "succeeded";
    if (denied) {
      await assert.rejects(resume(), /BB permission denied/);
      assert.equal(current(f, handoff).executions![1].latePermission?.interactionId, interaction.id);
    } else {
      assert.equal((await resume()).phase, "Revise");
    }
    const saved = current(f, handoff);
    assert.deepEqual(saved.answers?.map(a => a.answer), [answer]);
    assert.equal(!!saved.decisions![0].reserved, !denied);
    assert.equal(f.dispatches.length, denied ? 2 : 3);
  });
}

for (const change of ["inputs", "parent", "none"] as const) {
  const timing = change === "parent" ? "the parent moves during the snapshot"
    : "inputs " + (change === "inputs" ? "change" : "match") + " during environment lookup";
  test("drift receipt when " + timing, async t => {
    const { f, handoff, attempt, h, thread, input } = await applying(t);
    f.snapshots.value = { ...f.snapshots.value, meaning: "changed plan", full: "drift" };
    await phaseCall(f, thread, { ...input, action: "result", result: { destination: "next", reason: "Ready" } });
    const [drift] = current(f, handoff).decisions!;
    assert.equal(drift.origin, "drift");
    const observations: string[] = [];
    Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
      f.hooks.environment = () => {
        observations.push("environment");
        if (change === "inputs") f.snapshots.value = { ...f.snapshots.value, full: "newer inputs" };
      };
      f.hooks.snapshot = () => {
        observations.push("snapshot");
        if (change === "parent") f.hooks.thread = id => id === "parent" ? { environmentId: "moved" } : {};
        return f.snapshots.value;
      };
      return { outcome: "submitted", value: { opening: payload.opening, option: "utc" } };
    } } });
    const receipt = f.api.present({ handoff, attempt, run: h.run.id, decision: drift.id, ...choices }, context);
    if (change === "inputs") await assert.rejects(receipt, /Inputs changed/);
    else if (change === "parent") await assert.rejects(receipt, /no longer in the pinned project and environment/);
    else await receipt;
    const saved = current(f, handoff);
    const openings = saved.decisions![0].presentations![0].openings;
    assert.deepEqual(observations, change === "none" ? ["environment", "snapshot", "environment"] : ["environment", "snapshot"]);
    assert.equal(openings.filter(o => o.response).length, change === "none" ? 1 : 0);
    assert.equal(saved.answers, undefined);
    assert.equal(f.dispatches.length, 2);
  });
}

test("an early Apply reply leaves the original worker blocked until a fresh authorized attempt", async t => {
  const { f, handoff, attempt, h, thread, input, decision } = await earlyApply(t);
  Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) =>
    ({ outcome: "submitted", value: { opening: payload.opening, option: "local" } }) } });
  const run = h.run.id;
  const { receipt } = await f.api.present({ handoff, run, attempt, decision, ...choices }, context);
  await f.api.answer("parent", handoff, attempt, decision, undefined, "human", { receipt, interpretation: "Local dates" });
  await assert.rejects(phaseCall(f, thread, { ...input, action: "begin" }), /pending/);
  const scope = { attempt, decisions: [decision], operation: "continue" as const };
  await assert.rejects(f.reload().resume("parent", run, false, scope), /running|settle|active/i);
  assert.equal(f.dispatches.length, 2);
  h.calls[0].status = "succeeded";
  const fresh = await f.reload().resume("parent", run, false, scope);
  assert.equal(fresh.phase, "Apply");
  assert.notEqual(fresh.execution.workerId, thread);
  assert.equal(f.dispatches.length, 3);
  await runPhase(f, handoff);
  assert.equal(current(f, handoff).decisions![0].delivered?.run, fresh.runId);
});

for (const stopped of [true, false]) {
  test("direct clarification after " + (stopped ? "owner Stop" : "renderer loss") + " preserves earlier responses", async t => {
    const { ask, cli, f, target, saved, forms, record } = await waiting(t);
    const { handoff, run, attempt, decision } = target;
    f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text: "Today" } });
    const first = await ask();
    const previous = record().presentations![0].openings[0].response!;
    const clarification = "Which time zone defines today?";
    f.hooks.respond = async () => {
      if (!stopped) throw new Error("Renderer unavailable");
      await f.reload().stop("parent", run);
      return { outcome: "cancelled", reason: "thread-stopped" };
    };
    await assert.rejects(ask({ ...choices, receipt: first.receipt, clarification }), /cancelled|Renderer unavailable/);
    const inspected = (await f.reload().status("parent", run))!.decisions[0];
    const latest = inspected.presentations![1].openings[0];
    assert.equal(inspected.interaction, "absent");
    assert.equal(latest.outcome, stopped ? "cancelled" : "interrupted");
    const text = "  Use 'UTC'.\n";
    const interpretation = "Use UTC dates for reports.";
    const direct = (...flags: string[]) => cli("--source", "human", "--answer", text, ...flags);
    const flags = ["--opening", latest.opening, "--interpretation", interpretation];
    assert.equal((await cli("--receipt", first.receipt, "--interpretation", interpretation)).exitCode, 1);
    assert.equal((await direct("--opening", first.receipt, "--interpretation", interpretation)).exitCode, 1);
    assert.equal((await direct("--interpretation", interpretation)).exitCode, 1);
    assert.equal((await direct("--opening", latest.opening)).exitCode, 1);
    assert.equal((await direct("--opening", latest.opening, "--interpretation", " ")).exitCode, 1);
    f.hooks.interactions = id => id === "parent" ? [interaction(forms[1].payload, "resolving")] : [];
    assert.equal((await direct(...flags)).exitCode, 1);
    delete f.hooks.interactions;
    assert.equal(saved().answers, undefined);
    const accepted = await direct(...flags);
    assert.equal(accepted.exitCode, 0, accepted.stderr);
    assert.equal((await direct(...flags)).exitCode, 1);
    assert.deepEqual(record().presentations, inspected.presentations);
    assert.equal(record().receipt, undefined);
    assert.equal(record().opening, latest.opening);
    assert.equal(record().answer, text);
    assert.equal(record().source, "human");
    assert.equal(record().interpretation, interpretation);
    assert.equal(saved().answers!.length, 1);
    assert.equal(!!saved().ownerStopped, stopped);
    const scope = { attempt, decisions: [decision], operation: "continue" as const };
    if (stopped) await assert.rejects(f.reload().resume("parent", run, false, scope), /after-stop/);
    assert.equal(f.dispatches.length, 1);
    const next = await f.reload().resume("parent", run, false, { ...scope, afterStop: stopped });
    assert.equal(f.dispatches.length, 2);
    const proof = await phaseCall(f, next.execution.workerId!, { handoff, attempt: next.attempt, phase: "Review", action: "begin" });
    assert.ok("clearance" in proof);
    const answer = proof.answers![0];
    assert.equal(answer.answer, text);
    assert.equal(answer.interpretation, interpretation);
    assert.deepEqual(answer.responses, [previous, { source: "conversation", opening: latest.opening,
      priorReceipt: first.receipt, clarification, text, recordedAt: answer.answeredAt }]);
  });
}

test("Stop before a clarification preserves the receipt and bars both a new form and replacement text", async t => {
  const { ask, cli, f, target, record, forms } = await waiting(t);
  f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text: "Today" } });
  const { receipt } = await ask();
  await f.reload().stop("parent", target.run);
  await assert.rejects(ask({ ...choices, receipt, clarification: "Which time zone defines today?" }));
  assert.equal((await cli("--source", "human", "--opening", receipt, "--answer", "UTC", "--interpretation", "UTC")).exitCode, 1);
  assert.equal(record().answer, undefined);
  assert.equal(record().presentations![0].openings[0].response!.text, "Today");
  assert.equal(forms.length, 1);
  assert.equal(f.dispatches.length, 1);
});

for (const timing of ["during form", "after receipt", "during direct answer"] as const) {
  test("panel Stop " + timing + " blocks stale work and permits fresh owner recovery", async t => {
    const { f, handoff, attempt, h, thread, decision } = await earlyApply(t);
    const run = h.run.id;
    const target = { handoff, run, attempt, decision };
    const stop = async () => {
      assert.equal(await f.reload().execution.cancelExternal({
        handoffId: handoff, ownerThreadId: "parent", runId: run, workerId: thread, target: "running",
      }), true);
    };
    const ask = () => f.reload().present({ ...target, ...choices }, context);
    const answer = (...flags: string[]) => loopCommand(f.reload())(
      ["answer", handoff, attempt, decision, "--interpretation", "Local dates", ...flags], context);
    const direct = ["--source", "human", "--answer", "Local date"];
    Object.assign(f.bb, { ui: { requestInput: async ({ payload }: { payload: { opening: string } }) => {
      if (timing === "during form") await stop();
      return { outcome: "submitted", value: { opening: payload.opening, option: "local" } };
    } } });
    if (timing === "during form") await assert.rejects(ask(), /Stale/);
    if (timing === "after receipt") {
      await ask();
      await stop();
    }
    if (timing === "during direct answer") {
      f.hooks.events = async () => { delete f.hooks.events; await stop(); return []; };
      assert.equal((await answer(...direct)).exitCode, 1);
    }
    const status = (await f.reload().status("parent", run))!;
    const last = status.decisions[0].presentations?.[0].openings[0];
    assert.equal(status.ownerStopped, false);
    assert.equal(status.execution.cancellation?.source, "external");
    assert.equal(!!last?.response, timing === "after receipt");
    assert.equal(current(f, handoff).answers, undefined);
    await assert.rejects(ask());
    const flags = last?.response ? ["--receipt", last.opening] : last ? [...direct, "--opening", last.opening] : direct;
    const accepted = await answer(...flags);
    assert.equal(accepted.exitCode, 0, accepted.stderr);
    assert.equal((await answer(...flags)).exitCode, 1);
    await f.reload().advance("parent", run);
    const scope = { attempt, decisions: [decision], operation: "continue" as const };
    await assert.rejects(f.reload().resume("parent", run, false, { ...scope, afterStop: true }), /after-stop/);
    assert.equal(f.dispatches.length, 2);
    const fresh = await f.reload().resume("parent", run, false, scope);
    assert.equal(f.dispatches.length, 3);
    assert.notEqual(fresh.execution.workerId, thread);
    assert.equal(current(f, handoff).executions![1].cancellation!.source, "external");
    await runPhase(f, handoff);
    assert.equal(current(f, handoff).decisions![0].delivered?.run, fresh.runId);
  });
}

for (const stopped of [true, false]) {
  test("a direct follow-up to the latest receipt after " + (stopped ? "Stop" : "renderer loss") + " is separate evidence", async t => {
    const { ask, cli, f, target, saved, forms, record } = await waiting(t);
    const { handoff, run, attempt, decision } = target;
    f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text: "Today" } });
    const first = await ask();
    f.hooks.respond = ({ opening }) => ({ outcome: "submitted", value: { opening, text: "Here" } });
    const second = await ask({ ...choices, receipt: first.receipt, clarification: "In which zone?" });
    if (stopped) await f.reload().stop("parent", run);
    const inspected = (await f.reload().status("parent", run))!.decisions[0];
    const clarification = "  Which zone is 'here'?\n";
    const text = " UTC ";
    const interpretation = "Use UTC dates.";
    const direct = (id: string, ...args: string[]) => cli("--opening", id, "--source", "human", "--answer", text, ...args);
    const flags = ["--clarification", clarification, "--interpretation", interpretation];
    assert.equal((await direct(first.receipt, ...flags)).exitCode, 1);
    assert.equal((await direct(second.receipt, "--clarification", clarification)).exitCode, 1);
    assert.equal((await direct(second.receipt, "--interpretation", interpretation)).exitCode, 1);
    assert.equal((await direct(second.receipt, "--clarification", " ", "--interpretation", interpretation)).exitCode, 1);
    assert.equal((await cli("--receipt", second.receipt, ...flags)).exitCode, 1);
    assert.equal((await cli("--answer", text, "--source", "human", ...flags)).exitCode, 1);
    assert.equal((await cli("--answer", text, "--source", "parent", "--opening", second.receipt, ...flags)).exitCode, 1);
    assert.equal(saved().answers, undefined);
    const accepted = await direct(second.receipt, ...flags);
    assert.equal(accepted.exitCode, 0, accepted.stderr);
    assert.equal((await cli("--receipt", second.receipt, "--interpretation", interpretation)).exitCode, 1);
    assert.equal((await direct(second.receipt, ...flags)).exitCode, 1);
    assert.deepEqual(record().presentations, inspected.presentations);
    assert.equal(record().receipt, undefined);
    assert.equal(record().opening, second.receipt);
    assert.equal(record().clarification, clarification);
    assert.equal(record().answer, text);
    assert.equal(!!saved().ownerStopped, stopped);
    assert.equal(forms.length, 2);
    const scope = { attempt, decisions: [decision], operation: "continue" as const };
    if (stopped) await assert.rejects(f.reload().resume("parent", run, false, scope), /after-stop/);
    assert.equal(f.dispatches.length, 1);
    const next = await f.reload().resume("parent", run, false, { ...scope, afterStop: stopped });
    const proof = await phaseCall(f, next.execution.workerId!, { handoff, attempt: next.attempt, phase: "Review", action: "begin" });
    assert.ok("clearance" in proof);
    const answer = proof.answers![0];
    assert.equal(answer.interpretation, interpretation);
    assert.deepEqual(answer.responses!.map(r => r.text), ["Today", "Here", text]);
    assert.deepEqual(answer.responses![2], { source: "conversation", priorReceipt: second.receipt,
      opening: second.receipt, clarification, text, recordedAt: answer.answeredAt });
    assert.equal(f.dispatches.length, 2);
  });
}
