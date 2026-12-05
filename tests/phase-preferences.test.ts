import assert from "node:assert/strict";
import { test } from "node:test";
import { phases } from "../src/phases.ts";
import { historicalPin } from "../src/worker-preferences.ts";
import { harness, request, target } from "./fixtures/workflow-harness.ts";

const acp = { provider: "acp-unknown", model: "fixture", reasoningLevel: "medium" };
const inheritedSource = "d09d3f7421231bf1c55c069a031acb6710933d98d7369b36050f67993e9ac3dd";

function catalog(model: string, discovery: string, levels: string[]) {
  return { modelLoadError: null, models: [], selectedOnlyModels: [{
    id: model, model, reasoningDiscovery: discovery, defaultReasoningEffort: "medium",
    supportedReasoningEfforts: levels.map(reasoningEffort => ({ reasoningEffort })),
  }] };
}

test("preferences are independently persisted and invalid values are rejected", async t => {
  const { preferences, kv, reload } = harness(t);
  assert.deepEqual(await preferences.readPreferences(), {});
  await Promise.all([
    preferences.savePreference({ phase: "Apply", selection: historicalPin }),
    preferences.savePreference({ phase: "Verify", selection: acp }),
  ]);
  assert.deepEqual(await preferences.readPreferences(), { Apply: historicalPin, Verify: acp });
  for (const input of [{ phase: "Repair", selection: acp }, { phase: "Apply", selection: { provider: "acp" } },
    { phase: "Apply", selection: { ...acp, serviceTier: "default" } }]) {
    await assert.rejects(preferences.savePreference(input as never));
  }
  assert.deepEqual(await preferences.readPreferences(), { Apply: historicalPin, Verify: acp });
  await reload().start("parent", request);
  await preferences.savePreference({ phase: "Apply", selection: null });
  assert.deepEqual(await preferences.readPreferences(), { Verify: acp });
  kv.set("phase-worker:Verify", { model: "broken" });
  await assert.rejects(preferences.readPreferences(), /Invalid saved OpenSpec Loop choice for Verify/);
});

test("inherited implicit-only ACP reasoning names every affected phase before reservation", async t => {
  const { api, hooks, dispatches, store, preferences } = harness(t);
  hooks.thread = () => ({ providerId: acp.provider });
  hooks.execution = () => ({ model: acp.model, reasoningLevel: "high", permissionMode: "workspace-write" });
  hooks.models = ({ providerId, selectedModel }) =>
    catalog(selectedModel, providerId === acp.provider ? "unknown" : "known", []);
  await preferences.savePreference({ phase: "Verify", selection: historicalPin });
  await assert.rejects(api.start("parent", request), error => {
    const message = String(error);
    for (const phase of phases.filter(phase => phase !== "Verify"))
      assert.match(message, new RegExp(`${phase} .*BB could not verify the reasoning level.*Retry.*supported override for ${phase}`));
    assert.doesNotMatch(message, /override for Verify/);
    return true;
  });
  assert.deepEqual(store.rows(), []);
  assert.deepEqual(dispatches, []);
});

test("selected-only known-empty defaults normalize at start and remain frozen on resume and duplicate start", async t => {
  const { api, hooks, dispatches, store, preferences, publish, stock, reload } = harness(t);
  hooks.thread = () => ({ providerId: acp.provider });
  hooks.execution = () => ({ model: acp.model, reasoningLevel: "high", permissionMode: "workspace-write" });
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "known", []);
  const validated: string[] = [];
  stock.validate = async source => { validated.push(source); return { valid: true }; };
  const started = (await api.start("parent", request))!;
  for (const selection of Object.values(dispatches[0].phaseModels!)) assert.deepEqual(selection, acp);
  assert.match(validated[1], /"provider":"acp-unknown","model":"fixture","reasoningLevel":"medium"/);
  const predecessor = publish(started.handoff, "Propose");
  predecessor.run.status = predecessor.calls[0].status = "cancelled";
  await preferences.savePreference({ phase: "Apply", selection: historicalPin });
  hooks.thread = () => ({ providerId: "codex" });
  hooks.execution = () => ({ model: "new", reasoningLevel: "high", permissionMode: "workspace-write" });
  const reloaded = reload();
  assert.equal((await reloaded.start("parent", request))?.workflowId, started.workflowId);
  assert.equal(dispatches.length, 1);
  const bound = store.get(started.handoff);
  hooks.providers = () => [{ id: acp.provider, available: true, capabilities: { permissionModes: ["full-access"] } }];
  await assert.rejects(reloaded.resume("parent", started.handoff), /Apply .*inherited permission mode "workspace-write"/);
  assert.deepEqual(store.get(started.handoff), bound);
  delete hooks.providers;
  hooks.models = () => ({ modelLoadError: null, models: [], selectedOnlyModels: [] });
  await assert.rejects(reloaded.resume("parent", started.handoff), /Apply .*model is unavailable/);
  assert.deepEqual(store.get(started.handoff), bound);
  assert.equal(dispatches.length, 1);
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "known", []);
  await reloaded.resume("parent", started.handoff);
  assert.deepEqual(dispatches[1].phaseModels, dispatches[0].phaseModels);
});

