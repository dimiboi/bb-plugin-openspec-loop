import assert from "node:assert/strict";
import { test } from "node:test";
import { phases } from "../src/phases.ts";
import { fixturePin, harness, request, target } from "./fixtures/workflow-harness.ts";

const acp = { provider: "acp-unknown", model: "fixture", reasoningLevel: "medium" };

function catalog(model: string, discovery: string, levels: string[]) {
  return { modelLoadError: null, models: [], selectedOnlyModels: [{
    id: model, model, reasoningDiscovery: discovery, defaultReasoningEffort: "medium",
    supportedReasoningEfforts: levels.map(reasoningEffort => ({ reasoningEffort })),
  }] };
}

const save = (preferences: { savePreferences: (input: never) => Promise<unknown> }, phases: string[],
  selection: unknown, projectId: string | null = null) => preferences.savePreferences({ projectId, phases, selection } as never);
const all = phases as unknown as string[];

test("preferences are independently persisted and invalid values are rejected", async t => {
  const { preferences, kv, reload } = harness(t);
  assert.deepEqual(await preferences.readSettings(), { all: {}, projects: {} });
  await Promise.all([save(preferences, ["Apply"], fixturePin), save(preferences, ["Verify"], acp)]);
  assert.deepEqual(await preferences.readSettings(), { all: { Apply: fixturePin, Verify: acp }, projects: {} });
  const before = structuredClone([...kv]);
  for (const input of [{ projectId: null, phases: ["Repair"], selection: acp },
    { projectId: null, phases: ["Apply"], selection: { provider: "acp" } },
    { projectId: null, phases: ["Apply", "Verify"], selection: acp },
    { projectId: null, phases: ["Apply", "Apply"], selection: acp },
    { projectId: null, phases: [], selection: acp },
    { projectId: "missing", phases: ["Apply"], selection: acp },
    { projectId: null, phases: ["Apply"], selection: { ...acp, extra: 1 } }]) {
    await assert.rejects(preferences.savePreferences(input as never));
  }
  assert.deepEqual([...kv], before);
  await reload().start("parent", request);
  await save(preferences, ["Apply"], null);
  assert.deepEqual(await preferences.readSettings(), { all: { Verify: acp }, projects: {} });
  kv.set("phase-worker:Verify", { model: "broken" });
  const { all: row } = await preferences.readSettings();
  assert.match(String((row.Verify as { error: string }).error), /Invalid saved OpenSpec Loop choice for Verify/);
  await assert.rejects(preferences.resolvedPreferences("proj_one"), /Invalid saved OpenSpec Loop choice for Verify \(All projects\)/);
});

test("saved keys read as All projects, invalid rows do not fail others, and scopes write independently", async t => {
  const { preferences, kv } = harness(t);
  kv.set("phase-worker:Apply", fixturePin);
  kv.set("phase-worker:project:proj_one:Review", { ...acp, serviceTier: "fast" });
  kv.set("phase-worker:project:proj_one:Verify", { model: "broken" });
  kv.set("phase-worker:project:proj_two:Apply", acp);
  kv.set("unrelated", 1);
  const settings = await preferences.readSettings();
  assert.deepEqual(settings.all, { Apply: fixturePin });
  assert.deepEqual(settings.projects.proj_two, { Apply: acp });
  assert.deepEqual(settings.projects.proj_one.Review, { ...acp, serviceTier: "fast" });
  assert.match((settings.projects.proj_one.Verify as { error: string }).error, /Invalid saved OpenSpec Loop choice for Verify/);
  // An All phases write and clear touches only its own scope.
  await save(preferences, all, acp, "proj_one");
  assert.equal([...kv.keys()].filter(name => name.startsWith("phase-worker:project:proj_one:")).length, 5);
  assert.deepEqual(kv.get("phase-worker:Apply"), fixturePin);
  assert.deepEqual(kv.get("phase-worker:project:proj_two:Apply"), acp);
  await save(preferences, all, null, "proj_one");
  assert.deepEqual([...kv.keys()].sort(), ["phase-worker:Apply", "phase-worker:project:proj_two:Apply", "unrelated"]);
  await save(preferences, all, { ...acp, serviceTier: "fast" });
  assert.deepEqual(kv.get("phase-worker:Review"), { ...acp, serviceTier: "fast" });
});

test("a project override wins in its project, others use All projects, and the tier never reaches dispatch", async t => {
  const { api, hooks, dispatches, preferences } = harness(t);
  hooks.models = ({ selectedModel }: { selectedModel: string }) => catalog(selectedModel, "known", ["medium"]);
  const override = { ...acp, serviceTier: "fast" };
  hooks.projects = () => [{ id: "project", kind: "personal" }];
  await save(preferences, all, { ...fixturePin, serviceTier: "flex" });
  await save(preferences, ["Verify"], override, "project");
  assert.deepEqual((await preferences.resolvedPreferences("project")).Verify, acp);
  assert.deepEqual((await preferences.resolvedPreferences("project")).Apply, fixturePin);
  assert.deepEqual((await preferences.resolvedPreferences("other")).Verify, fixturePin);
  await api.start("parent", request);
  const models = dispatches[0].phaseModels!;
  assert.deepEqual(models.Verify, acp);
  assert.deepEqual(models.Apply, fixturePin);
  for (const selection of Object.values(models)) assert.deepEqual(Object.keys(selection).sort(), ["model", "provider", "reasoningLevel"]);
});

test("inherited implicit-only ACP reasoning names every affected phase before reservation", async t => {
  const { api, hooks, dispatches, store, preferences } = harness(t);
  hooks.thread = () => ({ providerId: acp.provider });
  hooks.execution = () => ({ model: acp.model, reasoningLevel: "high", permissionMode: "workspace-write" });
  hooks.models = ({ providerId, selectedModel }) =>
    catalog(selectedModel, providerId === acp.provider ? "unknown" : "known", []);
  await save(preferences, ["Verify"], fixturePin);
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
  const predecessor = publish(started.handoff, "Review");
  predecessor.run.status = predecessor.calls[0].status = "cancelled";
  await save(preferences, ["Apply"], fixturePin);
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

test("start names an unavailable override and missing worker skill without reserving", async t => {
  const { api, hooks, dispatches, store, preferences } = harness(t);
  const selection = { ...acp, reasoningLevel: "high" };
  hooks.execution = () => ({ model: acp.model, reasoningLevel: "medium", permissionMode: "workspace-write" });
  hooks.models = ({ selectedModel }) => catalog(selectedModel, "known", ["medium"]);
  await save(preferences, ["Apply"], { ...selection, provider: "unavailable" });
  await assert.rejects(api.start("parent", request), /Apply .*unavailable\/fixture\/high.*provider is unavailable/);
  await save(preferences, ["Apply"], selection);
  await assert.rejects(api.start("parent", request), /Apply .*acp-unknown\/fixture\/high.*reasoning level is unsupported/);
  await save(preferences, ["Apply"], acp);
  hooks.nativeSkill = ({ name, provider }) => provider === acp.provider ? null
    : { name, path: "/parent/" + name, digest: "fixture" };
  await assert.rejects(api.start("parent", request), /Apply \(acp-unknown\).*openspec-apply-change/);
  assert.deepEqual(store.rows(), []);
  assert.deepEqual(dispatches, []);
});
