import assert from "node:assert/strict";
import { test } from "node:test";
import { agentConfiguration, parentDeliveryInstructions } from "../server.ts";

type Context = Parameters<typeof agentConfiguration>[0];
const parent: Context = {
  pluginMetadata: {},
  thread: { id: "thr_fixture_parent", title: null, parentThreadId: null, sourceThreadId: null },
  project: { id: "fixture-project", kind: "standard", name: "Fixture", gitRemoteUrl: null },
  environment: { id: "fixture-environment", name: null, path: "/fixture", branchName: null, workspaceProvisionType: null },
  host: { id: "fixture-host", name: "Fixture" },
  provider: { id: "codex", model: "fixture", capabilities: { supportsNativeUserQuestion: true } },
  origin: { kind: null, pluginId: null },
};

test("ordinary parents receive actionable delivery instructions as well as the skill catalog entry", () => {
  for (const id of ["codex", "claude-code", "acp-fixture"]) {
    const config = agentConfiguration({ ...parent, provider: { ...parent.provider, id } });
    assert.equal(config.instructions, parentDeliveryInstructions);
    assert.deepEqual(config.skills, ["openspec-loop"]);
    assert.deepEqual(config.tools, ["openspec_loop_decision"]);
  }
  assert.match(parentDeliveryInstructions, /explicit delivery of an agreed OpenSpec Explore brief/);
  assert.match(parentDeliveryInstructions, /agreed named OpenSpec plan/);
  assert.match(parentDeliveryInstructions, /Before writing implementation, canonical specs or planning artifacts, read the installed openspec-loop SKILL.md/);
  assert.match(parentDeliveryInstructions, /listed skill resource or path/);
  assert.match(parentDeliveryInstructions, /bb skill list --json.*bb skill show <skill-id>/);
  assert.match(parentDeliveryInstructions, /catalog description alone is insufficient/);
});

test("parent activation preserves the agreed delivery boundary and worker implementation", () => {
  assert.match(parentDeliveryInstructions, /without a repeated human prompt/);
  assert.match(parentDeliveryInstructions, /prepare the exact named change before planning writes.*missing or incomplete/);
  assert.match(parentDeliveryInstructions, /native planning instructions.*bb openspec-loop start <change> --continue-phases --json.*exact change.*pinned options/);
  assert.match(parentDeliveryInstructions, /Omit --continue-phases for a limited request/);
  assert.match(parentDeliveryInstructions, /Leave implementation to the Loop phase workers and preserve unrelated active plans/);
  assert.match(parentDeliveryInstructions, /only to explicit OpenSpec delivery/);
  assert.match(parentDeliveryInstructions, /ordinary non-OpenSpec work on its normal route/);
  assert.match(parentDeliveryInstructions, /Discovery, discussion and capture-only requests retain their stated scope and create no delivery preparation or phase execution/);
});

test("ordinary Workflows children retain catalog access without Loop phase tools", () => {
  for (const parentThreadId of ["thr_fixture_parent", null]) {
    const config = agentConfiguration({ ...parent, thread: { ...parent.thread, parentThreadId },
      origin: { kind: null, pluginId: "workflows" } });
    assert.equal(config.instructions, undefined);
    assert.deepEqual(config.tools, []);
    assert.deepEqual(config.skills, ["openspec-loop"]);
  }
});

test("other child and plugin sessions receive no parent delivery activation", () => {
  const contexts: Context[] = [
    { ...parent, thread: { ...parent.thread, parentThreadId: "thr_fixture_parent" } },
    { ...parent, origin: { kind: null, pluginId: "fixture-plugin" } },
    { ...parent, origin: { kind: "fork", pluginId: "side-chat" } },
  ];
  for (const ctx of contexts) {
    const config = agentConfiguration(ctx);
    assert.equal(config.instructions, undefined);
    assert.deepEqual(config.tools, ["openspec_loop_decision"]);
  }
});

test("sessions without an environment checkout do not receive parent delivery activation", () => {
  for (const environment of [null, { ...parent.environment!, path: null }]) {
    const config = agentConfiguration({ ...parent, environment });
    assert.equal(config.instructions, undefined);
    assert.deepEqual(config.tools, []);
  }
});

test("Loop workers receive only the phase tool, even with a checkout", () => {
  const origin = { kind: null, pluginId: "openspec-loop" };
  assert.deepEqual(agentConfiguration({ ...parent, origin, pluginMetadata: { loopWorker: 1 } }).tools, ["openspec_loop_phase"]);
  assert.deepEqual(agentConfiguration({ ...parent, origin }).tools, []);
});