test("legacy verified implicit-only selection keeps the predecessor bound before dispatch", async t => {
  const { api, createLegacy, store, bindFixture, publish, dispatches, hooks, workers } = harness(t);
  const { record } = createLegacy(target, request);
  store.update(record, row => { row.sourceHash = inheritedSource; });
  const history = publish(record.id, "Propose");
  bindFixture(record.id);
  history.run.status = history.calls[0].status = "cancelled";
  Object.assign(history.run, { originReasoningLevel: "high" });
  const call = history.calls[0];
  const bound = store.get(record.id);
  await assert.rejects(api.resume(record.owner, record.id), /missing resolved stock selection/);
  Object.assign(call, { resolvedProvider: acp.provider, resolvedModel: acp.model, resolvedReasoningLevel: "medium" });
  workers.set("second-child", { callId: "conflict", runId: history.run.id });
  history.calls.push({ ...call, id: "conflict", childThreadId: "second-child", resolvedReasoningLevel: "high" });
  await assert.rejects(api.resume(record.owner, record.id), /conflicting resolved stock selections/);
  history.calls.pop();
  workers.delete("second-child");
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "unknown", []);
  await assert.rejects(api.resume(record.owner, record.id), error => {
    for (const phase of phases)
      assert.match(String(error), new RegExp(`${phase} \\(acp-unknown/fixture/medium\\): stock BB does not accept the verified historical selection.*explicitly`));
    return true;
  });
  assert.equal(dispatches.length, 0);
  assert.deepEqual(store.get(record.id), bound);
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "known", []);
  hooks.providers = () => [{ id: acp.provider, available: true, capabilities: { permissionModes: ["full-access"] } }];
  await assert.rejects(api.resume(record.owner, record.id), /Apply .*inherited permission mode "workspace-write"/);
  assert.deepEqual(store.get(record.id), bound);
  delete hooks.providers;
  await api.resume(record.owner, record.id);
  for (const selection of Object.values(dispatches[0].phaseModels!)) assert.deepEqual(selection, acp);
});

test("start names an unavailable override and missing worker skill without reserving", async t => {
  const { api, hooks, dispatches, store, preferences } = harness(t);
  const selection = { ...acp, reasoningLevel: "high" };
  hooks.execution = () => ({ model: acp.model, reasoningLevel: "medium", permissionMode: "workspace-write" });
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "known", ["medium"]);
  await preferences.savePreference({ phase: "Apply", selection: { ...selection, provider: "unavailable" } });
  await assert.rejects(api.start("parent", request), /Apply .*unavailable\/fixture\/high.*provider is unavailable/);
  await preferences.savePreference({ phase: "Apply", selection });
  await assert.rejects(api.start("parent", request), /Apply .*acp-unknown\/fixture\/high.*reasoning level is unsupported/);
  await preferences.savePreference({ phase: "Apply", selection: acp });
  hooks.nativeSkill = ({ name, provider }) => provider === acp.provider ? null
    : { name, path: "/parent/" + name, digest: "fixture" };
  await assert.rejects(api.start("parent", request), /Apply \(acp-unknown\).*openspec-apply-change/);
  assert.deepEqual(store.rows(), []);
  assert.deepEqual(dispatches, []);
});

test("legacy stock replay follows the predecessor even after a same-run restart", async t => {
  const { recoverWorkerPreference } = await import("../src/worker-preferences.ts");
  const { createLegacy, store, publish } = harness(t);
  const { record } = createLegacy(target, request);
  store.update(record, row => { row.sourceHash = inheritedSource; });
  const live = publish(record.id, "Review");
  Object.assign(live.calls[0], { resolvedProvider: acp.provider, resolvedModel: acp.model,
    resolvedReasoningLevel: acp.reasoningLevel });
  const replay = structuredClone(live);
  Object.assign(replay.run, { id: "successor", resumedFromRunId: live.run.id });
  Object.assign(replay.calls[0], { id: "replay", source: "cached", childThreadId: null,
    replaySource: "same-run", replayedFromCallId: live.calls[0].id });
  assert.deepEqual(recoverWorkerPreference([{ history: replay }, { history: live }]), acp);
  replay.calls[0].resolvedReasoningLevel = "high";
  assert.throws(() => recoverWorkerPreference([{ history: replay }, { history: live }]), /conflicting live source/);
});
